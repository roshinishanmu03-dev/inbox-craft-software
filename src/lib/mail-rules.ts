import { ApprovalLevel, type Prisma } from "@prisma/client";

export const DEFAULT_HR_MAIL_TYPES = [
  "offer letter",
  "interview result",
  "rejection letter",
  "policy change",
  "salary or bonus",
  "exit mail",
  "legal or compliance",
  "company-wide announcement to external parties",
] as const;

export const DEFAULT_MANAGER_MAIL_TYPES = [
  "follow-up",
  "quotation",
  "meeting request",
  "support reply",
  "invoice reminder",
  "vendor order",
  "team report",
] as const;

export const DEFAULT_MAIL_TYPE_RULES: Array<{ type: string; level: ApprovalLevel }> = [
  ...DEFAULT_HR_MAIL_TYPES.map((type) => ({ type, level: ApprovalLevel.HR })),
  ...DEFAULT_MANAGER_MAIL_TYPES.map((type) => ({ type, level: ApprovalLevel.MANAGER })),
];

export async function createDefaultMailTypeRules(tx: Prisma.TransactionClient, companyId: string) {
  await tx.mailTypeRule.createMany({
    data: DEFAULT_MAIL_TYPE_RULES.map((rule) => ({
      companyId,
      type: rule.type,
      level: rule.level,
    })),
    skipDuplicates: true,
  });
}
