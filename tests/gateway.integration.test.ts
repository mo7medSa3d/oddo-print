import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// DB-backed acceptance for the migrated Gateway schema. The CI Gateway job
// runs this after `npm run build` and `npm run db:migrate` with DATABASE_URL
// pointing at the ephemeral PostgreSQL instance.
describe("gateway schema (PostgreSQL integration)", () => {
  const connectionString = process.env.DATABASE_URL;
  let pool: Pool;

  beforeAll(() => {
    expect(connectionString, "DATABASE_URL must be set for integration tests").toBeTruthy();
    pool = new Pool({ connectionString });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("answers a live query", async () => {
    const result = await pool.query("SELECT 1 AS ok");
    expect(result.rows[0]?.ok).toBe(1);
  });

  it("keeps the Odoo API-key rotation contract", async () => {
    const columns = await pool.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'api_keys'
          AND column_name = 'read_only_until'`,
    );
    expect(columns.rows).toHaveLength(1);

    const constraints = await pool.query(
      `SELECT conname FROM pg_constraint
        WHERE conrelid = 'public.api_keys'::regclass
          AND conname = 'api_keys_read_only_until_check'`,
    );
    expect(constraints.rows).toHaveLength(1);
  });

  it("keeps subscription entitlement-blocking columns", async () => {
    const columns = await pool.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'tenant_subscriptions'
          AND column_name IN ('entitlement_blocked', 'entitlement_blocked_reason')
        ORDER BY column_name`,
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      "entitlement_blocked",
      "entitlement_blocked_reason",
    ]);
  });

  it("keeps the single-owner index and readable core tables", async () => {
    const indexes = await pool.query(
      `SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'tenant_users'
          AND indexname = 'tenant_users_single_owner_idx'`,
    );
    expect(indexes.rows).toHaveLength(1);

    for (const table of ["tenants", "tenant_users", "api_keys"]) {
      const result = await pool.query(`SELECT count(*)::int AS n FROM ${table}`);
      expect(result.rows[0].n).toBeGreaterThanOrEqual(0);
    }
  });
});
