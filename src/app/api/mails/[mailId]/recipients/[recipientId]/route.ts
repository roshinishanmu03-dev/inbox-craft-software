import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { getAuthorizedMailDetail } from "@/lib/mail-access";

const updateRecipientSchema = z.object({
  isImportant: z.boolean(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ mailId: string; recipientId: string }> },
) {
  const guard = await requireApiAuth({ roles: [Role.STAFF, Role.MANAGER, Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  const { mailId, recipientId } = await context.params;
  const access = await getAuthorizedMailDetail(mailId, {
    id: auth.user.id,
    role: auth.user.role,
    companyId: auth.user.companyId,
  });

  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateRecipientSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid recipient update." }, { status: 400 });
  }

  const companyId = auth.user.companyId!;
  const tenantDb = forTenant(companyId);

  const existing = await tenantDb.recipient.findUnique({
    where: { id: recipientId },
    select: { id: true, mailId: true, email: true },
  });

  if (!existing || existing.mailId !== mailId) {
    return NextResponse.json({ error: "Recipient not found." }, { status: 404 });
  }

  const recipient = await tenantDb.recipient.update({
    where: { id: recipientId },
    data: { isImportant: parsed.data.isImportant },
    select: { id: true, email: true, isImportant: true },
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "RECIPIENT_IMPORTANT_UPDATED",
    targetType: "Recipient",
    targetId: recipientId,
    metadata: { mailId, email: existing.email, isImportant: parsed.data.isImportant },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ recipient });
}
