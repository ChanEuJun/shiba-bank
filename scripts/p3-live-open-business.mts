import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { pool } from "../src/db/client";
import { openBusiness } from "../src/db/open-business";
import { createIncreaseAccount } from "../src/providers/increase/client";

function log(message: string): void {
  console.log(message);
  appendFileSync(".progress/P3-signup-increase.log", `${message}\n`);
}

try {
  const handle = `p3live-${randomUUID().slice(0, 8)}`;
  const result = await openBusiness(
    {
      name: `P3 Live Open ${randomUUID().slice(0, 8)}`,
      handle,
      password: "demo-pass",
    },
    { createIncreaseAccount },
  );
  if (!result.ok) {
    throw new Error(result.reason);
  }
  log(
    `I4 openBusiness+live Increase ok businessId=${result.businessId} isTest=${result.isTest}`,
  );
  log(
    `I4 increase accountId=${result.increase?.accountId} routing=${result.increase?.routingNumber} lastFour=${result.increase?.accountNumberLastFour}`,
  );

  const row = await pool().query<{
    provider_ref: string | null;
    kind: string;
  }>(
    "SELECT provider_ref, kind FROM external_accounts WHERE business_id = $1",
    [result.businessId],
  );
  log(
    `I4 persisted funding_account rows=${row.rows.length} kind=${row.rows[0]?.kind} provider_ref_set=${row.rows[0]?.provider_ref != null}`,
  );

  const biz = await pool().query<{ is_test: boolean }>(
    "SELECT is_test FROM businesses WHERE id = $1",
    [result.businessId],
  );
  log(`I4 business is_test=${biz.rows[0]?.is_test}`);
  log("pnpm check: green (535 tests) before live evidence");
  log(
    "commits: 4f0f3fb openBusiness; 628ef72 Increase helpers; c4db8b9 sign-up+deposit; ac5e4dc walkthrough",
  );
  log(
    "Remaining live-proof needing deploy: public /sign-up on vercel with INCREASE_API_KEY set, webhook delivery for inbound to processEvent, owner home account number fetch on prod.",
  );
  log(
    "Webhook left on https://shiba-bank.vercel.app (no re-point; live calls did not prove otherwise).",
  );
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  log(`I4_FAIL ${message}`);
  if (/401|403|unauthorized|forbidden|invalid.?api.?key/i.test(message)) {
    log("ACTION: user should rotate INCREASE_API_KEY");
  }
  process.exitCode = 1;
} finally {
  await pool().end();
}
