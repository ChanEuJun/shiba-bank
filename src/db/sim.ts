import { randomUUID } from "node:crypto";
import { type ClockDirection, movedOffset, simulatedNow } from "@/core/clock";
import type { NormalisedEvent } from "@/core/events";
import type { Cents } from "@/core/money";
import { ourRecordKey, reconProviderOf } from "@/core/recon";
import {
  FAKE_PROVIDER,
  fakeDelivery,
  fakeEventId,
} from "@/providers/fake/events";
import { readBalance } from "./balances";
import { pool, tx } from "./client";
import { decodeEvent, encodeEvent } from "./event-codec";
import { recordFakeEmission } from "./fake-provider";
import { dropWebhookOutsideTx } from "./faults";
import { lockBusiness } from "./ledger";
import {
  type DeliveryLogger,
  type ProcessOutcome,
  processEvent,
} from "./pipeline";
import { resolveBreakByReplay } from "./recon";

export const SIM_MERCHANT = "SHIBA SIM BAKERY";

export type SimFailure =
  | "business_not_found"
  | "not_a_test_business"
  | "authorisation_not_found"
  | "event_not_found"
  | "dropped_payload_missing"
  | "before_real_time";

export type SimOutcome = ProcessOutcome["status"] | "dropped_by_fault";

export type SimBalances = {
  now: string;
  recorded: string;
  cardHolds: string;
  outboundHolds: string;
  notYetAvailable: string;
  available: string;
};

export type SimStep = {
  ok: true;
  eventId: string;
  outcome: SimOutcome;
  balances: SimBalances;
};

export type SimStepResult = SimStep | { ok: false; reason: SimFailure };

export type SimEventRow = {
  eventId: string;
  type: string;
  status: string;
  amount: string | null;
  occurredAt: string;
  receivedAt: string | null;
};

export type SimSnapshot = {
  ok: true;
  businessId: string;
  name: string;
  clockOffsetSeconds: string;
  balances: SimBalances;
  events: SimEventRow[];
};

type Clock = { now: Date; offsetSeconds: bigint; isTest: boolean };

async function loadClock(businessId: string): Promise<Clock | null> {
  const { rows } = await pool().query<{
    offset_seconds: string;
    is_test: boolean;
  }>(
    "SELECT clock_offset_seconds::text AS offset_seconds, is_test FROM businesses WHERE id = $1",
    [businessId],
  );
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  const offsetSeconds = BigInt(row.offset_seconds);
  return {
    now: simulatedNow(new Date(), offsetSeconds),
    offsetSeconds,
    isTest: row.is_test,
  };
}

async function balancesAt(businessId: string, now: Date): Promise<SimBalances> {
  return tx(async (c) => {
    await lockBusiness(c, businessId);
    const read = await readBalance(c, businessId, now);
    return {
      now: now.toISOString(),
      recorded: read.recorded.toString(),
      cardHolds: read.cardHolds.toString(),
      outboundHolds: read.outboundHolds.toString(),
      notYetAvailable: read.notYetAvailable.toString(),
      available: read.available.toString(),
    };
  });
}

async function simClock(
  businessId: string,
): Promise<{ ok: true; now: Date } | { ok: false; reason: SimFailure }> {
  const clock = await loadClock(businessId);
  if (clock === null) {
    return { ok: false, reason: "business_not_found" };
  }
  if (!clock.isTest) {
    return { ok: false, reason: "not_a_test_business" };
  }
  return { ok: true, now: clock.now };
}

const LOGGED_OUTCOME: Record<
  Exclude<ProcessOutcome["status"], "business_not_found">,
  string
> = {
  applied: "accepted",
  parked: "parked",
  stale: "stale",
  duplicate: "duplicate",
  conflict: "conflict",
};

function simDeliveryLogger(
  delivery: ReturnType<typeof fakeDelivery>,
  now: Date,
): DeliveryLogger {
  return async (c, status) => {
    await c.query(
      "INSERT INTO webhook_deliveries (provider, channel, event_id, outcome, payload_sha256, detail, received_at) VALUES ($1, 'webhook', $2, $3, $4, 'simulated', $5)",
      [
        delivery.provider,
        delivery.eventId,
        LOGGED_OUTCOME[status],
        delivery.payloadSha256,
        now,
      ],
    );
  };
}

async function send(
  businessId: string,
  now: Date,
  eventId: string,
  delivery: ReturnType<typeof fakeDelivery>,
): Promise<SimStepResult> {
  if (delivery.provider === FAKE_PROVIDER) {
    await recordFakeEmission({ businessId, eventId, event: delivery.event });
  }
  if (await dropWebhookOutsideTx(businessId)) {
    await pool().query(
      `INSERT INTO webhook_deliveries
         (provider, channel, event_id, outcome, payload_sha256, detail, received_at)
       VALUES ($1, 'webhook', $2, 'dropped_by_fault', $3, $4, $5)`,
      [
        delivery.provider,
        delivery.eventId,
        delivery.payloadSha256,
        JSON.stringify({
          businessId,
          provider: delivery.provider,
          payloadSha256: delivery.payloadSha256,
          event: encodeEvent(delivery.event),
        }),
        now,
      ],
    );
    return {
      ok: true,
      eventId,
      outcome: "dropped_by_fault",
      balances: await balancesAt(businessId, now),
    };
  }
  const outcome = await processEvent(
    delivery,
    now,
    simDeliveryLogger(delivery, now),
  );
  if (outcome.status === "business_not_found") {
    return { ok: false, reason: "business_not_found" };
  }
  return {
    ok: true,
    eventId,
    outcome: outcome.status,
    balances: await balancesAt(businessId, now),
  };
}

async function sendNew(
  businessId: string,
  now: Date,
  event: NormalisedEvent,
): Promise<SimStepResult> {
  const eventId = fakeEventId();
  return send(businessId, now, eventId, fakeDelivery(eventId, event));
}

type CardRow = { card_id: string };

async function cardOf(
  businessId: string,
  authorizationToken: string,
): Promise<string | null> {
  const { rows } = await pool().query<CardRow>(
    "SELECT card_id::text AS card_id FROM card_authorizations WHERE business_id = $1 AND provider_auth_token = $2",
    [businessId, authorizationToken],
  );
  return rows[0]?.card_id ?? null;
}

export async function createFundedBusiness(input: {
  name: string;
  amount: Cents;
}): Promise<
  | (SimStep & { businessId: string; cardId: string })
  | { ok: false; reason: SimFailure }
> {
  const created = await tx(async (c) => {
    const business = await c.query<{ id: string }>(
      "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id::text AS id",
      [input.name],
    );
    const businessId = business.rows[0]?.id ?? "";
    const card = await c.query<{ id: string }>(
      "INSERT INTO cards (business_id, provider, provider_token, last_four, status) VALUES ($1, $2, $3, '4242', 'open') RETURNING id::text AS id",
      [businessId, FAKE_PROVIDER, `card_${randomUUID()}`],
    );
    return { businessId, cardId: card.rows[0]?.id ?? "" };
  });
  const now = new Date();
  const funded = await sendNew(created.businessId, now, {
    type: "credit_received",
    businessId: created.businessId,
    occurredAt: now,
    amount: input.amount,
  });
  return funded.ok ? { ...funded, ...created } : funded;
}

export async function authorise(input: {
  businessId: string;
  amount: Cents;
}): Promise<SimStepResult & { authorizationToken?: string }> {
  const clock = await simClock(input.businessId);
  if (!clock.ok) {
    return clock;
  }
  const { rows } = await pool().query<{ id: string }>(
    "SELECT id::text AS id FROM cards WHERE business_id = $1 ORDER BY id LIMIT 1",
    [input.businessId],
  );
  const cardId = rows[0]?.id;
  if (cardId === undefined) {
    return { ok: false, reason: "business_not_found" };
  }
  const authorizationToken = `auth_${randomUUID()}`;
  const step = await sendNew(input.businessId, clock.now, {
    type: "card_authorization",
    businessId: input.businessId,
    occurredAt: clock.now,
    authorizationToken,
    cardId,
    merchantDescriptor: SIM_MERCHANT,
    amount: input.amount,
  });
  return step.ok ? { ...step, authorizationToken } : step;
}

async function cardFollowUp(
  type: "card_clearing" | "card_reversal",
  input: { businessId: string; authorizationToken: string; amount: Cents },
): Promise<SimStepResult> {
  const clock = await simClock(input.businessId);
  if (!clock.ok) {
    return clock;
  }
  const cardId = await cardOf(input.businessId, input.authorizationToken);
  if (cardId === null) {
    return { ok: false, reason: "authorisation_not_found" };
  }
  return sendNew(input.businessId, clock.now, {
    type,
    businessId: input.businessId,
    occurredAt: clock.now,
    authorizationToken: input.authorizationToken,
    cardId,
    merchantDescriptor: SIM_MERCHANT,
    amount: input.amount,
  });
}

export async function clear(input: {
  businessId: string;
  authorizationToken: string;
  amount: Cents;
}): Promise<SimStepResult> {
  return cardFollowUp("card_clearing", input);
}

export async function reverse(input: {
  businessId: string;
  authorizationToken: string;
  amount: Cents;
}): Promise<SimStepResult> {
  return cardFollowUp("card_reversal", input);
}

export async function moveClock(input: {
  businessId: string;
  seconds: bigint;
  direction: ClockDirection;
}): Promise<
  { ok: true; balances: SimBalances } | { ok: false; reason: SimFailure }
> {
  const clock = await simClock(input.businessId);
  if (!clock.ok) {
    return clock;
  }
  const moved = await tx(async (c) => {
    await lockBusiness(c, input.businessId);
    const { rows } = await c.query<{ offset_seconds: string }>(
      "SELECT clock_offset_seconds::text AS offset_seconds FROM businesses WHERE id = $1",
      [input.businessId],
    );
    const next = movedOffset(
      BigInt(rows[0]?.offset_seconds ?? "0"),
      input.seconds,
      input.direction,
    );
    if (!next.ok) {
      return next;
    }
    await c.query(
      "UPDATE businesses SET clock_offset_seconds = $2 WHERE id = $1",
      [input.businessId, next.offsetSeconds.toString()],
    );
    return {
      ok: true as const,
      now: simulatedNow(new Date(), next.offsetSeconds),
    };
  });
  if (!moved.ok) {
    return moved;
  }
  return { ok: true, balances: await balancesAt(input.businessId, moved.now) };
}

type StoredEvent = { payload: unknown; payload_sha256: string };

export async function resend(input: {
  businessId: string;
  eventId: string;
}): Promise<SimStepResult> {
  const clock = await simClock(input.businessId);
  if (!clock.ok) {
    return clock;
  }
  const { rows } = await pool().query<StoredEvent>(
    "SELECT payload, payload_sha256 FROM provider_events WHERE provider = $1 AND event_id = $2 AND business_id = $3",
    [FAKE_PROVIDER, input.eventId, input.businessId],
  );
  const stored = rows[0];
  if (stored === undefined) {
    return { ok: false, reason: "event_not_found" };
  }
  return send(input.businessId, clock.now, input.eventId, {
    provider: FAKE_PROVIDER,
    eventId: input.eventId,
    payloadSha256: stored.payload_sha256,
    event: decodeEvent(stored.payload),
  });
}

type DroppedDelivery = {
  event_id: string;
  detail: string;
  payload_sha256: string | null;
};

export async function replayDropped(input: {
  businessId: string;
  eventId: string;
  actorUserId: string | null;
}): Promise<SimStepResult> {
  const clock = await simClock(input.businessId);
  if (!clock.ok) {
    return clock;
  }
  const { rows } = await pool().query<DroppedDelivery>(
    `SELECT event_id, detail, payload_sha256
       FROM webhook_deliveries
      WHERE event_id = $1
        AND outcome = 'dropped_by_fault'
      ORDER BY id DESC
      LIMIT 1`,
    [input.eventId],
  );
  const row = rows[0];
  if (row === undefined) {
    return { ok: false, reason: "event_not_found" };
  }
  let detail: {
    event?: unknown;
    payloadSha256?: string;
    provider?: string;
    businessId?: string;
  };
  try {
    detail = JSON.parse(row.detail) as typeof detail;
  } catch {
    return { ok: false, reason: "dropped_payload_missing" };
  }
  if (detail.event === undefined || detail.businessId !== input.businessId) {
    return { ok: false, reason: "dropped_payload_missing" };
  }
  const event = decodeEvent(detail.event);
  const payloadSha256 =
    detail.payloadSha256 ??
    row.payload_sha256 ??
    fakeDelivery(input.eventId, event).payloadSha256;
  const provider = detail.provider ?? FAKE_PROVIDER;
  const step = await send(input.businessId, clock.now, input.eventId, {
    provider,
    eventId: input.eventId,
    payloadSha256,
    event,
  });
  if (step.ok && step.outcome === "applied") {
    const reconProvider = reconProviderOf(provider);
    const keyed =
      reconProvider === null
        ? null
        : ourRecordKey(reconProvider, input.eventId, event);
    await resolveBreakByReplay({
      providerRefs:
        keyed === null ? [input.eventId] : [keyed.key, input.eventId],
      actorUserId: input.actorUserId,
    });
  }
  return step;
}

type LogRow = {
  event_id: string;
  event_type: string;
  status: string;
  payload: unknown;
  occurred_at: Date;
  received_at: Date | null;
};

function amountOf(event: NormalisedEvent): string | null {
  return "amount" in event ? event.amount.toString() : null;
}

export async function snapshot(
  businessId: string,
): Promise<SimSnapshot | { ok: false; reason: SimFailure }> {
  const clock = await loadClock(businessId);
  if (clock === null) {
    return { ok: false, reason: "business_not_found" };
  }
  if (!clock.isTest) {
    return { ok: false, reason: "not_a_test_business" };
  }
  const name = await pool().query<{ name: string }>(
    "SELECT name FROM businesses WHERE id = $1",
    [businessId],
  );
  const log = await pool().query<LogRow>(
    "SELECT event_id, event_type, status, payload, occurred_at, received_at FROM provider_events WHERE business_id = $1 ORDER BY id",
    [businessId],
  );
  return {
    ok: true,
    businessId,
    name: name.rows[0]?.name ?? "",
    clockOffsetSeconds: clock.offsetSeconds.toString(),
    balances: await balancesAt(businessId, clock.now),
    events: log.rows.map((row) => ({
      eventId: row.event_id,
      type: row.event_type,
      status: row.status,
      amount: amountOf(decodeEvent(row.payload)),
      occurredAt: row.occurred_at.toISOString(),
      receivedAt: row.received_at?.toISOString() ?? null,
    })),
  };
}
