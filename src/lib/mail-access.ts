import { Role } from "@prisma/client";
import { forTenant } from "@/lib/tenant";
import { buildMailReplyToAddress } from "@/lib/reply-to";

export interface AuthorizedUserContext {
  id: string;
  role: Role;
  companyId: string | null;
}

export async function getAuthorizedMailDetail(mailId: string, user: AuthorizedUserContext) {
  if (!user.companyId) {
    return { ok: false as const, status: 403, error: "Forbidden: missing company scope." };
  }

  if (user.role !== Role.STAFF && user.role !== Role.MANAGER && user.role !== Role.HR) {
    return {
      ok: false as const,
      status: 403,
      error: "Forbidden: only mail author, manager, or HR can access this mail.",
    };
  }

  const tenantDb = forTenant(user.companyId);
  const mail = await tenantDb.mail.findUnique({
    where: { id: mailId },
    include: {
      author: { select: { id: true, name: true, email: true, role: true } },
      versions: {
        orderBy: { versionNumber: "desc" },
        include: { editedBy: { select: { name: true, role: true } } },
      },
      notes: {
        orderBy: { createdAt: "asc" },
        include: { author: { select: { id: true, name: true, role: true } } },
      },
      approvalEvents: {
        orderBy: { createdAt: "asc" },
        include: { actor: { select: { id: true, name: true, role: true } } },
      },
      recipients: {
        orderBy: { createdAt: "asc" },
        take: 100,
        select: {
          id: true,
          email: true,
          name: true,
          company: true,
          deliveryStatus: true,
          notSentReason: true,
          resendMessageId: true,
          isImportant: true,
          hasReplied: true,
          lastRepliedAt: true,
          replyOutcome: true,
        },
      },
      replies: {
        orderBy: { receivedAt: "asc" },
        include: {
          overriddenBy: { select: { id: true, name: true, role: true } },
          recipient: {
            select: { id: true, email: true, name: true, company: true, isImportant: true },
          },
        },
      },
      managerAlerts: {
        orderBy: { createdAt: "desc" },
        take: 10,
      },
    },
  });

  if (!mail) {
    return { ok: false as const, status: 404, error: "Mail not found." };
  }

  if (user.role === Role.STAFF && mail.authorId !== user.id) {
    return {
      ok: false as const,
      status: 403,
      error: "Forbidden: staff can only view or manage their own mails.",
    };
  }

  const replyToAddress = mail.replyToAddress || buildMailReplyToAddress(mail.id);

  return {
    ok: true as const,
    mail: {
      ...mail,
      replyToAddress,
    },
  };
}
