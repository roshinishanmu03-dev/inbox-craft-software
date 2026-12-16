import { NextResponse } from "next/server";
import { MailScope, MailStatus, Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { runAutomaticMailChecks } from "@/lib/mail-checks";

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const tenantDb = forTenant(auth.user.companyId);
  const mails = await tenantDb.mail.findMany({
    where: {
      scope: MailScope.EXTERNAL,
      status: MailStatus.WAITING_HR,
    },
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: {
      author: { select: { id: true, name: true, email: true, role: true } },
      recipients: {
        take: 100,
        select: { email: true, name: true, company: true },
      },
      notes: {
        orderBy: { createdAt: "asc" },
        include: { author: { select: { id: true, name: true, role: true } } },
      },
      approvalEvents: {
        orderBy: { createdAt: "asc" },
        include: { actor: { select: { id: true, name: true, role: true } } },
      },
      _count: { select: { versions: true, replies: true } },
    },
  });

  const queue = mails.map((m) => ({
    ...m,
    checks: runAutomaticMailChecks({
      subject: m.subject,
      body: m.body,
      recipientCount: m.recipientCount,
      recipients: m.recipients,
    }),
  }));

  return NextResponse.json({ queue });
}
