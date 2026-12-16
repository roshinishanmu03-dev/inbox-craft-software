import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { Role } from "@prisma/client";
import { requireAuth } from "@/lib/auth";
import { isDevMailboxEnabled } from "@/lib/env";
import { getAuthorizedMailDetail } from "@/lib/mail-access";
import { AppShell } from "@/components/AppShell";
import { MailDetailClient } from "@/components/MailDetailClient";

async function MailDetailContent({
  paramsPromise,
}: {
  paramsPromise: Promise<{ mailId: string }>;
}) {
  const { mailId } = await paramsPromise;
  const auth = await requireAuth({ roles: [Role.STAFF, Role.MANAGER, Role.HR] });
  const homeHref =
    auth.user.role === Role.HR ? "/hr" : auth.user.role === Role.MANAGER ? "/manager" : "/staff";

  const access = await getAuthorizedMailDetail(mailId, {
    id: auth.user.id,
    role: auth.user.role,
    companyId: auth.user.companyId,
  });

  if (!access.ok) {
    if (access.status === 403) {
      redirect("/forbidden");
    }
    notFound();
  }

  const m = access.mail;
  const serializedMail = {
    id: m.id,
    scope: m.scope,
    type: m.type,
    subject: m.subject,
    body: m.body,
    status: m.status,
    notSentReason: m.notSentReason,
    replyToAddress: m.replyToAddress,
    recipientCount: m.recipientCount,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
    sentAt: m.sentAt ? m.sentAt.toISOString() : null,
    author: m.author,
    versions: m.versions.map((v) => ({
      id: v.id,
      versionNumber: v.versionNumber,
      subject: v.subject,
      body: v.body,
      createdAt: v.createdAt.toISOString(),
      editedBy: v.editedBy,
    })),
    notes: m.notes.map((n) => ({
      id: n.id,
      text: n.text,
      toRole: n.toRole,
      createdAt: n.createdAt.toISOString(),
      author: n.author,
    })),
    recipients: m.recipients.map((r) => ({
      id: r.id,
      email: r.email,
      name: r.name,
      company: r.company,
      deliveryStatus: r.deliveryStatus,
      notSentReason: r.notSentReason,
      isImportant: r.isImportant,
      hasReplied: r.hasReplied,
      lastRepliedAt: r.lastRepliedAt ? r.lastRepliedAt.toISOString() : null,
      replyOutcome: r.replyOutcome,
    })),
    replies: m.replies.map((rp) => ({
      id: rp.id,
      senderEmail: rp.senderEmail,
      senderName: rp.senderName,
      toAddress: rp.toAddress,
      subject: rp.subject,
      body: rp.body,
      classification: rp.classification as "ACCEPTED" | "REJECTED" | "NEEDS_FOLLOW_UP",
      aiClassification: rp.aiClassification as "ACCEPTED" | "REJECTED" | "NEEDS_FOLLOW_UP" | null,
      classificationReason: rp.classificationReason,
      classificationSource: rp.classificationSource,
      isAngry: rp.isAngry,
      overriddenBy: rp.overriddenBy,
      overriddenAt: rp.overriddenAt ? rp.overriddenAt.toISOString() : null,
      overrideReason: rp.overrideReason,
      receivedAt: rp.receivedAt.toISOString(),
      recipientImportant: Boolean(rp.recipient?.isImportant),
    })),
    managerAlerts: m.managerAlerts.map((a) => ({
      id: a.id,
      alertType: a.alertType,
      message: a.message,
      isRead: a.isRead,
      createdAt: a.createdAt.toISOString(),
    })),
  };

  return (
    <AppShell
      userName={auth.user.name}
      userEmail={auth.user.email}
      userRole={auth.user.role}
      companyName={auth.company?.name ?? "Company"}
      homeHref={homeHref}
    >
      <MailDetailClient
        initialMail={serializedMail}
        homeHref={homeHref}
        userRole={auth.user.role}
        canSimulateReply={isDevMailboxEnabled() || process.env.NODE_ENV !== "production"}
      />
    </AppShell>
  );
}

export default function MailPage({ params }: { params: Promise<{ mailId: string }> }) {
  return (
    <Suspense fallback={<div className="p-8 ic-muted text-sm">Loading mail page…</div>}>
      <MailDetailContent paramsPromise={params} />
    </Suspense>
  );
}
