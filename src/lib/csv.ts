import { z } from "zod";

export interface ParsedRecipient {
  email: string;
  name?: string;
  company?: string;
  isImportant?: boolean;
}

export interface CsvParseResult {
  recipients: ParsedRecipient[];
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  invalidCount: number;
  invalidSamples: Array<{ row: number; value: string; reason: string }>;
}

const emailSchema = z.string().trim().email();

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function parseRecipientsCsv(csvText: string): CsvParseResult {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return {
      recipients: [],
      totalRows: 0,
      validCount: 0,
      duplicateCount: 0,
      invalidCount: 0,
      invalidSamples: [],
    };
  }

  const firstFields = parseCsvLine(lines[0]!).map((h) => h.toLowerCase());
  const hasHeader =
    firstFields.includes("email") ||
    firstFields.includes("e-mail") ||
    firstFields.includes("name") ||
    firstFields.includes("company");

  let emailIdx = 0;
  let nameIdx = 1;
  let companyIdx = 2;
  let importantIdx = 3;
  let startRow = 0;

  if (hasHeader) {
    startRow = 1;
    const foundEmail = firstFields.findIndex((h) => h === "email" || h === "e-mail");
    const foundName = firstFields.findIndex((h) => h === "name" || h === "contact");
    const foundCompany = firstFields.findIndex((h) => h === "company" || h === "organization");
    const foundImportant = firstFields.findIndex(
      (h) => h === "important" || h === "vip" || h === "priority",
    );
    emailIdx = foundEmail >= 0 ? foundEmail : 0;
    nameIdx = foundName >= 0 ? foundName : 1;
    companyIdx = foundCompany >= 0 ? foundCompany : 2;
    importantIdx = foundImportant >= 0 ? foundImportant : 3;
  }

  const seen = new Set<string>();
  const recipients: ParsedRecipient[] = [];
  const invalidSamples: Array<{ row: number; value: string; reason: string }> = [];
  let duplicateCount = 0;
  let invalidCount = 0;
  let totalRows = 0;

  for (let i = startRow; i < lines.length; i++) {
    totalRows++;
    const cols = parseCsvLine(lines[i]!);
    const rawEmail = (cols[emailIdx] ?? "").trim().toLowerCase();
    const rawName = (cols[nameIdx] ?? "").trim();
    const rawCompany = (cols[companyIdx] ?? "").trim();
    const rawImportant = (cols[importantIdx] ?? "").trim().toLowerCase();
    const isImportant =
      rawImportant === "true" ||
      rawImportant === "yes" ||
      rawImportant === "1" ||
      rawImportant === "vip" ||
      rawImportant === "important";

    if (!rawEmail) {
      invalidCount++;
      if (invalidSamples.length < 10) {
        invalidSamples.push({ row: i + 1, value: lines[i]!, reason: "Missing email address" });
      }
      continue;
    }

    const emailCheck = emailSchema.safeParse(rawEmail);
    if (!emailCheck.success) {
      invalidCount++;
      if (invalidSamples.length < 10) {
        invalidSamples.push({ row: i + 1, value: rawEmail, reason: "Invalid email format" });
      }
      continue;
    }

    if (seen.has(rawEmail)) {
      duplicateCount++;
      continue;
    }

    seen.add(rawEmail);
    recipients.push({
      email: rawEmail,
      name: rawName || undefined,
      company: rawCompany || undefined,
      ...(isImportant ? { isImportant: true } : {}),
    });
  }

  return {
    recipients,
    totalRows,
    validCount: recipients.length,
    duplicateCount,
    invalidCount,
    invalidSamples,
  };
}
