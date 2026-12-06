import { createHash, randomUUID } from "node:crypto";
import type { NormalisedEvent } from "../src/core/events";
import { pool } from "../src/db/client";
import { encodeEvent } from "../src/db/event-codec";
import { armFault } from "../src/db/faults";
import { processEvent } from "../src/db/pipeline";
import { latestReconRun, loadReconScope, runRecon } from "../src/db/recon";
import { authorise, clear, createFundedBusiness } from "../src/db/sim";
import { lithicRequest } from "../src/providers/lithic/client";

const RETURNED_ACCOUNT = "sandbox_account_59m80tlx9xea9oyr5213";
const RETURNED_CREDIT = "sandbox_transaction_pc0irlvxuyoufa7vav7a";

const target = new URL(process.env.DATABASE_URL ?? "");
if (target.hostname !== "localhost" && target.hostname !== "127.0.0.1") {
  throw new Error("p7-live-recon runs only against a local database");
}
console.log("database", `${target.hostname}:${target.port}${target.pathname}`);

const business = await pool().query<{ id: string }>(
  "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id::text AS id",
  [`P7 Live Recon ${randomUUID().slice(0, 8)}`],
);
const businessId = business.rows[0]?.id ?? "";
console.log("business", businessId);

await pool().query(
  `INSERT INTO external_accounts
     (business_id, kind, name, routing_number, account_number_last_four, provider_ref, status)
   VALUES ($1, 'funding_account', 'Increase sandbox account', '101050001', '0000', $2, 'active')`,
  [businessId, RETURNED_ACCOUNT],
);

const credit: NormalisedEvent = {
  type: "credit_received",
  businessId,
  occurredAt: new Date(),
  amount: 500_00n,
  providerRecordId: RETURNED_CREDIT,
};
const applied = await processEvent(
  {
    provider: "increase",
    eventId: `p7_${randomUUID()}`,
    payloadSha256: createHash("sha256")
      .update(JSON.stringify(encodeEvent(credit)))
      .digest("hex"),
    event: credit,
  },
  new Date(),
);
console.log("ledger: inbound credit $500 for", RETURNED_CREDIT, applied.status);

const cards = await lithicRequest("GET", "/v1/cards?page_size=100");
if (!cards.ok) throw new Error(`lithic cards ${cards.reason}`);
const cardRows =
  typeof cards.body === "object" &&
  cards.body !== null &&
  "data" in cards.body &&
  Array.isArray(cards.body.data)
    ? cards.body.data
    : [];
for (const card of cardRows) {
  if (
    typeof card === "object" &&
    card !== null &&
    "token" in card &&
    typeof card.token === "string" &&
    "last_four" in card &&
    typeof card.last_four === "string"
  ) {
    await pool().query(
      `INSERT INTO cards (business_id, provider, provider_token, last_four, status)
       VALUES ($1, 'lithic', $2, $3, 'active')
       ON CONFLICT (provider, provider_token) DO NOTHING`,
      [businessId, card.token, card.last_four],
    );
  }
}

const funded = await createFundedBusiness({
  name: `P7 Fake Drop ${randomUUID().slice(0, 8)}`,
  amount: 500_00n,
});
if (!funded.ok) throw new Error(funded.reason);
const auth = await authorise({ businessId: funded.businessId, amount: 80_00n });
if (!auth.ok || auth.authorizationToken === undefined) {
  throw new Error("authorise failed");
}
const armed = await armFault({
  businessId: funded.businessId,
  kind: "drop_next_webhook",
  actorUserId: null,
});
if (!armed.ok) throw new Error(armed.reason);
const dropped = await clear({
  businessId: funded.businessId,
  authorizationToken: auth.authorizationToken,
  amount: 65_00n,
});
console.log(
  "fake business",
  funded.businessId,
  "clear under drop:",
  dropped.ok ? dropped.outcome : dropped.reason,
);

const scope = await loadReconScope();
console.log(
  "scope: increase accounts",
  scope.increase.length,
  "lithic cards",
  scope.lithic.length,
);

const result = await runRecon();
console.log("run", result.runId, "status", result.status);
for (const [provider, summary] of Object.entries(result.counts.providers)) {
  console.log(
    `provider ${provider}: ${summary.status} scope=${summary.scope} fetched=${summary.fetched} records=${summary.records}${summary.reason === undefined ? "" : ` reason=${summary.reason}`}`,
  );
}
console.log(
  "our records",
  result.counts.ourRecords,
  "breaks found",
  result.counts.breaksFound,
  "new",
  result.counts.breaksNew,
);
for (const item of result.breaks) {
  console.log(
    `break ${item.kind} ${item.providerRef} business=${item.businessId ?? "-"} provider=${JSON.stringify(item.detail.provider ?? null)} ours=${JSON.stringify(item.detail.ours ?? null)}${item.detail.droppedEventId === undefined ? "" : ` replay=${item.detail.droppedEventId}`}`,
  );
}

const rerun = await runRecon();
console.log(
  "rerun",
  rerun.runId,
  "status",
  rerun.status,
  "breaks found",
  rerun.counts.breaksFound,
  "new",
  rerun.counts.breaksNew,
);
console.log("latest run", JSON.stringify(await latestReconRun()));
await pool().end();
