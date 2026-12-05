import { config } from "dotenv";
import { Pool } from "pg";
import { hashPassword } from "../src/auth/password";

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

const ownerHandle = "owner@shiba.test";
const demoUsers = [
  { role: "owner", handle: ownerHandle, displayName: "Mochi Bakery owner" },
  { role: "ops", handle: "ops-alice", displayName: "Alice (ops)" },
  { role: "ops", handle: "ops-bob", displayName: "Bob (ops)" },
] as const;

const pool = new Pool({ connectionString: url, max: 1 });
const c = await pool.connect();
try {
  await c.query("BEGIN");
  const existing = await c.query<{ business_id: string }>(
    "SELECT business_id FROM users WHERE handle = $1",
    [ownerHandle],
  );
  let businessId: string;
  if (existing.rows.length > 0) {
    businessId = existing.rows[0]?.business_id ?? "";
  } else {
    const created = await c.query<{ id: string }>(
      "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id",
      [businessName],
    );
    businessId = created.rows[0]?.id ?? "";
  }
  await c.query(
    "UPDATE businesses SET is_test = true, name = $2 WHERE id = $1",
    [businessId, businessName],
  );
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
  for (const user of demoUsers)
    await c.query(upsert, [
      user.role === "owner" ? businessId : null,
      user.role,
      user.handle,
      user.displayName,
      await hashPassword(user.handle),
    ]);
  await c.query("COMMIT");
  console.log("demo data seeded");
} catch (error) {
  await c.query("ROLLBACK");
  throw error;
} finally {
  c.release();
  await pool.end();
}
