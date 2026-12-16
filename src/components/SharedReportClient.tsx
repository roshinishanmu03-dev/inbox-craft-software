"use client";

import Link from "next/link";
import {
  AnalyticsOverviewView,
  DailyReportView,
  type DailyReportData,
  type HrAnalyticsData,
} from "@/components/HrAnalyticsPanels";

interface SharedReportClientProps {
  homeHref: string;
  userRole: string;
  share: {
    id: string;
    title: string;
    reportType: string;
    reportDate: string;
    shareWithManager: boolean;
    shareWithStaff: boolean;
    isRevoked: boolean;
    createdAt: string;
    createdBy: { name: string; email: string };
  };
  analytics?: HrAnalyticsData;
  daily?: DailyReportData;
}

export function SharedReportClient({
  homeHref,
  userRole,
  share,
  analytics,
  daily,
}: SharedReportClientProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            href={homeHref}
            className="text-xs font-semibold text-[var(--brand)] hover:underline"
          >
            &larr; Back to {userRole.toLowerCase()} workspace
          </Link>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="shared-report-title">
            {share.title}
          </h1>
          <p className="text-xs ic-muted">
            Shared by {share.createdBy.name} ({share.createdBy.email}) · Type: {share.reportType} ·
            Date: {share.reportDate}
            {share.isRevoked ? " · REVOKED (HR preview)" : ""}
          </p>
        </div>
      </div>

      {daily ? (
        <DailyReportView
          daily={daily}
          loadingDate={false}
          drilldownApiUrl={`/api/reports/shared/${share.id}/mails`}
        />
      ) : analytics ? (
        <AnalyticsOverviewView
          analytics={analytics}
          scopeView={analytics.scopeView}
          loadingScope={false}
          exportBaseUrl={`/api/reports/shared/${share.id}/export`}
        />
      ) : null}
    </div>
  );
}
