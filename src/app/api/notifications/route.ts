import { NextResponse } from "next/server";
import { ChangeRequestStatus, MailScope, MailStatus, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiAuth } from "@/lib/auth";
import { forTenant } from "@/lib/tenant";

interface NotificationItem {
  id: string;
  title: string;
  detail: string;
  href: string;
  count?: number;
}

export async function GET() {
  const guard = await requireApiAuth({
    roles: [Role.ROOT_ADMIN, Role.HR, Role.MANAGER, Role.STAFF],
  });
  if (!guard.ok) return guard.response;
  const { auth } = guard;
  const items: NotificationItem[] = [];

  if (auth.user.role === Role.ROOT_ADMIN) {
    const openRequests = await prisma.changeRequest.count({
      where: { status: { in: [ChangeRequestStatus.NEW, ChangeRequestStatus.IN_PROGRESS] } },
    });
    if (openRequests > 0) {
      items.push({
        id: "root-change-requests",
        title: `${openRequests} platform request${openRequests === 1 ? "" : "s"}`,
        detail: "Requires root administrator review",
        href: "/root",
        count: openRequests,
      });
    }
  } else {
    if (!auth.user.companyId) {
      return NextResponse.json({ error: "Forbidden: missing company scope." }, { status: 403 });
    }

    const tenantDb = forTenant(auth.user.companyId);

    const unreadReplies = await tenantDb.changeRequest.count({
      where: {
        requestedById: auth.user.id,
        seenByRequester: false,
      },
    });
    if (unreadReplies > 0) {
      items.push({
        id: "change-request-replies",
        title: `${unreadReplies} change request update${unreadReplies === 1 ? "" : "s"}`,
        detail: "Open the change requests page",
        href: "/change-requests",
        count: unreadReplies,
      });
    }

    if (auth.user.role === Role.HR) {
      const [waitingMails, pendingLeaves] = await Promise.all([
        tenantDb.mail.count({
          where: { scope: MailScope.EXTERNAL, status: MailStatus.WAITING_HR },
        }),
        tenantDb.leaveRequest.count({ where: { status: "PENDING" } }),
      ]);

      if (waitingMails > 0) {
        items.push({
          id: "hr-mail-queue",
          title: `${waitingMails} mail${waitingMails === 1 ? "" : "s"} awaiting HR approval`,
          detail: "Review the HR approval queue",
          href: "/hr",
          count: waitingMails,
        });
      }
      if (pendingLeaves > 0) {
        items.push({
          id: "hr-leave-requests",
          title: `${pendingLeaves} pending leave request${pendingLeaves === 1 ? "" : "s"}`,
          detail: "Open HR operations",
          href: "/hr",
          count: pendingLeaves,
        });
      }
    }

    if (auth.user.role === Role.MANAGER) {
      const [waitingMails, pendingLeaves, unreadAlerts] = await Promise.all([
        tenantDb.mail.count({
          where: {
            scope: MailScope.EXTERNAL,
            status: MailStatus.WAITING_MANAGER,
          },
        }),
        tenantDb.leaveRequest.count({ where: { status: "PENDING" } }),
        tenantDb.managerAlert.count({ where: { isRead: false } }).catch(() => 0),
      ]);

      if (waitingMails > 0) {
        items.push({
          id: "manager-mail-queue",
          title: `${waitingMails} mail${waitingMails === 1 ? "" : "s"} awaiting approval`,
          detail: "Open the manager approval queue",
          href: "/manager",
          count: waitingMails,
        });
      }
      if (pendingLeaves > 0) {
        items.push({
          id: "manager-leave-requests",
          title: `${pendingLeaves} pending leave request${pendingLeaves === 1 ? "" : "s"}`,
          detail: "Open leave approvals",
          href: "/manager",
          count: pendingLeaves,
        });
      }
      if (unreadAlerts > 0) {
        items.push({
          id: "manager-alerts",
          title: `${unreadAlerts} manager alert${unreadAlerts === 1 ? "" : "s"}`,
          detail: "Review customer and mail alerts",
          href: "/manager",
          count: unreadAlerts,
        });
      }
    }

    if (auth.user.role === Role.STAFF) {
      const [changedMails, pendingLeaves, recentLeaveUpdates] = await Promise.all([
        tenantDb.mail.count({
          where: {
            authorId: auth.user.id,
            status: MailStatus.CHANGES_REQUESTED,
          },
        }),
        tenantDb.leaveRequest.count({
          where: { userId: auth.user.id, status: "PENDING" },
        }),
        tenantDb.leaveRequest.count({
          where: {
            userId: auth.user.id,
            status: { in: ["APPROVED", "REJECTED"] },
          },
        }),
      ]);

      if (changedMails > 0) {
        items.push({
          id: "staff-mail-changes",
          title: `${changedMails} mail${changedMails === 1 ? "" : "s"} need changes`,
          detail: "Open My mails",
          href: "/staff",
          count: changedMails,
        });
      }
      if (pendingLeaves > 0) {
        items.push({
          id: "staff-leave-pending",
          title: `${pendingLeaves} leave request${pendingLeaves === 1 ? "" : "s"} pending`,
          detail: "Open leave requests",
          href: "/staff",
          count: pendingLeaves,
        });
      } else if (recentLeaveUpdates > 0) {
        items.push({
          id: "staff-leave-updated",
          title: `${recentLeaveUpdates} leave result${recentLeaveUpdates === 1 ? "" : "s"}`,
          detail: "Approved or rejected requests",
          href: "/staff",
          count: recentLeaveUpdates,
        });
      }
    }
  }

  return NextResponse.json({
    items,
    count: items.reduce((sum, item) => sum + (item.count ?? 1), 0),
  });
}
