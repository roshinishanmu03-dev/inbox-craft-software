import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

export async function GET(_req: Request, context: { params: Promise<{ companyId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.ROOT_ADMIN] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  const { companyId } = await context.params;
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { id: true, name: true, supportAccessEnabled: true },
  });

  if (!company) {
    return NextResponse.json({ error: "Company not found." }, { status: 404 });
  }

  if (!company.supportAccessEnabled) {
    return NextResponse.json(
      {
        error:
          "Forbidden: This company has not granted support access. Mail contents are hidden from root admin.",
      },
      { status: 403 },
    );
  }

  const ctx = await getRequestContext();
  const tenantDb = forTenant(companyId);
  const mails = await tenantDb.mail.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      scope: true,
      type: true,
      subject: true,
      body: true,
      status: true,
      recipientCount: true,
      createdAt: true,
      author: { select: { id: true, name: true, email: true, role: true } },
    },
  });

  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "SUPPORT_MAIL_VIEWED",
    targetType: "Company",
    targetId: companyId,
    metadata: { mailCountViewed: mails.length },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ companyName: company.name, mails });
}
