import { NextResponse } from "next/server";
import { z } from "zod";
import { ChangeRequestStatus, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { sendChangeRequestUpdateEmail } from "@/lib/mailer";

const updateChangeRequestSchema = z.object({
  status: z.enum(["IN_PROGRESS", "DONE", "DECLINED"]),
  rootNote: z.string().trim().max(2000).optional(),
  rootQuestion: z.string().trim().max(2000).optional(),
});

export async function PATCH(req: Request, context: { params: Promise<{ requestId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.ROOT_ADMIN] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  const { requestId } = await context.params;
  const existing = await prisma.changeRequest.findUnique({
    where: { id: requestId },
    include: {
      company: { select: { id: true, name: true, slug: true } },
      requestedBy: { select: { id: true, name: true, email: true, role: true } },
    },
  });

  if (!existing) {
    return NextResponse.json({ error: "Change request not found." }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateChangeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid change request update." },
      { status: 400 },
    );
  }

  const noteText = parsed.data.rootNote?.trim();
  const questionText = parsed.data.rootQuestion?.trim();

  if (parsed.data.status === "DECLINED" && !noteText && !existing.rootNote) {
    return NextResponse.json(
      { error: "Please include a note explaining why this request was declined." },
      { status: 400 },
    );
  }

  const now = new Date();
  const updated = await prisma.changeRequest.update({
    where: { id: existing.id },
    data: {
      status: parsed.data.status as ChangeRequestStatus,
      ...(noteText !== undefined ? { rootNote: noteText || null } : {}),
      ...(questionText !== undefined ? { rootQuestion: questionText || null } : {}),
      seenByRequester: false,
      updatedByRootAt: now,
    },
    include: {
      company: { select: { id: true, name: true, slug: true, isActive: true, plan: true } },
      requestedBy: { select: { id: true, name: true, email: true, role: true } },
    },
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId: existing.companyId,
    actorId: auth.user.id,
    action: "CHANGE_REQUEST_UPDATED",
    targetType: "ChangeRequest",
    targetId: existing.id,
    metadata: {
      status: updated.status,
      hasNote: Boolean(updated.rootNote),
      hasQuestion: Boolean(updated.rootQuestion),
    },
    ipAddress: ctx.ipAddress,
  });

  await sendChangeRequestUpdateEmail(existing.requestedBy.email, existing.requestedBy.name, {
    requestId: updated.id,
    title: updated.title,
    status: updated.status,
    rootNote: updated.rootNote,
    rootQuestion: updated.rootQuestion,
  }).catch((err) => console.error("[change-request] Notification email error:", err));

  return NextResponse.json({ request: updated });
}
