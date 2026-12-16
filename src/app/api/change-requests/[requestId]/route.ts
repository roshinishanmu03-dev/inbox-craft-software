import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

const patchOwnRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("MARK_SEEN") }),
  z.object({
    action: z.literal("REPLY_QUESTION"),
    reply: z.string().trim().min(2, "Reply cannot be empty.").max(2000),
  }),
]);

export async function PATCH(req: Request, context: { params: Promise<{ requestId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.HR, Role.MANAGER, Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const { requestId } = await context.params;
  const companyId = auth.user.companyId;
  const tenantDb = forTenant(companyId);

  const existing = await tenantDb.changeRequest.findUnique({ where: { id: requestId } });
  if (!existing) {
    return NextResponse.json({ error: "Change request not found." }, { status: 404 });
  }

  if (existing.requestedById !== auth.user.id) {
    return NextResponse.json(
      { error: "Forbidden: only the requester can acknowledge or reply to this request." },
      { status: 403 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = patchOwnRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid update." },
      { status: 400 },
    );
  }

  if (parsed.data.action === "MARK_SEEN") {
    const updated = await tenantDb.changeRequest.update({
      where: { id: existing.id },
      data: { seenByRequester: true },
      include: {
        requestedBy: { select: { id: true, name: true, email: true, role: true } },
      },
    });
    return NextResponse.json({ request: updated });
  }

  const updated = await tenantDb.changeRequest.update({
    where: { id: existing.id },
    data: {
      requesterReply: parsed.data.reply,
      requesterRepliedAt: new Date(),
      seenByRequester: true,
    },
    include: {
      requestedBy: { select: { id: true, name: true, email: true, role: true } },
    },
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId,
    actorId: auth.user.id,
    action: "CHANGE_REQUEST_REPLIED",
    targetType: "ChangeRequest",
    targetId: existing.id,
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ request: updated });
}
