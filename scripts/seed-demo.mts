import { config } from "dotenv";
import { Pool } from "pg";
import { hashPassword } from "../src/auth/password";
import { requiredInProduction } from "../src/env";

config({ path: ".env", quiet: true });

const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL_UNPOOLED is not set");

const businessName = "Mochi Bakery";
const sharedKinds = [
  "card_settlement_clearing",
  "ach_clearing",
  "suspense",
  "ops_adjustments",
];

const ownerHash = await hashPassword(
  requiredInProduction("DEMO_OWNER_PASSWORD"),
);
const opsHash = await hashPassword(requiredInProduction("DEMO_OPS_PASSWORD"));

const pool = new Pool({ connectionString: url, max: 1 });
const c = await pool.connect();
try {
  await c.query("BEGIN");
  const existing = await c.query<{ business_id: string }>(
    "SELECT business_id FROM users WHERE handle = $1",
    ["owner@shiba.test"],
  );
  let businessId: string;
  if (existing.rows.length > 0) {
    businessId = existing.rows[0]?.business_id ?? "";
  } else {
    const created = await c.query<{ id: string }>(
      "INSERT INTO businesses (name) VALUES ($1) RETURNING id",
      [businessName],
    );
    businessId = created.rows[0]?.id ?? "";
  }
  await c.query(
    "INSERT INTO ledger_accounts (kind, business_id) VALUES ('customer_deposits', $1) ON CONFLICT DO NOTHING",
    [businessId],
  );
  for (const kind of sharedKinds)
    await c.query(
      "INSERT INTO ledger_accounts (kind, business_id) VALUES ($1, NULL) ON CONFLICT DO NOTHING",
      [kind],
    );
  const upsert = `INSERT INTO users (business_id, role, handle, display_name, password_hash)
    VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (handle) DO UPDATE SET password_hash = EXCLUDED.password_hash, display_name = EXCLUDED.display_name`;
  await c.query(upsert, [
    businessId,
    "owner",
    "owner@shiba.test",
    "Mochi Bakery owner",
    ownerHash,
  ]);
  await c.query(upsert, [null, "ops", "ops-alice", "Alice (ops)", opsHash]);
  await c.query(upsert, [null, "ops", "ops-bob", "Bob (ops)", opsHash]);
  await c.query("COMMIT");
  console.log("demo data seeded");
} catch (error) {
  await c.query("ROLLBACK");
  throw error;
} finally {
  c.release();
  await pool.end();
}
