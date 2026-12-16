import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyCompanyWebhookRequest } from "@/lib/webhook-keys";
import { forTenant } from "@/lib/tenant";
import { executeAutomationById } from "@/lib/automation-engine";
import { recordAuditLog } from "@/lib/auth";
import { buildRateLimitResponse, consumeRateLimit, getClientIpFromRequest } from "@/lib/rate-limit";
import { logError } from "@/lib/logger";

const webhookBodySchema = z.object({
  automationId: z.string().trim().optional(),
  event: z.string().trim().optional(),
  recipients: z
    .array(
      z.object({
        email: z.string().trim().email(),
        name: z.string().trim().max(120).optional(),
        company: z.string().trim().max(120).optional(),
        isImportant: z.boolean().optional(),
      }),
    )
    .max(5000)
    .optional(),
  variables: z.record(z.string()).optional(),
  subject: z.string().trim().max(250).optional(),
  body: z.string().trim().max(20000).optional(),
});

export async function POST(req: Request) {
  const rl = consumeRateLimit({
    key: `webhook:automations:${getClientIpFromRequest(req)}`,
    limit: 120,
    windowMs: 60_000,
  });
  if (!rl.ok) {
    logError("webhook_rate_limited", undefined, { ip: getClientIpFromRequest(req) });
    return buildRateLimitResponse(rl);
  }

  const rawBody = await req.text();
  const apiKey =
    req.headers.get("x-api-key") ||
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    null;
  const signatureHeader =
    req.headers.get("x-webhook-signature") || req.headers.get("x-hub-signature-256") || null;
  const timestampHeader = req.headers.get("x-webhook-timestamp") || null;

  const authResult = await verifyCompanyWebhookRequest({
    apiKey,
    signatureHeader,
    timestampHeader,
    rawBody,
  });

  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  let jsonPayload: unknown = {};
  if (rawBody.trim()) {
    try {
      jsonPayload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
    }
  }

  const parsed = webhookBodySchema.safeParse(jsonPayload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid webhook body." },
      { status: 400 },
    );
  }

  const tenantDb = forTenant(authResult.companyId);
  const { automationId, recipients, variables, subject, body } = parsed.data;

  const targetAutomations = automationId
    ? await tenantDb.automation.findMany({
        where: { id: automationId, triggerSource: "WEBHOOK" },
      })
    : await tenantDb.automation.findMany({
        where: { triggerSource: "WEBHOOK", isActive: true },
        orderBy: { createdAt: "desc" },
        take: 10,
      });

  if (targetAutomations.length === 0) {
    return NextResponse.json(
      { error: "No matching active webhook automation found for this company." },
      { status: 404 },
    );
  }

  const runs = [];
  for (const auto of targetAutomations) {
    const res = await executeAutomationById({
      automationId: auto.id,
      companyId: authResult.companyId,
      triggerSource: "WEBHOOK",
      overrideRecipients: recipients,
      eventContext: variables,
      overrideSubject: subject,
      overrideBody: body,
    });
    runs.push({
      automationId: auto.id,
      ok: res.ok,
      mailId: res.ok ? res.mail.id : null,
      mailStatus: res.ok ? res.mail.status : null,
      error: res.ok ? null : res.error,
    });
  }

  await recordAuditLog({
    companyId: authResult.companyId,
    actorId: null,
    action: "WEBHOOK_AUTOMATION_TRIGGERED",
    targetType: "CompanyWebhookKey",
    targetId: authResult.keyId,
    metadata: { keyName: authResult.keyName, triggeredCount: runs.length, runs },
  });

  return NextResponse.json({
    ok: true,
    companyId: authResult.companyId,
    triggeredCount: runs.length,
    runs,
  });
}
