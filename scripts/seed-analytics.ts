import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { seedAnalyticsDataset } from "../src/lib/seed-analytics-data";

const prisma = new PrismaClient();

async function main() {
  const slug = process.env.SEED_COMPANY_SLUG?.trim() || "quantumq";
  const count = Number(process.env.SEED_MAIL_COUNT || "2050");
  const targetDate = process.env.SEED_DATE?.trim() || undefined;

  const company = await prisma.company.findUnique({ where: { slug } });
  if (!company) {
    throw new Error(`Company with slug "${slug}" not found. Run npm run db:seed first.`);
  }

  console.log(`[seed:analytics] Generating ${count} mails for ${company.name}...`);
  const summary = await seedAnalyticsDataset({
    companyId: company.id,
    targetDate,
    mailCount: count,
  });

  console.log("[seed:analytics] Complete:", JSON.stringify(summary, null, 2));
}

main()
  .catch((err) => {
    console.error("[seed:analytics] Error:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
