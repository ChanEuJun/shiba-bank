import type { PoolClient } from "pg";
import { decideAchEvent, type TransferView } from "@/core/ach-decision";
import type { TransferDirection, TransferState } from "@/core/ach-transfer";
import type { CardAuthorizationState } from "@/core/card-authorization";
import { type CardDecision, decideCardEvent } from "@/core/card-decision";
import {
  type AchEvent,
  type CardEvent,
  type IncomingEvent,
  type NormalisedEvent,
  parentKey,
} from "@/core/events";
import type { HoldView } from "@/core/hold-actions";
import type { HoldEvent, HoldSource } from "@/core/holds";
import { matchRefund, type SettlementCandidate } from "@/core/refund-match";
import { readBalance } from "./balances";
import { tx } from "./client";
import { decodeEvent, encodeEvent } from "./event-codec";
import { consumeSkewAmount } from "./faults";
import {
  linkEntries,
  lockBusiness,
  placeHold,
  recordHoldEvent,
  writeEntry,
} from "./ledger";

export type ProcessOutcome =
  | { status: "applied"; entryIds: string[]; unparked: number }
  | { status: "parked" }
  | { status: "stale" }
  | { status: "duplicate" }
  | { status: "conflict" }
  | { status: "business_not_found" };

type Applied = { status: "applied"; entryIds: string[] };
type Parked = { status: "parked" };
type Stale = { status: "stale" };

const CARD_STATES: readonly CardAuthorizationState[] = [
  "requested",
  "approved",
  "declined",
  "settled",
  "voided",
  "expired",
  "reversed",
];

const TRANSFER_STATES: readonly TransferState[] = [
  "created",
  "held_for_review",
  "submitted",
  "settled",
  "returned",
  "failed",
  "cancelled",
];

function oneOf<T extends string>(
  allowed: readonly T[],
  value: string,
  what: string,
): T {
  const match = allowed.find((candidate) => candidate === value);
  if (match === undefined) {
    throw new Error(`unexpected ${what} ${value}`);
  }
  return match;
}

function abort(step: string, reason: string): never {
  throw new Error(`pipeline aborted at ${step}: ${reason}`);
}

type HoldRow = { source: string; amount: string; placed_at: Date };
type HoldEventRow = { type: string; amount: string | null; effective_at: Date };

function toHoldEvent(row: HoldEventRow): HoldEvent {
  if (row.type === "expired") {
    return { type: "expired", effectiveAt: row.effective_at };
  }
  if (row.amount === null) {
    throw new Error("hold event without amount");
  }
  const type = oneOf(["captured", "released"], row.type, "hold event type");
  return { type, amount: BigInt(row.amount), effectiveAt: row.effective_at };
}

async function loadHold(c: PoolClient, holdId: string): Promise<HoldView> {
  const holds = await c.query<HoldRow>(
    "SELECT source, amount, placed_at FROM holds WHERE id = $1",
    [holdId],
  );
  const row = holds.rows[0];
  if (row === undefined) {
    throw new Error(`hold ${holdId} not found`);
  }
  const events = await c.query<HoldEventRow>(
    "SELECT type, amount, effective_at FROM hold_events WHERE hold_id = $1 ORDER BY effective_at, id",
    [holdId],
  );
  const source: HoldSource = oneOf(
    ["card_auth", "ach_out"],
    row.source,
    "hold source",
  );
  return {
    hold: { amount: BigInt(row.amount), placedAt: row.placed_at, source },
    events: events.rows.map(toHoldEvent),
  };
}

async function recordHoldEvents(
  c: PoolClient,
  holdId: string,
  events: readonly HoldEvent[],
  providerEventRowId: string,
): Promise<void> {
  for (const event of events) {
    const result = await recordHoldEvent(c, {
      holdId,
      event,
      sourceEventId: providerEventRowId,
    });
    if (!result.ok) {
      abort("hold event", result.reason);
    }
  }
}

async function postEntry(
  c: PoolClient,
  businessId: string,
  providerEventRowId: string,
  plan: {
    kind: Parameters<typeof writeEntry>[1]["kind"];
    amount: bigint;
    effectiveAt: Date;
  },
): Promise<string> {
  if (plan.kind === "correction") {
    throw new Error("events never post corrections");
  }
  const skew = await consumeSkewAmount(c, businessId);
  const amount = skew === null ? plan.amount : plan.amount + skew;
  const result = await writeEntry(c, {
    businessId,
    kind: plan.kind,
    amount,
    effectiveAt: plan.effectiveAt,
    origin: { providerEventId: providerEventRowId },
  });
  if (!result.ok) {
    abort("entry", result.reason);
  }
  return result.entryId;
}

type AuthorizationRow = {
  id: string;
  state: string;
  hold_id: string | null;
};

const CANDIDATES_SQL = `
SELECT e.id::text AS entry_id,
       e.effective_at,
       p.payload->>'cardId' AS card_id,
       p.payload->>'merchantDescriptor' AS merchant_descriptor,
       (SELECT COALESCE(sum(l.amount), 0) FROM journal_lines l
         WHERE l.entry_id = e.id AND l.direction = 'debit')::text AS amount,
       (SELECT COALESCE(sum(k.amount), 0) FROM entry_links k
         WHERE k.to_entry_id = e.id AND k.kind IN ('reverses', 'returns'))::text AS already_linked
FROM journal_entries e
JOIN provider_events p ON p.id = e.source_event_id
WHERE e.business_id = $1 AND e.kind = 'card_settlement'`;

type CandidateRow = {
  entry_id: string;
  effective_at: Date;
  card_id: string | null;
  merchant_descriptor: string | null;
  amount: string;
  already_linked: string;
};

function toCandidates(rows: readonly CandidateRow[]): SettlementCandidate[] {
  return rows.flatMap((row) =>
    row.card_id === null || row.merchant_descriptor === null
      ? []
      : [
          {
            entryId: row.entry_id,
            cardId: row.card_id,
            merchantDescriptor: row.merchant_descriptor,
            amount: BigInt(row.amount),
            alreadyLinked: BigInt(row.already_linked),
            settledAt: row.effective_at,
          },
        ],
  );
}

async function linkReversal(
  c: PoolClient,
  event: Extract<CardEvent, { type: "card_reversal" }>,
  reversalEntryId: string,
): Promise<void> {
  const { rows } = await c.query<CandidateRow>(CANDIDATES_SQL, [
    event.businessId,
  ]);
  const match = matchRefund(
    {
      cardId: event.cardId,
      merchantDescriptor: event.merchantDescriptor,
      amount: event.amount,
      occurredAt: event.occurredAt,
    },
    toCandidates(rows),
  );
  if (match.kind !== "auto") {
    return;
  }
  const linked = await linkEntries(c, {
    fromEntryId: reversalEntryId,
    toEntryId: match.entryId,
    kind: "reverses",
    amount: event.amount,
    linkedBy: "auto",
    matchRule: match.rule,
  });
  if (!linked.ok) {
    abort("link", linked.reason);
  }
}

async function executeCard(
  c: PoolClient,
  rowId: string,
  event: CardEvent,
  existing: AuthorizationRow | null,
  decision: Extract<CardDecision, { outcome: "apply" }>,
): Promise<Applied> {
  let holdId = existing?.hold_id ?? null;
  if (decision.placeHold !== null) {
    const placed = await placeHold(c, {
      businessId: event.businessId,
      source: "card_auth",
      sourceRef: event.authorizationToken,
      amount: decision.placeHold.amount,
      placedAt: decision.placeHold.placedAt,
    });
    if (!placed.ok) {
      abort("place hold", placed.reason);
    }
    holdId = placed.holdId;
  }
  if (existing === null && event.type === "card_authorization") {
    await c.query(
      `INSERT INTO card_authorizations (business_id, card_id, provider_auth_token, amount, decision, hold_id, state)
       VALUES ($1, $2, $3, $4, 'approved', $5, $6)`,
      [
        event.businessId,
        event.cardId,
        event.authorizationToken,
        event.amount.toString(),
        holdId,
        decision.nextState,
      ],
    );
  } else if (existing !== null) {
    await c.query("UPDATE card_authorizations SET state = $2 WHERE id = $1", [
      existing.id,
      decision.nextState,
    ]);
  }
  if (holdId !== null) {
    await recordHoldEvents(c, holdId, decision.holdEvents, rowId);
  }
  const entryIds: string[] = [];
  if (decision.entry !== null) {
    const entryId = await postEntry(c, event.businessId, rowId, decision.entry);
    entryIds.push(entryId);
    if (event.type === "card_reversal") {
      await linkReversal(c, event, entryId);
    }
  }
  return { status: "applied", entryIds };
}

async function applyCard(
  c: PoolClient,
  rowId: string,
  event: CardEvent,
): Promise<Applied | Parked | Stale> {
  const { rows } = await c.query<AuthorizationRow>(
    "SELECT id::text AS id, state, hold_id::text AS hold_id FROM card_authorizations WHERE provider_auth_token = $1 AND business_id = $2",
    [event.authorizationToken, event.businessId],
  );
  const existing = rows[0] ?? null;
  const view =
    existing === null
      ? null
      : {
          state: oneOf(CARD_STATES, existing.state, "card state"),
          hold:
            existing.hold_id === null
              ? null
              : await loadHold(c, existing.hold_id),
        };
  const decision = decideCardEvent(view, event);
  switch (decision.outcome) {
    case "park":
      return { status: "parked" };
    case "stale":
      return { status: "stale" };
    case "apply":
      return executeCard(c, rowId, event, existing, decision);
    default: {
      const unreachable: never = decision;
      return unreachable;
    }
  }
}

type TransferRow = {
  id: string;
  direction: string;
  state: string;
  hold_id: string | null;
  settled_at: Date | null;
};

const ORIGINAL_ENTRY_SQL = `
SELECT e.id::text AS id
FROM ach_transfer_events t
JOIN journal_entries e ON e.source_event_id = t.source_event_id AND e.kind = $2
WHERE t.transfer_id = $1 AND t.inferred = false`;

async function applyAch(
  c: PoolClient,
  rowId: string,
  event: AchEvent,
): Promise<Applied | Parked | Stale> {
  let transfer: TransferRow | null = null;
  let view: TransferView | null = null;
  if (event.type !== "credit_received") {
    const { rows } = await c.query<TransferRow>(
      "SELECT id::text AS id, direction, state, hold_id::text AS hold_id, settled_at FROM ach_transfers WHERE provider_transfer_id = $1 AND business_id = $2",
      [event.providerTransferId, event.businessId],
    );
    transfer = rows[0] ?? null;
    if (transfer !== null) {
      const direction: TransferDirection = oneOf(
        ["outbound_payment", "funding_pull"],
        transfer.direction,
        "transfer direction",
      );
      view = {
        direction,
        state: oneOf(TRANSFER_STATES, transfer.state, "transfer state"),
        settledAt: transfer.settled_at,
        hold:
          transfer.hold_id === null
            ? null
            : await loadHold(c, transfer.hold_id),
      };
    }
  }
  const decision = decideAchEvent(view, event);
  if (decision.outcome === "park") {
    return { status: "parked" };
  }
  if (decision.outcome === "stale") {
    return { status: "stale" };
  }
  if (transfer !== null && transfer.hold_id !== null) {
    await recordHoldEvents(c, transfer.hold_id, decision.holdEvents, rowId);
  }
  const entryIds: string[] = [];
  if (decision.entry !== null) {
    const entryId = await postEntry(c, event.businessId, rowId, decision.entry);
    entryIds.push(entryId);
    if (decision.entry.returns !== null && transfer !== null) {
      const original = await c.query<{ id: string }>(ORIGINAL_ENTRY_SQL, [
        transfer.id,
        decision.entry.returns,
      ]);
      const originalId = original.rows[0]?.id;
      if (originalId === undefined) {
        abort("link", "not_found");
      }
      const linked = await linkEntries(c, {
        fromEntryId: entryId,
        toEntryId: originalId,
        kind: "returns",
        amount: event.amount,
        linkedBy: "auto",
      });
      if (!linked.ok) {
        abort("link", linked.reason);
      }
    }
  }
  if (transfer !== null && decision.nextState !== null) {
    await c.query(
      `UPDATE ach_transfers
       SET state = $2,
           settled_at = COALESCE($3, settled_at),
           available_at = COALESCE($4, available_at),
           returned_at = COALESCE($5, returned_at)
       WHERE id = $1`,
      [
        transfer.id,
        decision.nextState,
        decision.settledAt,
        decision.availableAt,
        decision.returnedAt,
      ],
    );
    for (const step of decision.steps) {
      await c.query(
        "INSERT INTO ach_transfer_events (transfer_id, from_state, to_state, inferred, source_event_id) VALUES ($1, $2, $3, $4, $5)",
        [transfer.id, step.from, step.to, step.inferred, rowId],
      );
    }
  }
  return { status: "applied", entryIds };
}

async function applyEvent(
  c: PoolClient,
  rowId: string,
  event: NormalisedEvent,
): Promise<Applied | Parked | Stale> {
  switch (event.type) {
    case "card_authorization":
    case "card_clearing":
    case "card_reversal":
    case "card_expiry":
      return applyCard(c, rowId, event);
    case "credit_received":
    case "pull_settled":
    case "pull_returned":
    case "outbound_submitted":
    case "outbound_settled":
    case "outbound_returned":
      return applyAch(c, rowId, event);
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

async function setStatus(
  c: PoolClient,
  rowId: string,
  status: "applied" | "parked" | "stale",
): Promise<void> {
  await c.query("UPDATE provider_events SET status = $2 WHERE id = $1", [
    rowId,
    status,
  ]);
}

type ParkedRow = { id: string; payload: unknown };

async function applyParkedChildren(
  c: PoolClient,
  businessId: string,
  key: string,
  entryIds: string[],
): Promise<number> {
  let unparked = 0;
  let progressed = true;
  while (progressed) {
    progressed = false;
    const { rows } = await c.query<ParkedRow>(
      "SELECT id::text AS id, payload FROM provider_events WHERE status = 'parked' AND business_id = $1 AND payload->>'key' = $2 ORDER BY occurred_at, id",
      [businessId, key],
    );
    for (const row of rows) {
      const result = await applyEvent(c, row.id, decodeEvent(row.payload));
      if (result.status !== "parked") {
        await setStatus(c, row.id, result.status);
        if (result.status === "applied") {
          entryIds.push(...result.entryIds);
        }
        unparked += 1;
        progressed = true;
      }
    }
  }
  return unparked;
}

async function insertEvent(
  c: PoolClient,
  incoming: IncomingEvent,
  now: Date,
): Promise<string | null> {
  const { event } = incoming;
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO provider_events (provider, event_id, event_type, payload, payload_sha256, occurred_at, received_at, status, business_id)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, 'received', $8)
     ON CONFLICT (provider, event_id) DO NOTHING
     RETURNING id::text AS id`,
    [
      incoming.provider,
      incoming.eventId,
      event.type,
      JSON.stringify(encodeEvent(event)),
      incoming.payloadSha256,
      event.occurredAt,
      now,
      event.businessId,
    ],
  );
  return rows[0]?.id ?? null;
}

async function existingOutcome(
  c: PoolClient,
  incoming: IncomingEvent,
): Promise<ProcessOutcome> {
  const { rows } = await c.query<{ payload_sha256: string }>(
    "SELECT payload_sha256 FROM provider_events WHERE provider = $1 AND event_id = $2",
    [incoming.provider, incoming.eventId],
  );
  return rows[0]?.payload_sha256 === incoming.payloadSha256
    ? { status: "duplicate" }
    : { status: "conflict" };
}

export type DeliveryLogger = (
  c: PoolClient,
  outcome: Exclude<ProcessOutcome["status"], "business_not_found">,
) => Promise<void>;

async function finishWith(
  c: PoolClient,
  log: DeliveryLogger | undefined,
  outcome: ProcessOutcome,
): Promise<ProcessOutcome> {
  if (log !== undefined && outcome.status !== "business_not_found") {
    await log(c, outcome.status);
  }
  return outcome;
}

export type AsaProcessOutcome = ProcessOutcome | { status: "insufficient" };

async function processLocked(
  c: PoolClient,
  incoming: IncomingEvent,
  now: Date,
  log: DeliveryLogger | undefined,
  gate: "none" | "available",
): Promise<AsaProcessOutcome> {
  const { event } = incoming;
  const locked = await lockBusiness(c, event.businessId);
  if (!locked.ok) {
    return { status: "business_not_found" };
  }
  if (gate === "available" && event.type === "card_authorization") {
    const balance = await readBalance(c, event.businessId, now);
    if (event.amount > balance.available) {
      return { status: "insufficient" };
    }
  }
  const rowId = await insertEvent(c, incoming, now);
  if (rowId === null) {
    return finishWith(c, log, await existingOutcome(c, incoming));
  }
  const result = await applyEvent(c, rowId, event);
  if (result.status === "parked") {
    await setStatus(c, rowId, "parked");
    return finishWith(c, log, { status: "parked" });
  }
  await setStatus(c, rowId, result.status);
  const entryIds = result.status === "applied" ? [...result.entryIds] : [];
  const key = parentKey(event);
  const unparked =
    key === null
      ? 0
      : await applyParkedChildren(c, event.businessId, key, entryIds);
  return finishWith(
    c,
    log,
    result.status === "stale"
      ? { status: "stale" }
      : { status: "applied", entryIds, unparked },
  );
}

export async function processEvent(
  incoming: IncomingEvent,
  now: Date,
  log?: DeliveryLogger,
): Promise<ProcessOutcome> {
  return tx(async (c) => {
    const outcome = await processLocked(c, incoming, now, log, "none");
    if (outcome.status === "insufficient") {
      throw new Error(
        "processEvent returned insufficient without available gate",
      );
    }
    return outcome;
  });
}

export async function processCardAuthIfAvailable(
  incoming: IncomingEvent,
  now: Date,
  log?: DeliveryLogger,
): Promise<AsaProcessOutcome> {
  return tx(async (c) => processLocked(c, incoming, now, log, "available"));
}
