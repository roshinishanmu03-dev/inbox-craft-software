import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

export async function POST(
  _req: Request,
  context: { params: Promise<{ announcementId: string }> },
) {
  const guard = await requireApiAuth({ roles: [Role.HR, Role.MANAGER, Role.STAFF] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const { announcementId } = await context.params;
  const companyId = auth.user.companyId;
  const tenantDb = forTenant(companyId);

  const announcement = await tenantDb.announcement.findUnique({
    where: { id: announcementId },
  });

  if (!announcement || !announcement.publishedAt) {
    return NextResponse.json({ error: "Announcement not found." }, { status: 404 });
  }

  const existing = await tenantDb.announcementRead.findFirst({
    where: { announcementId: announcement.id, userId: auth.user.id },
  });

  const readRecord =
    existing ??
    (await tenantDb.announcementRead.create({
      data: {
        companyId,
        announcementId: announcement.id,
        userId: auth.user.id,
        readAt: new Date(),
      },
    }));

  return NextResponse.json({
    ok: true,
    announcementId: announcement.id,
    readAt: readRecord.readAt.toISOString(),
  });
}
