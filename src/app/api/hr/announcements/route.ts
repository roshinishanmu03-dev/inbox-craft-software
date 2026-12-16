import { NextResponse } from "next/server";
import { z } from "zod";
import { MailScope, MailStatus, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { assertCompanyActiveAndMonthlyEmailQuota } from "@/lib/company-limits";
import { buildMailReplyToAddress } from "@/lib/reply-to";
import { enqueueMailSend } from "@/lib/jobs";

const createAnnouncementSchema = z.object({
  title: z.string().trim().min(3, "Announcement title must be at least 3 characters.").max(180),
  body: z.string().trim().min(5, "Announcement body must be at least 5 characters.").max(20000),
  sendInternalMail: z.boolean().default(true),
});

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const tenantDb = forTenant(auth.user.companyId);
  const [announcements, activeEmployees] = await Promise.all([
    tenantDb.announcement.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        author: { select: { name: true, role: true } },
        _count: { select: { reads: true } },
      },
    }),
    tenantDb.user.count({ where: { status: UserStatus.ACTIVE } }),
  ]);

  return NextResponse.json({
    announcements: announcements.map((a) => ({
      id: a.id,
      title: a.title,
      body: a.body,
      publishedAt: a.publishedAt?.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
      authorName: a.author.name,
      readCount: a._count.reads,
      possibleReads: activeEmployees,
      readRatePct: activeEmployees > 0 ? Math.round((a._count.reads / activeEmployees) * 100) : 0,
    })),
  });
}

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = createAnnouncementSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid announcement details." },
      { status: 400 },
    );
  }

  const companyId = auth.user.companyId;
  const tenantDb = forTenant(companyId);

  const activeUsers = await tenantDb.user.findMany({
    where: { status: UserStatus.ACTIVE },
    select: { id: true, email: true, name: true },
  });

  if (parsed.data.sendInternalMail && activeUsers.length > 0) {
    const quota = await assertCompanyActiveAndMonthlyEmailQuota(companyId, activeUsers.length);
    if (!quota.ok) {
      return NextResponse.json({ error: quota.error }, { status: quota.status });
    }
  }

  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const announcement = await tx.announcement.create({
      data: {
        companyId,
        title: parsed.data.title,
        body: parsed.data.body,
        authorId: auth.user.id,
        publishedAt: now,
      },
    });

    // HR author marks own announcement as read immediately
    await tx.announcementRead.create({
      data: {
        companyId,
        announcementId: announcement.id,
        userId: auth.user.id,
        readAt: now,
      },
    });

    let mailId: string | null = null;
    if (parsed.data.sendInternalMail && activeUsers.length > 0) {
      const mail = await tx.mail.create({
        data: {
          companyId,
          authorId: auth.user.id,
          scope: MailScope.INTERNAL,
          type: "company announcement",
          subject: parsed.data.title,
          body: parsed.data.body,
          recipientCount: activeUsers.length,
          status: MailStatus.APPROVED,
        },
      });
      await tx.mail.update({
        where: { id: mail.id },
        data: { replyToAddress: buildMailReplyToAddress(mail.id) },
      });
      await tx.mailVersion.create({
        data: {
          companyId,
          mailId: mail.id,
          versionNumber: 1,
          subject: parsed.data.title,
          body: parsed.data.body,
          editedById: auth.user.id,
        },
      });
      await tx.recipient.createMany({
        data: activeUsers.map((u) => ({
          companyId,
          mailId: mail.id,
          email: u.email.toLowerCase(),
          name: u.name,
          company: auth.company?.name || null,
          deliveryStatus: "PENDING",
        })),
      });
      await tx.approvalEvent.create({
        data: {
          companyId,
          mailId: mail.id,
          actorId: auth.user.id,
          action: "HR_ANNOUNCEMENT_PUBLISHED",
        },
      });
      mailId = mail.id;
    }

    return { announcement, mailId };
  });

  if (result.mailId) {
    await enqueueMailSend(result.mailId, companyId, { immediate: true });
  }

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "ANNOUNCEMENT_PUBLISHED",
    targetType: "Announcement",
    targetId: result.announcement.id,
    metadata: {
      title: result.announcement.title,
      mailId: result.mailId,
      recipientCount: activeUsers.length,
    },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json(
    {
      announcement: {
        id: result.announcement.id,
        title: result.announcement.title,
        body: result.announcement.body,
        publishedAt: result.announcement.publishedAt?.toISOString() ?? null,
        createdAt: result.announcement.createdAt.toISOString(),
        authorName: auth.user.name,
        readCount: 1,
        possibleReads: activeUsers.length,
        readRatePct: activeUsers.length > 0 ? Math.round((1 / activeUsers.length) * 100) : 0,
      },
      mailId: result.mailId,
    },
    { status: 201 },
  );
}
