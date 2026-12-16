import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.HR, Role.MANAGER, Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const tenantDb = forTenant(auth.user.companyId);
  const announcements = await tenantDb.announcement.findMany({
    where: { publishedAt: { not: null } },
    orderBy: { publishedAt: "desc" },
    take: 25,
    include: {
      author: { select: { name: true, role: true } },
      reads: {
        where: { userId: auth.user.id },
        select: { readAt: true },
      },
    },
  });

  return NextResponse.json({
    announcements: announcements.map((a) => ({
      id: a.id,
      title: a.title,
      body: a.body,
      publishedAt: a.publishedAt?.toISOString() ?? null,
      authorName: a.author.name,
      isRead: a.reads.length > 0,
      readAt: a.reads[0]?.readAt.toISOString() ?? null,
    })),
  });
}
