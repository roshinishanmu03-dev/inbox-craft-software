import { MailScope, Role } from "@prisma/client";

export interface AutomationPreset {
  key: string;
  name: string;
  roleScope: Role;
  description: string;
  scope: MailScope;
  mailType: string;
  defaultTriggerSource: "SCHEDULE" | "CSV_UPLOAD" | "WEBHOOK" | "EVENT" | "MANUAL";
  defaultEventName?: "NEW_EMPLOYEE_ADDED" | "LEAVE_APPROVED";
  defaultCron?: string;
  defaultTargetAudience?: "ALL_EMPLOYEES" | "MANAGERS" | "HR" | "STAFF" | "CUSTOM_RECIPIENTS";
  defaultSubject: string;
  defaultBody: string;
}

export const AUTOMATION_PRESETS: AutomationPreset[] = [
  {
    key: "STAFF_FOLLOW_UP",
    name: "Client Follow-up (No Reply)",
    roleScope: Role.STAFF,
    description: "Follow up automatically with external leads who have not replied.",
    scope: MailScope.EXTERNAL,
    mailType: "follow-up",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 10 * * 1-5",
    defaultTargetAudience: "CUSTOM_RECIPIENTS",
    defaultSubject: "Following up on our recent proposal",
    defaultBody:
      "Hello {{name}},\n\nI wanted to follow up on my previous note regarding {{company}}. Let me know if you have any questions or would like to review next steps.\n\nBest regards,\n{{sender}}",
  },
  {
    key: "STAFF_INVOICE_REMINDER",
    name: "Invoice Reminder Series",
    roleScope: Role.STAFF,
    description: "Scheduled or CSV-driven billing reminders requiring manager approval.",
    scope: MailScope.EXTERNAL,
    mailType: "invoice reminder",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 9 * * 1",
    defaultTargetAudience: "CUSTOM_RECIPIENTS",
    defaultSubject: "Invoice reminder for {{company}}",
    defaultBody:
      "Hello {{name}},\n\nThis is a reminder regarding your upcoming invoice with {{myCompany}}. Please confirm payment schedule or let us know if you need another copy.\n\nRegards,\n{{sender}}",
  },
  {
    key: "MANAGER_WEEKLY_TEAM_REPORT",
    name: "Manager Weekly Team Report",
    roleScope: Role.MANAGER,
    description: "Weekly internal summary mail sent directly to HR.",
    scope: MailScope.INTERNAL,
    mailType: "team report",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 9 * * 1",
    defaultTargetAudience: "HR",
    defaultSubject: "Weekly Team Report — {{myCompany}}",
    defaultBody:
      "Hello HR Team,\n\nHere is our weekly team status and operations summary from {{sender}}.\n\nBest regards,\n{{sender}}",
  },
  {
    key: "HR_ONBOARDING_SERIES",
    name: "HR Onboarding Welcome Series",
    roleScope: Role.HR,
    description: "Triggered when a new employee is added to welcome them internally.",
    scope: MailScope.INTERNAL,
    mailType: "team report",
    defaultTriggerSource: "EVENT",
    defaultEventName: "NEW_EMPLOYEE_ADDED",
    defaultTargetAudience: "CUSTOM_RECIPIENTS",
    defaultSubject: "Welcome to {{myCompany}}, {{name}}!",
    defaultBody:
      "Hello {{name}},\n\nWelcome to {{myCompany}}! Your onboarding checklist, IT setup notes, and HR orientation schedule are ready. Reply anytime if you need help.\n\nWarm regards,\n{{sender}}",
  },
  {
    key: "HR_BIRTHDAY_WISHES",
    name: "Employee Birthday Wishes",
    roleScope: Role.HR,
    description: "Scheduled internal celebration note to employees.",
    scope: MailScope.INTERNAL,
    mailType: "team report",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 9 * * *",
    defaultTargetAudience: "ALL_EMPLOYEES",
    defaultSubject: "Warm Birthday Wishes from {{myCompany}}!",
    defaultBody:
      "Hello {{name}},\n\nWishing you a wonderful birthday and a great year ahead from everyone at {{myCompany}}!\n\nBest wishes,\nHR Team",
  },
  {
    key: "HR_WORK_ANNIVERSARY_WISHES",
    name: "Work-Anniversary Wishes",
    roleScope: Role.HR,
    description: "Scheduled internal milestone recognition mail.",
    scope: MailScope.INTERNAL,
    mailType: "team report",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 9 * * *",
    defaultTargetAudience: "ALL_EMPLOYEES",
    defaultSubject: "Happy Work Anniversary at {{myCompany}}!",
    defaultBody:
      "Hello {{name}},\n\nThank you for your dedication and impact at {{myCompany}}. Congratulations on your work anniversary!\n\nWarm regards,\nHR Team",
  },
  {
    key: "HR_FESTIVAL_ANNOUNCEMENT",
    name: "Festival & Company-Off Announcement",
    roleScope: Role.HR,
    description: "Company-wide festival or holiday off announcement sent internally.",
    scope: MailScope.INTERNAL,
    mailType: "team report",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 10 1 * *",
    defaultTargetAudience: "ALL_EMPLOYEES",
    defaultSubject: "Upcoming Company Holiday & Festival Wishes",
    defaultBody:
      "Hello Team,\n\nPlease note our upcoming company-wide holiday schedule. Wishing everyone a joyful and safe celebration.\n\nBest regards,\nHR Team",
  },
  {
    key: "HR_PROBATION_REMINDER",
    name: "Probation Review Reminder",
    roleScope: Role.HR,
    description: "Scheduled internal reminder to managers/HR for upcoming probation check-ins.",
    scope: MailScope.INTERNAL,
    mailType: "team report",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 9 * * 1",
    defaultTargetAudience: "MANAGERS",
    defaultSubject: "Probation review reminder — Action required",
    defaultBody:
      "Hello Managers,\n\nPlease complete upcoming probation evaluations and share feedback with HR by Friday.\n\nRegards,\nHR Team",
  },
  {
    key: "STAFF_IT_INCIDENT_UPDATE",
    name: "IT Incident Status Update",
    roleScope: Role.STAFF,
    description:
      "Send scheduled or manually triggered service incident updates to affected recipients.",
    scope: MailScope.EXTERNAL,
    mailType: "support reply",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 */2 * * *",
    defaultTargetAudience: "CUSTOM_RECIPIENTS",
    defaultSubject: "Incident update — {{company}}",
    defaultBody:
      "Hello {{name}},\n\nCurrent status: {{purpose}}\nBusiness impact: Please refer to the incident details.\nNext update: The next verified status update will be shared as it becomes available.\n\nRegards,\n{{sender}}",
  },
  {
    key: "STAFF_TECHNICAL_FOLLOW_UP",
    name: "Technical Proposal Follow-up",
    roleScope: Role.STAFF,
    description:
      "Follow up on proposals, API discussions, migration plans, or implementation work.",
    scope: MailScope.EXTERNAL,
    mailType: "follow-up",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 10 * * 1-5",
    defaultTargetAudience: "CUSTOM_RECIPIENTS",
    defaultSubject: "Following up on the technical proposal — {{company}}",
    defaultBody:
      "Hello {{name}},\n\nI am following up on our proposed technical next steps for {{company}}. Please share any open questions or confirm a date for the technical review.\n\nRegards,\n{{sender}}",
  },
  {
    key: "MANAGER_SAAS_RENEWAL",
    name: "SaaS Renewal Review",
    roleScope: Role.MANAGER,
    description:
      "Review renewals, usage priorities, expansion opportunities, and contract milestones.",
    scope: MailScope.EXTERNAL,
    mailType: "quotation",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 9 * * 1",
    defaultTargetAudience: "CUSTOM_RECIPIENTS",
    defaultSubject: "SaaS renewal review — {{company}}",
    defaultBody:
      "Hello {{name}},\n\nIt is time to review the next SaaS renewal phase for {{company}}. We can cover usage, required features, technical priorities, and renewal options.\n\nPlease confirm a convenient review date.\n\nRegards,\n{{sender}}",
  },
  {
    key: "MANAGER_SYSTEM_MAINTENANCE",
    name: "System Maintenance Notice",
    roleScope: Role.MANAGER,
    description:
      "Send a verified maintenance notice with scope, impact, owner, and support details.",
    scope: MailScope.EXTERNAL,
    mailType: "formal notice",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 9 * * *",
    defaultTargetAudience: "CUSTOM_RECIPIENTS",
    defaultSubject: "Scheduled maintenance notice — {{company}}",
    defaultBody:
      "Hello {{name}},\n\nPlease note the scheduled maintenance details provided by the technical team.\n\nScope and impact: {{purpose}}\nSupport contact: {{sender}}\n\nRegards,\n{{sender}}",
  },
  {
    key: "HR_IT_ONBOARDING",
    name: "IT & HR Employee Onboarding",
    roleScope: Role.HR,
    description:
      "Welcome new employees and explain IT account, device, security, and HR orientation steps.",
    scope: MailScope.INTERNAL,
    mailType: "team report",
    defaultTriggerSource: "EVENT",
    defaultEventName: "NEW_EMPLOYEE_ADDED",
    defaultTargetAudience: "CUSTOM_RECIPIENTS",
    defaultSubject: "Welcome and IT onboarding — {{myCompany}}",
    defaultBody:
      "Hello {{name}},\n\nWelcome to {{myCompany}}! Your HR orientation, IT account setup, device requirements, security access, and onboarding checklist are ready. Reply to HR or IT support if you need assistance.\n\nWarm regards,\nHR Team",
  },
  {
    key: "HR_SECURITY_COMPLIANCE",
    name: "Security & Compliance Review",
    roleScope: Role.HR,
    description:
      "Coordinate internal and external security, privacy, audit, and compliance reviews.",
    scope: MailScope.EXTERNAL,
    mailType: "legal or compliance",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 9 * * 1",
    defaultTargetAudience: "CUSTOM_RECIPIENTS",
    defaultSubject: "Security and compliance review — {{company}}",
    defaultBody:
      "Hello {{name}},\n\nPlease nominate the technical, security, and compliance participants for the upcoming review with {{company}}. We will confirm scope, evidence requirements, owners, and the review timeline.\n\nRegards,\n{{sender}}",
  },
  {
    key: "HR_CONTRACT_REMINDER",
    name: "Contract Renewal Reminder",
    roleScope: Role.HR,
    description: "External HR/legal contract reminder following HR-level rules.",
    scope: MailScope.EXTERNAL,
    mailType: "legal or compliance",
    defaultTriggerSource: "SCHEDULE",
    defaultCron: "0 9 1 * *",
    defaultTargetAudience: "CUSTOM_RECIPIENTS",
    defaultSubject: "Contract renewal review — {{company}}",
    defaultBody:
      "Hello {{name}},\n\nOur contract renewal window for {{company}} is approaching. Please share any updated legal or billing terms ahead of renewal.\n\nRegards,\n{{sender}}",
  },
];

export function getPresetByKey(key?: string | null): AutomationPreset | undefined {
  if (!key) return undefined;
  return AUTOMATION_PRESETS.find((p) => p.key === key);
}
