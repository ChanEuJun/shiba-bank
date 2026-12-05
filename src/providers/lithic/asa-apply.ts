import type { IncomingEvent } from "@/core/events";
import {
  type AsaProcessOutcome,
  type DeliveryLogger,
  processCardAuthIfAvailable,
} from "@/db/pipeline";
import { businessIdForLithicCard } from "@/db/provider-resolve";
import type { AsaDecision } from "./asa-decide";
import type { AsaRequest } from "./asa-parse";

export type AsaApplyResult = {
  decision: AsaDecision;
  process?: AsaProcessOutcome;
};

function asaEventId(token: string, webhookId: string | null): string {
  return webhookId !== null && webhookId !== "" ? webhookId : `asa:${token}`;
}

function asaDelivery(eventId: string, payloadSha256: string): DeliveryLogger {
  return async (c, status) => {
    const outcome =
      status === "applied"
        ? "accepted"
        : status === "duplicate"
          ? "duplicate"
          : status === "conflict"
            ? "conflict"
            : status === "stale"
              ? "stale"
              : status === "parked"
                ? "parked"
                : status;
    await c.query(
      `INSERT INTO webhook_deliveries
         (provider, channel, event_id, outcome, payload_sha256, detail)
       VALUES ('lithic', 'asa', $1, $2, $3, $4)`,
      [eventId, outcome, payloadSha256, status],
    );
  };
}

export async function applyAsaRequest(input: {
  request: AsaRequest;
  payloadSha256: string;
  webhookId: string | null;
  now: Date;
}): Promise<AsaApplyResult> {
  const mapped = await businessIdForLithicCard(input.request.cardToken);
  if (mapped === null) {
    return { decision: { result: "DECLINED", reason: "unknown_card" } };
  }
  const eventId = asaEventId(input.request.token, input.webhookId);
  const incoming: IncomingEvent = {
    provider: "lithic",
    eventId,
    payloadSha256: input.payloadSha256,
    event: {
      type: "card_authorization",
      businessId: mapped.businessId,
      cardId: mapped.cardId,
      authorizationToken: input.request.token,
      merchantDescriptor: input.request.merchantDescriptor,
      amount: input.request.amount,
      occurredAt:
        input.request.occurredAt.getTime() === 0
          ? input.now
          : input.request.occurredAt,
    },
  };
  const process = await processCardAuthIfAvailable(
    incoming,
    input.now,
    asaDelivery(eventId, input.payloadSha256),
  );
  if (process.status === "insufficient") {
    return {
      decision: { result: "DECLINED", reason: "insufficient" },
      process,
    };
  }
  if (process.status === "business_not_found") {
    return {
      decision: { result: "DECLINED", reason: "unknown_card" },
      process,
    };
  }
  return {
    decision: { result: "APPROVED", reason: "ok" },
    process,
  };
}
