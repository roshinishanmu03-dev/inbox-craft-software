export interface MailAutoCheckResult {
  hasWarnings: boolean;
  spamWords: string[];
  unfilledPlaceholders: string[];
  missingRecipientDetails: {
    noRecipients: boolean;
    missingNameCount: number;
    missingCompanyCount: number;
    checkedCount: number;
  };
}

const SPAM_PHRASES = [
  "act now",
  "free money",
  "100% free",
  "guaranteed",
  "click here",
  "urgent wire",
  "limited time only",
  "winner",
  "risk-free",
  "buy now",
  "no obligation",
  "wire transfer",
] as const;

export function runAutomaticMailChecks(input: {
  subject: string;
  body: string;
  recipientCount: number;
  recipients: Array<{ email: string; name?: string | null; company?: string | null }>;
}): MailAutoCheckResult {
  const combined = `${input.subject}\n${input.body}`;
  const lower = combined.toLowerCase();

  const spamWords = SPAM_PHRASES.filter((phrase) => lower.includes(phrase));

  const placeholderMatches = new Set<string>();
  const curlyRe = /\{\{[^}]+\}\}/g;
  const bracketRe = /\[(?:INSERT|NAME|COMPANY|DATE|AMOUNT|LINK|PLACEHOLDER|TODO|TBD|XXX)[^\]]*\]/gi;
  const angleRe = /<(?:NAME|COMPANY|DATE|AMOUNT|LINK|PLACEHOLDER)[^>]*>/gi;
  const tokenRe = /\b(?:TBD|TODO|XXX)\b/g;

  for (const re of [curlyRe, bracketRe, angleRe, tokenRe]) {
    const matches = combined.match(re);
    if (matches) {
      for (const m of matches) {
        placeholderMatches.add(m);
      }
    }
  }

  const unfilledPlaceholders = Array.from(placeholderMatches);
  const noRecipients = input.recipientCount === 0;
  const missingNameCount = input.recipients.filter((r) => !r.name || !r.name.trim()).length;
  const missingCompanyCount = input.recipients.filter(
    (r) => !r.company || !r.company.trim(),
  ).length;

  const hasWarnings =
    spamWords.length > 0 ||
    unfilledPlaceholders.length > 0 ||
    noRecipients ||
    missingNameCount > 0 ||
    missingCompanyCount > 0;

  return {
    hasWarnings,
    spamWords,
    unfilledPlaceholders,
    missingRecipientDetails: {
      noRecipients,
      missingNameCount,
      missingCompanyCount,
      checkedCount: input.recipients.length,
    },
  };
}
