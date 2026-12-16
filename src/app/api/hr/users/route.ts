import { NextResponse } from "next/server";
import { z } from "zod";
import { Role, UserStatus } from "@prisma/client";
import { generateOneTimePassword, hashSecret } from "@/lib/crypto";
import { getRequestContext, recordAuditLog, requireApiAuth } from "@/lib/auth";
import { forTenant, getPrismaErrorCode } from "@/lib/tenant";
import { dispatchAutomationEvent } from "@/lib/automation-engine";
import { assertCompanyActiveAndUserQuota } from "@/lib/company-limits";

const createHrUserSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(100),
  email: z.string().trim().email("Please enter a valid email address."),
  role: z.enum(["STAFF", "MANAGER"], {
    errorMap: () => ({ message: "HR can only add STAFF or MANAGER users." }),
  }),
  companyId: z.string().optional(),
});

export async function GET() {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const tenantDb = forTenant(auth.user.companyId);
  const users = await tenantDb.user.findMany({
    orderBy: [{ role: "asc" }, { createdAt: "desc" }],
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      status: true,
      mustChangePassword: true,
      lastLoginAt: true,
      createdAt: true,
    },
  });

  return NextResponse.json({ users });
}

export async function POST(req: Request) {
  const guard = await requireApiAuth({ roles: [Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  if (!auth.user.companyId) {
    return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = createHrUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid team member details." },
      { status: 400 },
    );
  }

  if (parsed.data.companyId && parsed.data.companyId !== auth.user.companyId) {
    return NextResponse.json(
      { error: "Forbidden: HR can only add users inside their own company." },
      { status: 403 },
    );
  }

  const quota = await assertCompanyActiveAndUserQuota(auth.user.companyId, 1);
  if (!quota.ok) {
    return NextResponse.json({ error: quota.error }, { status: quota.status });
  }

  const email = parsed.data.email.toLowerCase();
  const oneTimePassword = generateOneTimePassword(14);
  const passwordHash = await hashSecret(oneTimePassword);
  const ctx = await getRequestContext();
  const tenantDb = forTenant(auth.user.companyId);

  try {
    const user = await tenantDb.user.create({
      data: {
        companyId: auth.user.companyId,
        name: parsed.data.name,
        email,
        role: parsed.data.role as Role,
        passwordHash,
        status: UserStatus.ACTIVE,
        mustChangePassword: true,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
        mustChangePassword: true,
        createdAt: true,
      },
    });

    await recordAuditLog({
      companyId: auth.user.companyId,
      actorId: auth.user.id,
      action: "HR_USER_CREATED",
      targetType: "User",
      targetId: user.id,
      metadata: { email: user.email, role: user.role },
      ipAddress: ctx.ipAddress,
    });

    await dispatchAutomationEvent({
      companyId: auth.user.companyId,
      eventName: "NEW_EMPLOYEE_ADDED",
      recipients: [{ email: user.email, name: user.name, company: auth.company?.name || "" }],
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
    console.error("[hr/users] Create error:", err);
    return NextResponse.json({ error: "Unable to create user." }, { status: 500 });
  }
}
