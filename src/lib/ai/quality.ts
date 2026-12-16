import type { MailGenerationInput } from "@/lib/ai/types";

const SPAM_WORDS = ["free", "urgent", "100% guarantee", "act now"];

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function countText(text: string, needle: string): number {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (text.match(new RegExp(escaped, "gi")) || []).length;
}

export function checkMailQuality(
  subject: string,
  body: string,
  input: MailGenerationInput,
): string[] {
  const failures: string[] = [];
  const ranges: Record<MailGenerationInput["lengthPreset"], [number, number]> = {
    short: [50, 80],
    medium: [100, 150],
    long: [180, 250],
  };
  const [minimum, maximum] = ranges[input.lengthPreset];
  const count = wordCount(body);

  if (count < minimum || count > maximum) {
    failures.push(`Body word count is ${count}; required range is ${minimum}-${maximum} words.`);
  }
  if (subject.length > 60) {
    failures.push(`Subject is ${subject.length} characters; maximum is 60 characters.`);
  }

  const singleBraces = [...`${subject}\n${body}`.matchAll(/\{([^{}]+)\}/g)].map(
    (match) => match[1],
  );
  const doubleBraces = [...`${subject}\n${body}`.matchAll(/\{\{([^{}]+)\}\}/g)].map(
    (match) => match[1],
  );
  const unknownPlaceholders = [...singleBraces, ...doubleBraces].filter(
    (name) => name.trim() !== "name" && name.trim() !== "company",
  );
  if (unknownPlaceholders.length > 0) {
    failures.push(
      `Use only {name} and {company} placeholders; found: ${unknownPlaceholders.join(", ")}.`,
    );
  }

  if (
    /\[([A-Za-z ]+)\]|<[^>]+>|\b(TBD|TBA|Lorem ipsum|To be added)\b/i.test(`${subject}\n${body}`)
  ) {
    failures.push("Remove unfilled placeholders or invented placeholder text.");
  }

  const combined = `${subject}\n${body}`.toLowerCase();
  for (const spamWord of SPAM_WORDS) {
    if (combined.includes(spamWord)) failures.push(`Remove spam word or phrase: "${spamWord}".`);
  }

  const ctaCount = countText(body, input.callToAction);
  if (ctaCount !== 1) {
    failures.push(
      `Call to action must appear exactly once as: "${input.callToAction}" (found ${ctaCount}).`,
    );
  }

  return failures;
}
