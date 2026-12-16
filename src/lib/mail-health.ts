import dns from "node:dns/promises";
import { MailScope } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { forTenant } from "@/lib/tenant";

export type DnsCheckStatus = "PASS" | "WARN" | "FAIL";

export interface DnsCheckResult {
  domain: string;
  checkedAt: string;
  mxRecords: string[];
  spf: {
    status: DnsCheckStatus;
    record: string | null;
    details: string;
    fixSuggestion: string;
  };
  dkim: {
    status: DnsCheckStatus;
    selector: string;
    host: string;
    record: string | null;
    details: string;
    fixSuggestion: string;
  };
  dmarc: {
    status: DnsCheckStatus;
    host: string;
    record: string | null;
    policy: string | null;
    details: string;
    fixSuggestion: string;
  };
}

function withTimeout<T>(promise: Promise<T>, ms = 1200): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("DNS lookup timed out")), ms)),
  ]);
}

async function safeResolveTxt(host: string): Promise<string[]> {
  try {
    const records = await withTimeout(dns.resolveTxt(host));
    return records.map((chunks) => chunks.join(""));
  } catch {
    return [];
  }
}

async function safeResolveCname(host: string): Promise<string[]> {
  try {
    return await withTimeout(dns.resolveCname(host));
  } catch {
    return [];
  }
}

async function safeResolveMx(host: string): Promise<string[]> {
  try {
    const rows = await withTimeout(dns.resolveMx(host));
    return rows.sort((a, b) => a.priority - b.priority).map((r) => `${r.exchange} (${r.priority})`);
  } catch {
    return [];
  }
}

export async function checkCompanyDnsHealth(
  rawDomain?: string | null,
  rawSelector = "resend",
): Promise<DnsCheckResult> {
  const domain = (rawDomain || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  const selector = (rawSelector || "resend").trim().toLowerCase();
  const checkedAt = new Date().toISOString();

  if (!domain || !domain.includes(".")) {
    return {
      domain: domain || "(not configured)",
      checkedAt,
      mxRecords: [],
      spf: {
        status: "FAIL",
        record: null,
        details: "No valid sending domain is configured for this company.",
        fixSuggestion:
          "Set your company sending domain (e.g. yourcompany.com) and add a TXT record: v=spf1 include:_spf.resend.com ~all",
      },
      dkim: {
        status: "FAIL",
        selector,
        host: `${selector}._domainkey.(not configured)`,
        record: null,
        details: "Cannot look up DKIM without a valid domain.",
        fixSuggestion: `Add a TXT or CNAME record at ${selector}._domainkey.yourdomain.com from your mail provider.`,
      },
      dmarc: {
        status: "FAIL",
        host: `_dmarc.(not configured)`,
        record: null,
        policy: null,
        details: "Cannot look up DMARC without a valid domain.",
        fixSuggestion:
          "Add a TXT record at _dmarc.yourdomain.com: v=DMARC1; p=quarantine; rua=mailto:dmarc@yourdomain.com",
      },
    };
  }

  const dkimHost = `${selector}._domainkey.${domain}`;
  const dmarcHost = `_dmarc.${domain}`;

  const [rootTxt, dkimTxt, dkimCname, dmarcTxt, mxRecords] = await Promise.all([
    safeResolveTxt(domain),
    safeResolveTxt(dkimHost),
    safeResolveCname(dkimHost),
    safeResolveTxt(dmarcHost),
    safeResolveMx(domain),
  ]);

  // 1. SPF
  const spfRecord = rootTxt.find((t) => /^v=spf1\b/i.test(t.trim())) ?? null;
  const spfStatus: DnsCheckStatus = !spfRecord
    ? "FAIL"
    : /\+all\b|\?all\b/i.test(spfRecord)
      ? "WARN"
      : "PASS";
  const spfDetails = !spfRecord
    ? `No SPF TXT record found at ${domain}.`
    : spfStatus === "WARN"
      ? "SPF record exists, but uses a permissive qualifier (+all or ?all)."
      : "Valid SPF record found.";
  const spfFix = !spfRecord
    ? `Publish a TXT record on ${domain}: v=spf1 include:_spf.resend.com ~all`
    : spfStatus === "WARN"
      ? `Replace +all or ?all with ~all or -all on ${domain}: v=spf1 include:_spf.resend.com ~all`
      : "No action needed.";

  // 2. DKIM (check configured selector TXT/CNAME, plus common fallback selectors in parallel)
  let resolvedSelector = selector;
  let resolvedDkimHost = dkimHost;
  let dkimRecord =
    dkimTxt.find((t) => /v=DKIM1|p=/i.test(t)) ??
    dkimTxt[0] ??
    (dkimCname[0] ? `CNAME -> ${dkimCname[0]}` : null);

  if (!dkimRecord && selector === "resend" && rootTxt.length > 0) {
    const fallbackResults = await Promise.all(
      ["google", "selector1", "default"].map(async (fallbackSel) => {
        const h = `${fallbackSel}._domainkey.${domain}`;
        const [fTxt, fCname] = await Promise.all([safeResolveTxt(h), safeResolveCname(h)]);
        const found =
          fTxt.find((t) => /v=DKIM1|p=/i.test(t)) ??
          fTxt[0] ??
          (fCname[0] ? `CNAME -> ${fCname[0]}` : null);
        return found ? { fallbackSel, h, found } : null;
      }),
    );
    const hit = fallbackResults.find(Boolean);
    if (hit) {
      resolvedSelector = hit.fallbackSel;
      resolvedDkimHost = hit.h;
      dkimRecord = hit.found;
    }
  }

  const dkimStatus: DnsCheckStatus = dkimRecord ? "PASS" : "FAIL";
  const dkimDetails = dkimRecord
    ? `DKIM record detected at ${resolvedDkimHost} (selector "${resolvedSelector}").`
    : `No DKIM TXT or CNAME record found at ${dkimHost}.`;
  const dkimFix = dkimRecord
    ? "No action needed."
    : `Publish the DKIM TXT or CNAME record for ${dkimHost} (from your Resend/email provider domain settings).`;

  // 3. DMARC
  const dmarcRecord = dmarcTxt.find((t) => /^v=DMARC1\b/i.test(t.trim())) ?? null;
  const policyMatch = dmarcRecord?.match(/\bp=([a-zA-Z]+)/i);
  const policy = policyMatch?.[1]?.toLowerCase() ?? null;
  const dmarcStatus: DnsCheckStatus = !dmarcRecord ? "FAIL" : policy === "none" ? "WARN" : "PASS";
  const dmarcDetails = !dmarcRecord
    ? `No DMARC TXT record found at ${dmarcHost}.`
    : dmarcStatus === "WARN"
      ? `DMARC record found at ${dmarcHost}, but policy is p=none (monitoring only).`
      : `Valid DMARC record with policy p=${policy || "enforced"} found at ${dmarcHost}.`;
  const dmarcFix = !dmarcRecord
    ? `Add a TXT record at ${dmarcHost}: v=DMARC1; p=quarantine; rua=mailto:dmarc@${domain}`
    : dmarcStatus === "WARN"
      ? `Upgrade ${dmarcHost} policy from p=none to p=quarantine or p=reject once SPF/DKIM pass.`
      : "No action needed.";

  return {
    domain,
    checkedAt,
    mxRecords,
    spf: { status: spfStatus, record: spfRecord, details: spfDetails, fixSuggestion: spfFix },
    dkim: {
      status: dkimStatus,
      selector: resolvedSelector,
      host: resolvedDkimHost,
      record: dkimRecord,
      details: dkimDetails,
      fixSuggestion: dkimFix,
    },
    dmarc: {
      status: dmarcStatus,
      host: dmarcHost,
      record: dmarcRecord,
      policy,
      details: dmarcDetails,
      fixSuggestion: dmarcFix,
    },
  };
}

export async function getCompanyMailHealth(companyId: string, overrideDomain?: string | null) {
  const tenantDb = forTenant(companyId);

  const [company, settings, rateRows, suppressions] = await Promise.all([
    prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true, name: true, domain: true },
    }),
    tenantDb.companySettings.findFirst({
      select: { dkimSelector: true },
    }),
    prisma.$queryRaw<
      Array<{
        dispatched: bigint;
        bounced: bigint;
        complained: bigint;
      }>
    >`
      SELECT
        COUNT(*) FILTER (
          WHERE r."deliveryStatus" IN ('SENT','DELIVERED','OPENED','CLICKED','BOUNCED','COMPLAINED','TEST_SENT')
        ) AS dispatched,
        COUNT(*) FILTER (WHERE r."deliveryStatus" = 'BOUNCED') AS bounced,
        COUNT(*) FILTER (WHERE r."deliveryStatus" = 'COMPLAINED') AS complained
      FROM "Recipient" r
      INNER JOIN "Mail" m ON m."id" = r."mailId"
      WHERE r."companyId" = ${companyId}
        AND m."companyId" = ${companyId}
        AND m."scope" = ${MailScope.EXTERNAL}::"MailScope"
    `,
    tenantDb.suppressionEntry.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true,
        email: true,
        reason: true,
        createdAt: true,
      },
    }),
  ]);

  const effectiveDomain = overrideDomain ?? company?.domain ?? null;
  const selector = settings?.dkimSelector || "resend";
  const dnsResult = await checkCompanyDnsHealth(effectiveDomain, selector);

  const r = rateRows[0];
  const dispatched = Number(r?.dispatched ?? 0);
  const bounced = Number(r?.bounced ?? 0);
  const complained = Number(r?.complained ?? 0);
  const bounceRatePct = dispatched > 0 ? Number(((bounced / dispatched) * 100).toFixed(2)) : 0;
  const complaintRatePct =
    dispatched > 0 ? Number(((complained / dispatched) * 100).toFixed(2)) : 0;
  const bounceWarning = bounceRatePct > 3;
  const complaintWarning = complaintRatePct > 3;

  return {
    companyName: company?.name || "Company",
    domain: company?.domain || "",
    dkimSelector: selector,
    dns: dnsResult,
    rates: {
      dispatched,
      bounced,
      complained,
      bounceRatePct,
      complaintRatePct,
      bounceWarning,
      complaintWarning,
      warningAbove3Pct: bounceWarning || complaintWarning,
    },
    suppressions: suppressions.map((s) => ({
      ...s,
      createdAt: s.createdAt.toISOString(),
    })),
  };
}
