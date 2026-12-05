import type { IncomingEvent, NormalisedEvent } from "@/core/events";
import { encodeEvent } from "@/db/event-codec";
import { dropWebhookOutsideTx } from "@/db/faults";
import {
  type DeliveryLogger,
  type ProcessOutcome,
  processEvent,
} from "@/db/pipeline";
import {
  businessIdForIncreaseAccount,
  businessIdForLithicCard,
} from "@/db/provider-resolve";
import { logDelivery, type Provider, sha256 } from "@/providers/inbound";
import { normalizeIncreaseWebhook } from "@/providers/increase/normalize";
import { resolveIncreaseWebhookPayload } from "@/providers/increase/resolve-webhook";
import { normalizeLithicWebhook } from "@/providers/lithic/normalize";

function droppedDetail(
  businessId: string,
  provider: Provider,
  payloadSha256: string,
  event: NormalisedEvent,
): string {
  return JSON.stringify({
    businessId,
    provider,
    payloadSha256,
    amountCents: "amount" in event ? event.amount.toString() : "0",
    event: encodeEvent(event),
  });
}

export type ApplyWebhookResult = {
  httpStatus: number;
  outcome: string;
  process?: ProcessOutcome;
};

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

function deliveryLogger(
  provider: Provider,
  eventId: string | null,
  payloadSha256: string,
): DeliveryLogger {
  return async (c, status) => {
    await c.query(
      `INSERT INTO webhook_deliveries
         (provider, channel, event_id, outcome, payload_sha256, detail)
       VALUES ($1, 'webhook', $2, $3, $4, $5)`,
      [provider, eventId, LOGGED_OUTCOME[status], payloadSha256, status],
    );
  };
}

async function note(
  provider: Provider,
  eventId: string | null,
  outcome: string,
  payloadSha256: string,
  detail?: string,
): Promise<ApplyWebhookResult> {
  await logDelivery({
    provider,
    channel: "webhook",
    eventId,
    outcome,
    payloadSha256,
    detail,
  });
  return { httpStatus: 200, outcome };
}

function incomingOf(
  provider: Provider,
  eventId: string,
  payloadSha256: string,
  event: NormalisedEvent,
): IncomingEvent {
  return { provider, eventId, payloadSha256, event };
}

export async function applySignedWebhook(input: {
  provider: Provider;
  eventId: string | null;
  body: string;
  payload: unknown;
  now: Date;
}): Promise<ApplyWebhookResult> {
  const { provider, eventId, body, payload, now } = input;
  const payloadSha256 = sha256(body);
  if (eventId === null || eventId === "") {
    return note(
      provider,
      eventId,
      "malformed",
      payloadSha256,
      "missing_event_id",
    );
  }

  if (provider === "lithic") {
    const normalised = normalizeLithicWebhook(payload);
    if (!normalised.ok) {
      return note(
        provider,
        eventId,
        normalised.reason,
        payloadSha256,
        normalised.reason,
      );
    }
    const mapped = await businessIdForLithicCard(normalised.cardToken);
    if (mapped === null) {
      return note(
        provider,
        eventId,
        "unmapped_business",
        payloadSha256,
        normalised.cardToken,
      );
    }
    const event: NormalisedEvent =
      normalised.draft.type === "card_expiry"
        ? {
            type: "card_expiry",
            businessId: mapped.businessId,
            authorizationToken: normalised.draft.authorizationToken,
            occurredAt: normalised.draft.occurredAt,
          }
        : {
            ...normalised.draft,
            businessId: mapped.businessId,
            cardId: mapped.cardId,
          };
    if (await dropWebhookOutsideTx(mapped.businessId)) {
      return note(
        provider,
        eventId,
        "dropped_by_fault",
        payloadSha256,
        droppedDetail(mapped.businessId, provider, payloadSha256, event),
      );
    }
    const process = await processEvent(
      incomingOf(provider, eventId, payloadSha256, event),
      now,
      deliveryLogger(provider, eventId, payloadSha256),
    );
    if (process.status === "business_not_found") {
      return note(
        provider,
        eventId,
        "unmapped_business",
        payloadSha256,
        "business_not_found",
      );
    }
    return {
      httpStatus: 200,
      outcome: LOGGED_OUTCOME[process.status],
      process,
    };
  }

  let increasePayload = payload;
  try {
    increasePayload = await resolveIncreaseWebhookPayload(payload);
  } catch {
    return note(
      provider,
      eventId,
      "malformed",
      payloadSha256,
      "increase_resolve_failed",
    );
  }
  const normalised = normalizeIncreaseWebhook(increasePayload);
  if (!normalised.ok) {
    return note(
      provider,
      eventId,
      normalised.reason,
      payloadSha256,
      normalised.reason,
    );
  }
  const businessId = await businessIdForIncreaseAccount(normalised.accountId);
  if (businessId === null) {
    return note(
      provider,
      eventId,
      "unmapped_business",
      payloadSha256,
      normalised.accountId,
    );
  }
  const event: NormalisedEvent = { ...normalised.draft, businessId };
  if (await dropWebhookOutsideTx(businessId)) {
    return note(
      provider,
      eventId,
      "dropped_by_fault",
      payloadSha256,
      droppedDetail(businessId, provider, payloadSha256, event),
    );
  }
  const process = await processEvent(
    incomingOf(provider, eventId, payloadSha256, event),
    now,
    deliveryLogger(provider, eventId, payloadSha256),
  );
  if (process.status === "business_not_found") {
    return note(
      provider,
      eventId,
      "unmapped_business",
      payloadSha256,
      "business_not_found",
    );
  }
  return { httpStatus: 200, outcome: LOGGED_OUTCOME[process.status], process };
}
