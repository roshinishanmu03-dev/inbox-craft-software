import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { verifyUnsubscribeToken } from "@/lib/unsubscribe";
import { getRequestContext, recordAuditLog } from "@/lib/auth";
import { buildRateLimitResponse, consumeRateLimit, getClientIpFromRequest } from "@/lib/rate-limit";

const unsubSchema = z.object({
  token: z.string().trim().min(5),
});

export async function POST(req: Request) {
  const rl = consumeRateLimit({
    key: `public:unsub:${getClientIpFromRequest(req)}`,
    limit: 60,
    windowMs: 60_000,
  });
  if (!rl.ok) {
    return buildRateLimitResponse(rl);
  }

  let rawToken = "";
  const contentType = req.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    const body = await req.json().catch(() => null);
    const parsed = unsubSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid unsubscribe token." }, { status: 400 });
    }
    rawToken = parsed.data.token;
  } else {
    const url = new URL(req.url);
    rawToken = url.searchParams.get("token") || "";
    if (!rawToken) {
      const formData = await req.formData().catch(() => null);
      rawToken = String(formData?.get("token") || "");
    }
  }

  const verified = verifyUnsubscribeToken(rawToken);
  if (!verified) {
    return NextResponse.json({ error: "Invalid or malformed unsubscribe link." }, { status: 400 });
  }

  const company = await prisma.company.findUnique({
    where: { id: verified.companyId },
    select: { id: true, name: true },
  });
  if (!company) {
    return NextResponse.json({ error: "Company not found." }, { status: 404 });
  }

  await prisma.suppressionEntry.upsert({
    where: {
      companyId_email: {
        companyId: company.id,
        email: verified.email,
      },
    },
    update: { reason: "UNSUBSCRIBED" },
    create: {
      companyId: company.id,
      email: verified.email,
      reason: "UNSUBSCRIBED",
    },
  });

  const ctx = await getRequestContext();
  await recordAuditLog({
    companyId: company.id,
    actorId: null,
    action: "RECIPIENT_UNSUBSCRIBED",
    targetType: "SuppressionEntry",
    metadata: { email: verified.email },
    ipAddress: ctx.ipAddress,
  });

  return NextResponse.json({
    ok: true,
    email: verified.email,
    companyName: company.name,
  });
}
