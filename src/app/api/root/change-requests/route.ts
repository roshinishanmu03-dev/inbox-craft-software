import { NextResponse } from "next/server";
import { ChangeRequestStatus, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";

export async function GET(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.ROOT_ADMIN] });
  if (!guard.ok) return guard.response;

  const url = new URL(req.url);
  const statusParam = url.searchParams.get("status")?.trim();
  const companyIdParam = url.searchParams.get("companyId")?.trim();

  const statusFilter =
    statusParam && Object.values(ChangeRequestStatus).includes(statusParam as ChangeRequestStatus)
      ? (statusParam as ChangeRequestStatus)
      : undefined;

  const requests = await prisma.changeRequest.findMany({
    where: {
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(companyIdParam ? { companyId: companyIdParam } : {}),
    },
    orderBy: [{ createdAt: "desc" }],
    take: 200,
    include: {
      company: { select: { id: true, name: true, slug: true, isActive: true, plan: true } },
      requestedBy: { select: { id: true, name: true, email: true, role: true } },
    },
  });

  return NextResponse.json({ requests });
}
