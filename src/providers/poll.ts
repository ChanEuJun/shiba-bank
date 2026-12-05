import { z } from "zod";
import type { IncomingEvent } from "@/core/events";
import { processEvent } from "@/db/pipeline";
import {
  businessIdForIncreaseAccount,
  businessIdForLithicCard,
} from "@/db/provider-resolve";
import { logDelivery, type Provider, sha256 } from "@/providers/inbound";
import { fetchIncreaseJson } from "@/providers/increase/client";
import { normalizeIncreaseWebhook } from "@/providers/increase/normalize";
import { resolveIncreaseWebhookPayload } from "@/providers/increase/resolve-webhook";
import { lithicRequest } from "@/providers/lithic/client";
import { normalizeLithicWebhook } from "@/providers/lithic/normalize";

export type PollResult = {
  provider: Provider;
  examined: number;
  applied: number;
  duplicate: number;
  other: number;
};

const increaseListSchema = z.object({
  data: z.array(z.unknown()),
});

const lithicListSchema = z.object({
  data: z.array(z.unknown()),
});

function eventIdOf(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  if ("id" in payload && typeof payload.id === "string") {
    return payload.id;
  }
  if ("token" in payload && typeof payload.token === "string") {
    return payload.token;
  }
  if ("event_id" in payload && typeof payload.event_id === "string") {
    return payload.event_id;
  }
  return null;
}

async function applyPolled(
  provider: Provider,
  eventId: string,
  payload: unknown,
  now: Date,
): Promise<"applied" | "duplicate" | "other"> {
  const body = JSON.stringify(payload);
  const payloadSha256 = sha256(body);
  const incoming: IncomingEvent | null =
    provider === "lithic"
      ? await lithicIncoming(eventId, payloadSha256, payload)
      : await increaseIncoming(eventId, payloadSha256, payload);
  if (incoming === null) {
    await logDelivery({
      provider,
      channel: "poll",
      eventId,
      outcome: "ignored_unknown",
      payloadSha256,
    });
    return "other";
  }
  const outcome = await processEvent(incoming, now, async (c, status) => {
    await c.query(
      `INSERT INTO webhook_deliveries
         (provider, channel, event_id, outcome, payload_sha256, detail)
       VALUES ($1, 'poll', $2, $3, $4, $5)`,
      [
        provider,
        eventId,
        status === "applied" ? "accepted" : status,
        payloadSha256,
        status,
      ],
    );
  });
  if (outcome.status === "applied") {
    return "applied";
  }
  if (outcome.status === "duplicate") {
    return "duplicate";
  }
  return "other";
}

async function lithicIncoming(
  eventId: string,
  payloadSha256: string,
  payload: unknown,
): Promise<IncomingEvent | null> {
  const normalised = normalizeLithicWebhook(payload);
  if (!normalised.ok) {
    return null;
  }
  const mapped = await businessIdForLithicCard(normalised.cardToken);
  if (mapped === null) {
    return null;
  }
  const event =
    normalised.draft.type === "card_expiry"
      ? {
          type: "card_expiry" as const,
          businessId: mapped.businessId,
          authorizationToken: normalised.draft.authorizationToken,
          occurredAt: normalised.draft.occurredAt,
        }
      : {
          ...normalised.draft,
          businessId: mapped.businessId,
          cardId: mapped.cardId,
        };
  return {
    provider: "lithic",
    eventId,
    payloadSha256,
    event,
  };
}

async function increaseIncoming(
  eventId: string,
  payloadSha256: string,
  payload: unknown,
): Promise<IncomingEvent | null> {
  let resolved = payload;
  try {
    resolved = await resolveIncreaseWebhookPayload(payload);
  } catch {
    return null;
  }
  const normalised = normalizeIncreaseWebhook(resolved);
  if (!normalised.ok) {
    return null;
  }
  const businessId = await businessIdForIncreaseAccount(normalised.accountId);
  if (businessId === null) {
    return null;
  }
  return {
    provider: "increase",
    eventId,
    payloadSha256,
    event: { ...normalised.draft, businessId },
  };
}

export async function pollIncrease(now: Date): Promise<PollResult> {
  const parsed = increaseListSchema.parse(
    await fetchIncreaseJson("GET", "/events?limit=100"),
  );
  let applied = 0;
  let duplicate = 0;
  let other = 0;
  for (const item of parsed.data) {
    const eventId = eventIdOf(item);
    if (eventId === null) {
      other += 1;
      continue;
    }
    const result = await applyPolled("increase", eventId, item, now);
    if (result === "applied") applied += 1;
    else if (result === "duplicate") duplicate += 1;
    else other += 1;
  }
  return {
    provider: "increase",
    examined: parsed.data.length,
    applied,
    duplicate,
    other,
  };
}

export async function pollLithic(now: Date): Promise<PollResult> {
  const result = await lithicRequest("GET", "/v1/events?page_size=100");
  if (!result.ok) {
    return {
      provider: "lithic",
      examined: 0,
      applied: 0,
      duplicate: 0,
      other: 0,
    };
  }
  const parsed = lithicListSchema.parse(result.body);
  let applied = 0;
  let duplicate = 0;
  let other = 0;
  for (const item of parsed.data) {
    const eventId = eventIdOf(item);
    if (eventId === null) {
      other += 1;
      continue;
    }
    const status = await applyPolled("lithic", eventId, item, now);
    if (status === "applied") applied += 1;
    else if (status === "duplicate") duplicate += 1;
    else other += 1;
  }
  return {
    provider: "lithic",
    examined: parsed.data.length,
    applied,
    duplicate,
    other,
  };
}

export async function pollProviders(now: Date): Promise<PollResult[]> {
  const results: PollResult[] = [];
  try {
    results.push(await pollIncrease(now));
  } catch {
    results.push({
      provider: "increase",
      examined: 0,
      applied: 0,
      duplicate: 0,
      other: 0,
    });
  }
  try {
    results.push(await pollLithic(now));
  } catch {
    results.push({
      provider: "lithic",
      examined: 0,
      applied: 0,
      duplicate: 0,
      other: 0,
    });
  }
  return results;
}
