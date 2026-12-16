import { NextResponse } from "next/server";
import { MailStatus, Role, UserStatus } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { sendSystemEmail } from "@/lib/mailer";

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export async function POST() {
  const guard = await requireApiAuth({ roles: [Role.MANAGER] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const companyId = auth.user.companyId;
  const tenantDb = forTenant(companyId);
  const cutoff = new Date(Date.now() - TWENTY_FOUR_HOURS_MS);

  const overdueMails = await tenantDb.mail.findMany({
    where: {
      status: MailStatus.WAITING_MANAGER,
      updatedAt: { lt: cutoff },
    },
    include: {
      author: { select: { name: true, email: true } },
    },
  });

  if (overdueMails.length === 0) {
    return NextResponse.json({ remindedCount: 0 });
  }

  const managers = await tenantDb.user.findMany({
    where: { role: Role.MANAGER, status: UserStatus.ACTIVE },
    select: { email: true, name: true },
  });

  const summaryLines = overdueMails.map(
    (m) => `- "${m.subject}" by ${m.author.name} (waiting since ${m.updatedAt.toISOString()})`,
  );

  for (const mgr of managers) {
    await sendSystemEmail({
      to: mgr.email,
      subject: `Reminder: ${overdueMails.length} mail(s) waiting over 24 hours`,
      text: `Hello ${mgr.name},\n\nThe following mail(s) have been waiting for manager review for over 24 hours:\n${summaryLines.join("\n")}`,
      metadata: { kind: "WAITING_24H_REMINDER", count: overdueMails.length },
    }).catch(() => undefined);
  }

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "WAITING_24H_REMINDER_SENT",
    targetType: "Mail",
    metadata: { count: overdueMails.length, mailIds: overdueMails.map((m) => m.id) },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ remindedCount: overdueMails.length });
}
