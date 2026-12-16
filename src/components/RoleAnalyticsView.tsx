"use client";

interface Metric {
  label: string;
  value: number;
  testId: string;
  tone?: "brand" | "accent" | "success" | "warning" | "danger";
}

interface RoleAnalyticsViewProps {
  title: string;
  subtitle: string;
  metrics: Metric[];
  testId: string;
}

const toneColors: Record<NonNullable<Metric["tone"]>, string> = {
  brand: "var(--brand)",
  accent: "var(--accent)",
  success: "var(--success)",
  warning: "var(--warning)",
  danger: "var(--danger)",
};

export function RoleAnalyticsView({ title, subtitle, metrics, testId }: RoleAnalyticsViewProps) {
  const maxValue = Math.max(1, ...metrics.map((metric) => metric.value));

  return (
    <div className="ic-card p-5 space-y-5" data-testid={testId}>
      <div>
        <h3 className="text-base font-bold">{title}</h3>
        <p className="text-xs ic-muted">{subtitle}</p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {metrics.map((metric) => (
          <div
            key={metric.testId}
            className="rounded-lg border border-[var(--border-default)] p-3 space-y-2"
          >
            <p className="text-xs ic-muted">{metric.label}</p>
            <p className="text-2xl font-bold tabular-nums" data-testid={metric.testId}>
              {metric.value}
            </p>
            <div className="h-1.5 overflow-hidden rounded-full ic-subtle">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.max(metric.value > 0 ? 4 : 0, (metric.value / maxValue) * 100)}%`,
                  backgroundColor: toneColors[metric.tone || "brand"],
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
