import { z } from "zod";
import { type NormalisedEvent, parentKey } from "@/core/events";

const cents = z
  .string()
  .regex(/^[0-9]+$/)
  .transform((value) => BigInt(value));
const instant = z.iso.datetime().transform((value) => new Date(value));

const base = { businessId: z.string(), occurredAt: instant };

const cardFields = {
  ...base,
  authorizationToken: z.string(),
  cardId: z.string(),
  merchantDescriptor: z.string(),
  amount: cents,
};

const transferFields = {
  ...base,
  providerTransferId: z.string(),
  amount: cents,
};

const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("card_authorization"), ...cardFields }),
  z.object({ type: z.literal("card_clearing"), ...cardFields }),
  z.object({ type: z.literal("card_reversal"), ...cardFields }),
  z.object({
    type: z.literal("card_expiry"),
    ...base,
    authorizationToken: z.string(),
  }),
  z.object({
    type: z.literal("credit_received"),
    ...base,
    amount: cents,
    providerRecordId: z.string().min(1).optional(),
  }),
  z.object({ type: z.literal("pull_settled"), ...transferFields }),
  z.object({ type: z.literal("pull_returned"), ...transferFields }),
  z.object({ type: z.literal("outbound_submitted"), ...transferFields }),
  z.object({ type: z.literal("outbound_settled"), ...transferFields }),
  z.object({ type: z.literal("outbound_returned"), ...transferFields }),
]);

export function encodeEvent(event: NormalisedEvent): Record<string, unknown> {
  const fields: Record<string, unknown> = { key: parentKey(event) };
  for (const [name, value] of Object.entries(event)) {
    fields[name] =
      typeof value === "bigint"
        ? value.toString()
        : value instanceof Date
          ? value.toISOString()
          : value;
  }
  return fields;
}

export function decodeEvent(stored: unknown): NormalisedEvent {
  return eventSchema.parse(stored);
}
