import { NextResponse } from "next/server";
import { z } from "zod";
import { Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { generateOneTimePassword, hashSecret } from "@/lib/crypto";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant, getPrismaErrorCode } from "@/lib/tenant";
import { dispatchAutomationEvent } from "@/lib/automation-engine";
import { assertCompanyActiveAndUserQuota } from "@/lib/company-limits";

const createCompanyUserSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(100),
  email: z.string().trim().email("Please enter a valid email address."),
  role: z.enum(["HR", "MANAGER", "STAFF"]),
});

export async function POST(req: Request, context: { params: Promise<{ companyId: string }> }) {
  const guard = await requireApiAuth({ roles: [Role.ROOT_ADMIN] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  const { companyId } = await context.params;
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) {
    return NextResponse.json({ error: "Company not found." }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const parsed = createCompanyUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid user details." },
      { status: 400 },
    );
  }

  const quota = await assertCompanyActiveAndUserQuota(companyId, 1);
  if (!quota.ok) {
    return NextResponse.json({ error: quota.error }, { status: quota.status });
  }

  const email = parsed.data.email.toLowerCase();
  const oneTimePassword = generateOneTimePassword(14);
  const passwordHash = await hashSecret(oneTimePassword);
  const ctx = await getRequestContext();
  const tenantDb = forTenant(companyId);

  try {
    const user = await tenantDb.user.create({
      data: {
        companyId,
        name: parsed.data.name,
        email,
        role: parsed.data.role as Role,
        passwordHash,
        status: UserStatus.ACTIVE,
        mustChangePassword: true,
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        companyId: true,
        status: true,
        mustChangePassword: true,
        createdAt: true,
      },
    });

    await recordAuditLog({
      companyId,
      actorId: auth.user.id,
      action: "USER_CREATED",
      targetType: "User",
      targetId: user.id,
      metadata: { email: user.email, role: user.role },
      ipAddress: ctx.ipAddress,
    });

    await dispatchAutomationEvent({
      companyId,
      eventName: "NEW_EMPLOYEE_ADDED",
      recipients: [{ email: user.email, name: user.name, company: company.name }],
      eventContext: {
        name: user.name,
        email: user.email,
        role: user.role,
        event: "NEW_EMPLOYEE_ADDED",
      },
      actorId: auth.user.id,
    }).catch((err) => console.error("[automation:event] NEW_EMPLOYEE_ADDED error:", err));

    return NextResponse.json({ user, oneTimePassword }, { status: 201 });
  } catch (err) {
    if (getPrismaErrorCode(err) === "P2002") {
      return NextResponse.json(
        { error: "A user with this email address already exists." },
        { status: 409 },
      );
    }
    console.error("[root/company/users] Error:", err);
    return NextResponse.json({ error: "Unable to create user." }, { status: 500 });
  }
}
