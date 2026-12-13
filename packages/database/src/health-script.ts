import { createDatabaseClient } from "./client.js";
import { checkDatabaseHealth } from "./health.js";
const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL is required."); process.exit(2); }
const db = createDatabaseClient(url);
try {
  const r = await checkDatabaseHealth(db as never);
  for (const c of r.checks) console.log(`${c.ok ? "OK " : "FAIL"} ${c.name} — ${c.detail}`);
  console.log(r.ok ? "DATABASE HEALTH: OK" : "DATABASE HEALTH: FAIL");
  process.exitCode = r.ok ? 0 : 1;
} finally { await db.$disconnect(); }
