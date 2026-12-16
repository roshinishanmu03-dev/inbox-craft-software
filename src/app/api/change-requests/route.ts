import { NextResponse } from "next/server";
import { z } from "zod";
import { ChangeRequestStatus, Role } from "@prisma/client";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

const createChangeRequestSchema = z.object({
  title: z.string().trim().min(3, "Title must be at least 3 characters.").max(160),
  details: z.string().trim().min(5, "Details must be at least 5 characters.").max(5000),
});

export async function GET(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR, Role.MANAGER, Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const url = new URL(req.url);
  const summaryOnly = url.searchParams.get("summary") === "1";

  const tenantDb = forTenant(auth.user.companyId);
  const whereScope = auth.user.role === Role.HR ? {} : { requestedById: auth.user.id };

  const unreadCount = await tenantDb.changeRequest.count({
    where: {
      requestedById: auth.user.id,
      seenByRequester: false,
    },
  });

  if (summaryOnly) {
    return NextResponse.json({ unreadCount });
  }

  const requests = await tenantDb.changeRequest.findMany({
    where: whereScope,
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: {
      requestedBy: { select: { id: true, name: true, email: true, role: true } },
    },
  });

  return NextResponse.json({ requests, unreadCount });
}

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR, Role.MANAGER, Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = createChangeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid change request details." },
      { status: 400 },
    );
  }

  const companyId = auth.user.companyId;
  const tenantDb = forTenant(companyId);

  const created = await tenantDb.changeRequest.create({
    data: {
      companyId,
      requestedById: auth.user.id,
      title: parsed.data.title,
      details: parsed.data.details,
      status: ChangeRequestStatus.NEW,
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
    action: "CHANGE_REQUEST_CREATED",
    targetType: "ChangeRequest",
    targetId: created.id,
    metadata: { title: created.title },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ request: created }, { status: 201 });
}
