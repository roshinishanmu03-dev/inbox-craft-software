import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";

const hrSettingsSchema = z.object({
  leaveRequiresHrApproval: z.boolean().optional(),
  dailySendCap: z.number().int().min(1).max(100000).optional(),
  highVolumeAlertThreshold: z.number().int().min(1).max(100000).optional(),
  testModeEnabled: z.boolean().optional(),
  testModeEmail: z.string().trim().email().nullable().optional().or(z.literal("")),
  companyFooterAddress: z.string().trim().max(300).nullable().optional(),
});

export async function PATCH(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = hrSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid settings payload." },
      { status: 400 },
    );
  }

  const updateData: Record<string, unknown> = {};
  if (parsed.data.leaveRequiresHrApproval !== undefined) {
    updateData.leaveRequiresHrApproval = parsed.data.leaveRequiresHrApproval;
  }
  if (parsed.data.dailySendCap !== undefined) {
    updateData.dailySendCap = parsed.data.dailySendCap;
  }
  if (parsed.data.highVolumeAlertThreshold !== undefined) {
    updateData.highVolumeAlertThreshold = parsed.data.highVolumeAlertThreshold;
  }
  if (parsed.data.testModeEnabled !== undefined) {
    updateData.testModeEnabled = parsed.data.testModeEnabled;
  }
  if (parsed.data.testModeEmail !== undefined) {
    updateData.testModeEmail = parsed.data.testModeEmail
      ? parsed.data.testModeEmail.toLowerCase()
      : null;
  }
  if (parsed.data.companyFooterAddress !== undefined) {
    updateData.companyFooterAddress = parsed.data.companyFooterAddress || null;
  }

  const settings = await prisma.companySettings.upsert({
    where: { companyId: auth.user.companyId },
    update: updateData,
    create: {
      companyId: auth.user.companyId,
      ...updateData,
    },
    select: {
      companyId: true,
      leaveRequiresHrApproval: true,
      dailySendCap: true,
      highVolumeAlertThreshold: true,
      testModeEnabled: true,
      testModeEmail: true,
      companyFooterAddress: true,
    },
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId: auth.user.companyId,
    actorId: auth.user.id,
    action: "COMPANY_SETTINGS_UPDATED",
    targetType: "CompanySettings",
    metadata: updateData,
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({ settings });
}
