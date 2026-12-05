import { classify } from "../src/core/recon.ts";
import { armFault } from "../src/db/faults.ts";
import {
  listOpenBreaks,
  loadOurAppliedRecords,
  loadProviderRecordsFromDb,
  runRecon,
} from "../src/db/recon.ts";
import {
  authorise,
  clear,
  createFundedBusiness,
  replayDropped,
} from "../src/db/sim.ts";

const funded = await createFundedBusiness({
  name: "P5 Fault Bakery",
  amount: 500_00n,
});
if (!funded.ok) throw new Error(funded.reason);
const businessId = funded.businessId;
console.log("business", businessId);

const auth = await authorise({ businessId, amount: 80_00n });
if (!auth.ok || auth.authorizationToken === undefined) {
  throw new Error(auth.ok ? "missing token" : auth.reason);
}

const dropArm = await armFault({
  businessId,
  kind: "drop_next_webhook",
  actorUserId: null,
});
if (!dropArm.ok) throw new Error(dropArm.reason);

const dropClear = await clear({
  businessId,
  authorizationToken: auth.authorizationToken,
  amount: 65_00n,
});
if (!dropClear.ok) throw new Error(dropClear.reason);
console.log("dropped clear", dropClear.outcome, dropClear.eventId);
if (dropClear.outcome !== "dropped_by_fault") {
  throw new Error(`expected dropped_by_fault got ${dropClear.outcome}`);
}

const recon1 = await runRecon("all");
const missing = recon1.breaks.find(
  (item) =>
    item.kind === "missing_internally" &&
    item.providerRef === dropClear.eventId,
);
if (missing === undefined) throw new Error("expected missing_internally");
console.log("missing_internally ok");

const replay = await replayDropped({
  businessId,
  eventId: dropClear.eventId,
  actorUserId: null,
});
if (!replay.ok) throw new Error(replay.reason);
console.log("replay", replay.outcome);
const stillOpen = (await listOpenBreaks()).filter(
  (row) => row.providerRef === dropClear.eventId,
);
if (stillOpen.length !== 0) throw new Error("expected break resolved");
console.log("replay cleared missing break");

const auth2 = await authorise({ businessId, amount: 80_00n });
if (!auth2.ok || auth2.authorizationToken === undefined) {
  throw new Error(auth2.ok ? "missing token" : auth2.reason);
}
const skewArm = await armFault({
  businessId,
  kind: "skew_next_amount",
  params: { skewCents: "100" },
  actorUserId: null,
});
if (!skewArm.ok) throw new Error(skewArm.reason);
const skewClear = await clear({
  businessId,
  authorizationToken: auth2.authorizationToken,
  amount: 65_00n,
});
if (!skewClear.ok) throw new Error(skewClear.reason);
console.log("skew clear", skewClear.outcome, skewClear.eventId);

const breaks = classify(
  await loadProviderRecordsFromDb(),
  await loadOurAppliedRecords(),
);
const mismatch = breaks.find(
  (item) =>
    item.kind === "amount_mismatch" && item.providerRef === skewClear.eventId,
);
if (mismatch === undefined) throw new Error("expected amount_mismatch");
console.log("amount_mismatch ok", mismatch.detail);
await runRecon("all");
console.log("PROOF_OK");
