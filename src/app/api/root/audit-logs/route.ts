import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";

export async function GET(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.ROOT_ADMIN] });
  if (!guard.ok) return guard.response;

  const url = new URL(req.url);
  const companyId = url.searchParams.get("companyId")?.trim();

  const logs = await prisma.auditLog.findMany({
    where: companyId ? { companyId } : undefined,
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      actor: { select: { id: true, name: true, email: true, role: true } },
      company: { select: { id: true, name: true, slug: true } },
    },
  });

  return NextResponse.json({ logs });
}
