/** DB health checks: schema drift, migration status, index presence.
 * Runs against a live PostgreSQL via $queryRaw. Used by scripts/lib check + CI. */
export interface DbHealthResult { ok: boolean; checks: Array<{ name: string; ok: boolean; detail: string }> }

const REQUIRED_INDEXES: Array<[string, string[]]> = [
  ["tasks", ["projectId", "status"]],
  ["tasks", ["assignedToEmployeeId", "status"]],
  ["tasks", ["status", "priority", "createdAt"]],
  ["auth_sessions", ["userId", "expiresAt"]],
  ["approvals", ["status", "requestedAt"]],
  ["outbox_events", ["status", "availableAt"]],
  ["audit_events", ["entityType", "entityId", "createdAt"]],
  ["customer_enquiries", ["status", "createdAt"]],
];

type RawDb = { $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown> };

export async function checkDatabaseHealth(db: RawDb): Promise<DbHealthResult> {
  const checks: DbHealthResult["checks"] = [];
  const push = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });
  try { await db.$queryRaw`SELECT 1`; push("connection", true, "SELECT 1 ok"); }
  catch (e) { push("connection", false, e instanceof Error ? e.message : "connection failed"); return { ok: false, checks }; }
  // Migration status: applied migrations table exists and has rows.
  try {
    const rows = await db.$queryRaw`SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE finished_at IS NOT NULL` as Array<{ n: number }>;
    const n = Number(rows[0]?.n ?? 0);
    push("migrations_applied", n > 0, `${n} migration(s) applied`);
  } catch (e) { push("migrations_applied", false, e instanceof Error ? e.message : "migration table missing"); }
  // Schema drift: core tables exist.
  try {
    const rows = await db.$queryRaw`SELECT table_name FROM information_schema.tables WHERE table_schema='public'` as Array<{ table_name: string }>;
    const tables = new Set(rows.map((r) => r.table_name));
    for (const t of ["users", "tasks", "approvals", "outbox_events", "audit_events", "employee_profiles", "departments"]) {
      push(`table:${t}`, tables.has(t), tables.has(t) ? "exists" : "MISSING");
    }
  } catch (e) { push("tables", false, e instanceof Error ? e.message : "table check failed"); }
  // Index check.
  try {
    const rows = await db.$queryRaw`SELECT tablename, indexname FROM pg_indexes WHERE schemaname='public'` as Array<{ tablename: string; indexname: string }>;
    const present = new Set(rows.map((r) => `${r.tablename}.${r.indexname}`));
    for (const [table, cols] of REQUIRED_INDEXES) {
      const expected = `${table}_${cols.join("_")}_idx`;
      const found = [...present].some((k) => k.startsWith(`${table}.`) && k.includes(cols[0]!));
      push(`index:${expected}`, found, found ? "present" : `check ${table} indexes`);
    }
  } catch (e) { push("indexes", false, e instanceof Error ? e.message : "index check failed"); }
  return { ok: checks.every((c) => c.ok), checks };
}
