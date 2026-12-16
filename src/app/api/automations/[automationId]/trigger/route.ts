import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";
import { executeAutomationById } from "@/lib/automation-engine";

export async function POST(_req: Request, context: { params: Promise<{ automationId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.STAFF, Role.MANAGER, Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const { automationId } = await context.params;
  const tenantDb = forTenant(auth.user.companyId);
  const existing = await tenantDb.automation.findUnique({ where: { id: automationId } });
  if (!existing) {
    return NextResponse.json({ error: "Automation not found." }, { status: 404 });
  }
  if (auth.user.role === Role.STAFF && existing.createdById !== auth.user.id) {
    return NextResponse.json(
      { error: "Forbidden: staff can only run their own automations." },
      { status: 403 },
    );
  }
  if (auth.user.role === Role.MANAGER && existing.roleScope === Role.HR) {
    return NextResponse.json(
      { error: "Forbidden: managers cannot trigger HR automations." },
      { status: 403 },
    );
  }

  const result = await executeAutomationById({
    automationId: existing.id,
    companyId: auth.user.companyId,
    triggerSource: existing.triggerSource === "SCHEDULE" ? "SCHEDULE" : "MANUAL",
    actorId: auth.user.id,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, run: "run" in result ? result.run : null },
      { status: result.status },
    );
  }

  return NextResponse.json({ mail: result.mail, run: result.run }, { status: 201 });
}
