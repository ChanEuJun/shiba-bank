import { parseUsd } from "../src/core/money";
import { pool, tx } from "../src/db/client";
import { createFundedBusiness } from "../src/db/sim";

const ownerHandle = "owner@shiba.test";
const businessName = "Mochi Bakery";
const openingDeposit = parseUsd("500.00");
if (!openingDeposit.ok) throw new Error("bad opening deposit");

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");
console.log(
  `database host: ${new URL(databaseUrl).hostname.split(".")[0]?.slice(0, 8)}…`,
);

const owner = await pool().query<{ business_id: string; name: string }>(
  "SELECT u.business_id::text AS business_id, b.name FROM users u JOIN businesses b ON b.id = u.business_id WHERE u.handle = $1 AND u.role = 'owner'",
  [ownerHandle],
);
const previous = owner.rows[0];
if (!previous) throw new Error(`${ownerHandle} not found`);

const created = await createFundedBusiness({
  name: businessName,
  amount: openingDeposit.cents,
});
if (!created.ok)
  throw new Error(`could not create business: ${created.reason}`);

const retiredName = `${businessName} (old run ${new Date().toISOString().slice(0, 10)} #${previous.business_id})`;
await tx(async (c) => {
  await c.query("UPDATE businesses SET name = $2 WHERE id = $1", [
    previous.business_id,
    retiredName,
  ]);
  await c.query("UPDATE users SET business_id = $2 WHERE handle = $1", [
    ownerHandle,
    created.businessId,
  ]);
});

console.log(
  JSON.stringify(
    {
      retired: { id: previous.business_id, name: retiredName },
      current: { id: created.businessId, name: businessName },
      funding: created.outcome,
      balances: created.balances,
      undo: `UPDATE users SET business_id = ${previous.business_id} WHERE handle = '${ownerHandle}'`,
    },
    null,
    2,
  ),
);
await pool().end();
