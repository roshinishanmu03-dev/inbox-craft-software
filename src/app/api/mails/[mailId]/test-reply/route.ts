import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@prisma/client";
import { requireApiAuth } from "@/lib/auth";
import { isDevMailboxEnabled } from "@/lib/env";
import { getAuthorizedMailDetail } from "@/lib/mail-access";
import { processInboundReply } from "@/lib/reply-tracker";

const testReplySchema = z.object({
  fromEmail: z.string().trim().email("Valid sender email is required."),
  fromName: z.string().trim().max(150).optional(),
  subject: z.string().trim().min(1).max(250).optional(),
  body: z.string().trim().min(2, "Reply body is required.").max(10000),
});

export async function POST(req: Request, context: { params: Promise<{ mailId: string }> }) {
  if (!isDevMailboxEnabled() && process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "Test reply simulator is disabled in production." },
      { status: 404 },
    );
  }

  const guard = await requireApiAuth({ roles: [Role.STAFF, Role.MANAGER, Role.HR] });
  if (!guard.ok) return guard.response;
  const { auth } = guard;

  const { mailId } = await context.params;
  const access = await getAuthorizedMailDetail(mailId, {
    id: auth.user.id,
    role: auth.user.role,
    companyId: auth.user.companyId,
  });

  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const body = await req.json().catch(() => null);
  const parsed = testReplySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid test reply payload." },
      { status: 400 },
    );
  }

  const fromHeader = parsed.data.fromName
    ? `${parsed.data.fromName} <${parsed.data.fromEmail.toLowerCase()}>`
    : parsed.data.fromEmail.toLowerCase();

  const result = await processInboundReply({
    toAddresses: [access.mail.replyToAddress],
    from: fromHeader,
    subject: parsed.data.subject || `Re: ${access.mail.subject}`,
    body: parsed.data.body,
    externalMessageId: `test_reply_${crypto.randomUUID()}`,
  });

  if (!result.matched) {
    return NextResponse.json({ error: result.reason }, { status: 400 });
  }

  return NextResponse.json(
    {
      reply: result.reply,
      stoppedAutomations: result.stoppedAutomations,
      alertCreated: result.alertCreated,
    },
    { status: 201 },
  );
}
