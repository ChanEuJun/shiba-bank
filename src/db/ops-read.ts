import type { Direction } from "@/core/journal";
import type { Cents } from "@/core/money";
import { redactPan } from "@/core/redact";
import {
  attributeEffects,
  type DeliveryOutcome,
  type DeliveryRow,
  type Effects,
  foldTimeline,
  NO_EFFECTS,
  type TimelineRow,
} from "@/core/timeline";
import type { HoldRow } from "./balances";
import { parseDirection, parseHoldEvent, parseSource } from "./balances";
import { pool } from "./client";

type EventStatus = DeliveryRow["finalStatus"];

type TimelineQueryRow = {
  delivery_id: string | null;
  delivery_outcome: string | null;
  delivery_at: Date | null;
  event_row: string;
  event_id: string;
  event_type: string;
  status: string;
  parent_key: string | null;
  event_at: Date;
};

const TIMELINE_SQL = `
SELECT d.id::text AS delivery_id, d.outcome AS delivery_outcome, d.received_at AS delivery_at,
       e.id::text AS event_row, e.event_id, e.event_type, e.status,
       e.payload->>'key' AS parent_key, e.received_at AS event_at
FROM provider_events e
LEFT JOIN webhook_deliveries d ON d.provider = e.provider AND d.event_id = e.event_id
  AND d.outcome <> 'dropped_by_fault'
WHERE e.business_id = $1`;

function statusOf(value: string): EventStatus {
  if (value === "applied" || value === "parked" || value === "stale") {
    return value;
  }
  return "received";
}

export function outcomeOfDelivery(
  recorded: string | null,
  status: EventStatus,
): DeliveryOutcome {
  switch (recorded) {
    case "duplicate":
    case "conflict":
    case "stale":
    case "parked":
      return recorded;
    case "accepted":
      return "applied";
    default:
      return status === "applied" || status === "stale" ? status : "parked";
  }
}

function toDelivery(row: TimelineQueryRow): DeliveryRow {
  const finalStatus = statusOf(row.status);
  return {
    deliveryId: row.delivery_id ?? `event-${row.event_row}`,
    eventId: row.event_row,
    providerEventId: row.event_id,
    eventType: row.event_type,
    outcome: outcomeOfDelivery(row.delivery_outcome, finalStatus),
    at: row.delivery_at ?? row.event_at,
    parentKey: row.parent_key,
    finalStatus,
  };
}

function orderKey(row: TimelineQueryRow): bigint {
  return BigInt(row.delivery_id ?? row.event_row);
}

type EffectsBuilder = Map<string, Effects>;

function add(
  into: EffectsBuilder,
  eventRow: string | null,
  patch: Partial<Effects>,
): void {
  if (eventRow === null) {
    return;
  }
  const current = into.get(eventRow) ?? NO_EFFECTS;
  into.set(eventRow, {
    lines: [...current.lines, ...(patch.lines ?? [])],
    holds: [...current.holds, ...(patch.holds ?? [])],
    holdEvents: [...current.holdEvents, ...(patch.holdEvents ?? [])],
    pulls: [...current.pulls, ...(patch.pulls ?? [])],
    returns: [...current.returns, ...(patch.returns ?? [])],
  });
}

const LINES_SQL = `
SELECT e.source_event_id::text AS event_row, e.effective_at, l.direction, l.amount::text AS amount
FROM journal_lines l
JOIN journal_entries e ON e.id = l.entry_id
JOIN ledger_accounts a ON a.id = l.account_id
WHERE e.business_id = $1 AND a.kind = 'customer_deposits' AND a.business_id = $1
ORDER BY e.id, l.id`;

const HOLDS_SQL = `
SELECT h.id::text AS hold_id, h.source, h.amount::text AS amount, h.placed_at,
       COALESCE(
         (SELECT min(p.id) FROM provider_events p
           WHERE p.business_id = h.business_id AND p.event_type = 'card_authorization'
             AND p.payload->>'key' = 'card:' || h.source_ref),
         (SELECT min(v.source_event_id) FROM hold_events v WHERE v.hold_id = h.id),
         (SELECT min(t.source_event_id) FROM ach_transfers x
            JOIN ach_transfer_events t ON t.transfer_id = x.id WHERE x.hold_id = h.id)
       )::text AS placing_event
FROM holds h WHERE h.business_id = $1`;

const HOLD_EVENTS_SQL = `
SELECT v.hold_id::text AS hold_id, v.type AS event_type, v.amount::text AS event_amount,
       v.effective_at AS event_effective_at, v.source_event_id::text AS event_row
FROM hold_events v JOIN holds h ON h.id = v.hold_id
WHERE h.business_id = $1 ORDER BY v.effective_at, v.id`;

const PULLS_SQL = `
SELECT x.id::text AS transfer_id, x.amount::text AS amount, x.settled_at, x.returned_at,
       (SELECT min(t.source_event_id) FROM ach_transfer_events t
         WHERE t.transfer_id = x.id AND t.to_state = 'settled')::text AS settled_event,
       (SELECT min(t.source_event_id) FROM ach_transfer_events t
         WHERE t.transfer_id = x.id AND t.to_state = 'returned')::text AS returned_event
FROM ach_transfers x
WHERE x.business_id = $1 AND x.direction = 'funding_pull' AND x.settled_at IS NOT NULL`;

async function loadEffects(businessId: string): Promise<EffectsBuilder> {
  const effects: EffectsBuilder = new Map();
  const lines = await pool().query<{
    event_row: string | null;
    effective_at: Date;
    direction: string;
    amount: string;
  }>(LINES_SQL, [businessId]);
  for (const row of lines.rows) {
    add(effects, row.event_row, {
      lines: [
        {
          direction: parseDirection(row.direction),
          amount: BigInt(row.amount),
          effectiveAt: row.effective_at,
        },
      ],
    });
  }
  const holds = await pool().query<{
    hold_id: string;
    source: string;
    amount: string;
    placed_at: Date;
    placing_event: string | null;
  }>(HOLDS_SQL, [businessId]);
  for (const row of holds.rows) {
    add(effects, row.placing_event, {
      holds: [
        {
          key: row.hold_id,
          hold: {
            amount: BigInt(row.amount),
            placedAt: row.placed_at,
            source: parseSource(row.source),
          },
        },
      ],
    });
  }
  const holdEvents = await pool().query<{
    hold_id: string;
    event_type: string;
    event_amount: string | null;
    event_effective_at: Date;
    event_row: string | null;
  }>(HOLD_EVENTS_SQL, [businessId]);
  for (const row of holdEvents.rows) {
    const parsed = parseHoldEvent({
      hold_id: row.hold_id,
      source: "card_auth",
      amount: "0",
      placed_at: row.event_effective_at,
      event_type: row.event_type,
      event_amount: row.event_amount,
      event_effective_at: row.event_effective_at,
    } satisfies HoldRow);
    if (parsed !== null) {
      add(effects, row.event_row, {
        holdEvents: [{ holdKey: row.hold_id, event: parsed }],
      });
    }
  }
  const pulls = await pool().query<{
    transfer_id: string;
    amount: string;
    settled_at: Date;
    returned_at: Date | null;
    settled_event: string | null;
    returned_event: string | null;
  }>(PULLS_SQL, [businessId]);
  for (const row of pulls.rows) {
    add(effects, row.settled_event, {
      pulls: [
        {
          transferKey: row.transfer_id,
          pull: {
            amount: BigInt(row.amount),
            settledAt: row.settled_at,
            returnedAt: null,
          },
        },
      ],
    });
    if (row.returned_at !== null) {
      add(effects, row.returned_event, {
        returns: [
          { transferKey: row.transfer_id, returnedAt: row.returned_at },
        ],
      });
    }
  }
  return effects;
}

export type BusinessTimeline = {
  businessId: string;
  name: string;
  isTest: boolean;
  rows: TimelineRow[];
};

export async function loadTimeline(
  businessId: string,
): Promise<BusinessTimeline | null> {
  const business = await pool().query<{ name: string; is_test: boolean }>(
    "SELECT name, is_test FROM businesses WHERE id = $1",
    [businessId],
  );
  const found = business.rows[0];
  if (found === undefined) {
    return null;
  }
  const { rows } = await pool().query<TimelineQueryRow>(TIMELINE_SQL, [
    businessId,
  ]);
  const ordered = [...rows].sort((a, b) => {
    const at = (a.delivery_at ?? a.event_at).getTime();
    const bt = (b.delivery_at ?? b.event_at).getTime();
    if (at !== bt) {
      return at - bt;
    }
    const left = orderKey(a);
    const right = orderKey(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const deliveries = ordered.map(toDelivery);
  const effects = await loadEffects(businessId);
  return {
    businessId,
    name: found.name,
    isTest: found.is_test,
    rows: foldTimeline(attributeEffects(deliveries, effects)),
  };
}

export type BusinessSummary = { id: string; name: string; isTest: boolean };

export async function listBusinesses(): Promise<BusinessSummary[]> {
  const { rows } = await pool().query<{
    id: string;
    name: string;
    is_test: boolean;
  }>(
    "SELECT id::text AS id, name, is_test FROM businesses ORDER BY id DESC LIMIT 100",
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    isTest: row.is_test,
  }));
}

export type DeliveryLogRow = {
  deliveryId: string | null;
  provider: string;
  channel: string;
  eventId: string | null;
  eventRow: string | null;
  eventType: string | null;
  outcome: string;
  businessId: string | null;
  at: Date;
  detail: string | null;
};

type DeliveryLogQuery = {
  delivery_id: string | null;
  provider: string;
  channel: string | null;
  event_id: string | null;
  event_row: string | null;
  event_type: string | null;
  outcome: string;
  business_id: string | null;
  at: Date;
  detail: string | null;
};

const DELIVERIES_SQL = `
SELECT d.id::text AS delivery_id, d.provider, d.channel, d.event_id, e.id::text AS event_row,
       e.event_type, d.outcome, e.business_id::text AS business_id, d.received_at AS at, d.detail
FROM webhook_deliveries d
LEFT JOIN provider_events e ON e.provider = d.provider AND e.event_id = d.event_id
ORDER BY d.id DESC LIMIT $1`;

const UNLOGGED_SQL = `
SELECT NULL::text AS delivery_id, e.provider, NULL::text AS channel, e.event_id, e.id::text AS event_row,
       e.event_type, e.status AS outcome, e.business_id::text AS business_id, e.received_at AS at, NULL::text AS detail
FROM provider_events e
WHERE NOT EXISTS (SELECT 1 FROM webhook_deliveries d WHERE d.provider = e.provider AND d.event_id = e.event_id)
ORDER BY e.id DESC LIMIT $1`;

export async function loadDeliveries(limit: number): Promise<DeliveryLogRow[]> {
  const [logged, unlogged] = await Promise.all([
    pool().query<DeliveryLogQuery>(DELIVERIES_SQL, [limit]),
    pool().query<DeliveryLogQuery>(UNLOGGED_SQL, [limit]),
  ]);
  const toRow = (row: DeliveryLogQuery): DeliveryLogRow => ({
    deliveryId: row.delivery_id,
    provider: row.provider,
    channel: row.channel ?? "pipeline",
    eventId: row.event_id,
    eventRow: row.event_row,
    eventType: row.event_type,
    outcome: row.outcome,
    businessId: row.business_id,
    at: row.at,
    detail: row.detail,
  });
  return [...logged.rows, ...unlogged.rows]
    .map(toRow)
    .sort((a, b) => {
      const byTime = b.at.getTime() - a.at.getTime();
      if (byTime !== 0) {
        return byTime;
      }
      const left = BigInt(a.deliveryId ?? a.eventRow ?? "0");
      const right = BigInt(b.deliveryId ?? b.eventRow ?? "0");
      return left < right ? 1 : left > right ? -1 : 0;
    })
    .slice(0, limit);
}

export type TrailHold = {
  holdId: string;
  source: string;
  amount: Cents;
  placedAt: Date;
  sourceRef: string;
  events: {
    type: string;
    amount: Cents | null;
    effectiveAt: Date;
    fromThisEvent: boolean;
  }[];
};

export type TrailEntry = {
  entryId: string;
  kind: string;
  effectiveAt: Date;
  lines: { account: string; direction: Direction; amount: Cents }[];
  links: {
    kind: string;
    direction: "from" | "to";
    entryId: string;
    amount: Cents;
  }[];
};

export type EventTrail = {
  eventRow: string;
  providerEventId: string;
  provider: string;
  eventType: string;
  status: string;
  businessId: string | null;
  businessName: string | null;
  receivedAt: Date;
  occurredAt: Date | null;
  payloadSha256: string;
  payload: unknown;
  deliveries: {
    deliveryId: string;
    outcome: string;
    at: Date;
    channel: string;
  }[];
  decision: DeliveryOutcome;
  authorisation: {
    token: string;
    state: string;
    decision: string;
    declineReason: string | null;
    amount: Cents;
    lastFour: string;
  } | null;
  holds: TrailHold[];
  transferSteps: { from: string | null; to: string; inferred: boolean }[];
  entries: TrailEntry[];
  balancesAfter: TimelineRow["balances"] | null;
};

type EventQuery = {
  id: string;
  provider: string;
  event_id: string;
  event_type: string;
  status: string;
  business_id: string | null;
  business_name: string | null;
  received_at: Date;
  occurred_at: Date | null;
  payload_sha256: string;
  payload: unknown;
  parent_key: string | null;
};

const EVENT_SQL = `
SELECT e.id::text AS id, e.provider, e.event_id, e.event_type, e.status, e.business_id::text AS business_id,
       b.name AS business_name, e.received_at, e.occurred_at, e.payload_sha256, e.payload,
       e.payload->>'key' AS parent_key
FROM provider_events e LEFT JOIN businesses b ON b.id = e.business_id
WHERE e.id = $1`;

async function loadHolds(eventRow: string): Promise<TrailHold[]> {
  const { rows } = await pool().query<{
    hold_id: string;
    source: string;
    source_ref: string;
    amount: string;
    placed_at: Date;
  }>(
    `SELECT DISTINCT h.id::text AS hold_id, h.source, h.source_ref, h.amount::text AS amount, h.placed_at
     FROM holds h
     WHERE EXISTS (SELECT 1 FROM hold_events v WHERE v.hold_id = h.id AND v.source_event_id = $1)
        OR (h.source = 'card_auth' AND EXISTS (
              SELECT 1 FROM provider_events p WHERE p.id = $1 AND p.event_type = 'card_authorization'
                AND p.payload->>'key' = 'card:' || h.source_ref))
     ORDER BY 1`,
    [eventRow],
  );
  const holds: TrailHold[] = [];
  for (const row of rows) {
    const events = await pool().query<{
      type: string;
      amount: string | null;
      effective_at: Date;
      source_event_id: string | null;
    }>(
      "SELECT type, amount::text AS amount, effective_at, source_event_id::text AS source_event_id FROM hold_events WHERE hold_id = $1 ORDER BY effective_at, id",
      [row.hold_id],
    );
    holds.push({
      holdId: row.hold_id,
      source: row.source,
      sourceRef: row.source_ref,
      amount: BigInt(row.amount),
      placedAt: row.placed_at,
      events: events.rows.map((event) => ({
        type: event.type,
        amount: event.amount === null ? null : BigInt(event.amount),
        effectiveAt: event.effective_at,
        fromThisEvent: event.source_event_id === eventRow,
      })),
    });
  }
  return holds;
}

async function loadEntries(eventRow: string): Promise<TrailEntry[]> {
  const entries = await pool().query<{
    id: string;
    kind: string;
    effective_at: Date;
  }>(
    "SELECT id::text AS id, kind, effective_at FROM journal_entries WHERE source_event_id = $1 ORDER BY id",
    [eventRow],
  );
  const result: TrailEntry[] = [];
  for (const entry of entries.rows) {
    const lines = await pool().query<{
      kind: string;
      direction: string;
      amount: string;
    }>(
      `SELECT a.kind || COALESCE(':' || a.business_id::text, '') AS kind, l.direction, l.amount::text AS amount
       FROM journal_lines l JOIN ledger_accounts a ON a.id = l.account_id
       WHERE l.entry_id = $1 ORDER BY l.id`,
      [entry.id],
    );
    const links = await pool().query<{
      kind: string;
      from_entry_id: string;
      to_entry_id: string;
      amount: string;
    }>(
      "SELECT kind, from_entry_id::text AS from_entry_id, to_entry_id::text AS to_entry_id, amount::text AS amount FROM entry_links WHERE from_entry_id = $1 OR to_entry_id = $1 ORDER BY id",
      [entry.id],
    );
    result.push({
      entryId: entry.id,
      kind: entry.kind,
      effectiveAt: entry.effective_at,
      lines: lines.rows.map((line) => ({
        account: line.kind,
        direction: parseDirection(line.direction),
        amount: BigInt(line.amount),
      })),
      links: links.rows.map((link) =>
        link.from_entry_id === entry.id
          ? {
              kind: link.kind,
              direction: "from" as const,
              entryId: link.to_entry_id,
              amount: BigInt(link.amount),
            }
          : {
              kind: link.kind,
              direction: "to" as const,
              entryId: link.from_entry_id,
              amount: BigInt(link.amount),
            },
      ),
    });
  }
  return result;
}

export async function loadEventTrail(
  eventRow: string,
): Promise<EventTrail | null> {
  const found = await pool().query<EventQuery>(EVENT_SQL, [eventRow]);
  const event = found.rows[0];
  if (event === undefined) {
    return null;
  }
  const deliveries = await pool().query<{
    id: string;
    outcome: string;
    received_at: Date;
    channel: string;
  }>(
    "SELECT id::text AS id, outcome, received_at, channel FROM webhook_deliveries WHERE provider = $1 AND event_id = $2 ORDER BY id",
    [event.provider, event.event_id],
  );
  const token = event.parent_key?.startsWith("card:")
    ? event.parent_key.slice("card:".length)
    : null;
  const authorisation =
    token === null
      ? null
      : (
          await pool().query<{
            state: string;
            decision: string;
            decline_reason: string | null;
            amount: string;
            last_four: string;
          }>(
            `SELECT a.state, a.decision, a.decline_reason, a.amount::text AS amount, c.last_four
             FROM card_authorizations a JOIN cards c ON c.id = a.card_id
             WHERE a.provider_auth_token = $1`,
            [token],
          )
        ).rows[0];
  const steps = await pool().query<{
    from_state: string | null;
    to_state: string;
    inferred: boolean;
  }>(
    "SELECT from_state, to_state, inferred FROM ach_transfer_events WHERE source_event_id = $1 ORDER BY id",
    [eventRow],
  );
  const timeline =
    event.business_id === null ? null : await loadTimeline(event.business_id);
  const row = timeline?.rows.find(
    (candidate) => candidate.eventId === eventRow,
  );
  return {
    eventRow,
    providerEventId: event.event_id,
    provider: event.provider,
    eventType: event.event_type,
    status: event.status,
    businessId: event.business_id,
    businessName: event.business_name,
    receivedAt: event.received_at,
    occurredAt: event.occurred_at,
    payloadSha256: event.payload_sha256,
    payload: redactPan(event.payload),
    deliveries: deliveries.rows.map((delivery) => ({
      deliveryId: delivery.id,
      outcome: delivery.outcome,
      at: delivery.received_at,
      channel: delivery.channel,
    })),
    decision: row?.outcome ?? outcomeOfDelivery(null, statusOf(event.status)),
    authorisation:
      token === null || !authorisation
        ? null
        : {
            token,
            state: authorisation.state,
            decision: authorisation.decision,
            declineReason: authorisation.decline_reason,
            amount: BigInt(authorisation.amount),
            lastFour: authorisation.last_four,
          },
    holds: await loadHolds(eventRow),
    transferSteps: steps.rows.map((step) => ({
      from: step.from_state,
      to: step.to_state,
      inferred: step.inferred,
    })),
    entries: await loadEntries(eventRow),
    balancesAfter: row?.balances ?? null,
  };
}

export async function eventRowsOfAuthorisation(
  token: string,
): Promise<string[]> {
  const { rows } = await pool().query<{ id: string }>(
    "SELECT id::text AS id FROM provider_events WHERE payload->>'key' = $1 ORDER BY id",
    [`card:${token}`],
  );
  return rows.map((row) => row.id);
}

export type AuthorisationRow = {
  token: string;
  amount: Cents;
  state: string;
  placedAt: Date;
};

export async function loadAuthorisations(
  businessId: string,
): Promise<AuthorisationRow[]> {
  const { rows } = await pool().query<{
    provider_auth_token: string;
    amount: string;
    state: string;
    created_at: Date;
  }>(
    "SELECT provider_auth_token, amount::text AS amount, state, created_at FROM card_authorizations WHERE business_id = $1 ORDER BY id",
    [businessId],
  );
  return rows.map((row) => ({
    token: row.provider_auth_token,
    amount: BigInt(row.amount),
    state: row.state,
    placedAt: row.created_at,
  }));
}
