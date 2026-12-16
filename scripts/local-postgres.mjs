import EmbeddedPostgres from "embedded-postgres";
import fs from "node:fs";
import path from "node:path";

const dataDir = path.resolve(process.cwd(), ".local-pg", "data");
const port = Number(process.env.POSTGRES_PORT || 5432);
const dbName = process.env.POSTGRES_DB || "inbox_craft";
const user = process.env.POSTGRES_USER || "postgres";
const password = process.env.POSTGRES_PASSWORD || "postgres";

const isFresh = !fs.existsSync(path.join(dataDir, "PG_VERSION"));

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user,
  password,
  port,
  persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
});

async function main() {
  if (isFresh) {
    console.log(`[local-pg] Initializing fresh PostgreSQL cluster at ${dataDir}...`);
    await pg.initialise();
  }

  console.log(`[local-pg] Starting PostgreSQL on 127.0.0.1:${port}...`);
  await pg.start();

  // Ensure target database exists
  try {
    await pg.createDatabase(dbName);
    console.log(`[local-pg] Created database "${dbName}".`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("already exists")) {
      console.log(`[local-pg] Database "${dbName}" already exists.`);
    } else {
      throw err;
    }
  }

  console.log(
    `[local-pg] PostgreSQL ready: postgresql://${user}:${password}@localhost:${port}/${dbName}?schema=public`,
  );

  const shutdown = async () => {
    console.log("\n[local-pg] Stopping PostgreSQL...");
    await pg.stop();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[local-pg] Failed:", err);
  process.exit(1);
});
