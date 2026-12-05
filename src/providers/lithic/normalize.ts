import { z } from "zod";
import type { Cents } from "@/core/money";

const lithicEvent = z.object({
  type: z.string(),
  amount: z.number().int(),
  created: z.string().optional(),
  created_at: z.string().optional(),
});

const lithicCardBody = z.object({
  token: z.string().min(1),
  card_token: z.string().min(1),
  merchant: z
    .object({
      descriptor: z.string().optional(),
      merchant_descriptor: z.string().optional(),
    })
    .partial()
    .optional(),
  created: z.string().optional(),
  created_at: z.string().optional(),
  events: z.array(lithicEvent).min(1),
});

const wrapped = z.object({
  event_type: z.string(),
  payload: lithicCardBody.optional(),
  card_transaction: lithicCardBody.optional(),
});

export type LithicCardDraft =
  | {
      type: "card_authorization" | "card_clearing" | "card_reversal";
      authorizationToken: string;
      merchantDescriptor: string;
      amount: Cents;
      occurredAt: Date;
    }
  | {
      type: "card_expiry";
      authorizationToken: string;
      occurredAt: Date;
    };

export type LithicNormalizeOk = {
  ok: true;
  cardToken: string;
  draft: LithicCardDraft;
};

export type LithicNormalizeErr = {
  ok: false;
  reason: "malformed" | "ignored_unknown";
};

export type LithicNormalizeResult = LithicNormalizeOk | LithicNormalizeErr;

function asCents(amount: number): Cents | null {
  const absolute = Math.abs(amount);
  if (!Number.isSafeInteger(absolute) || absolute <= 0) return null;
  return BigInt(absolute);
}

function occurredAt(
  event: z.infer<typeof lithicEvent>,
  body: z.infer<typeof lithicCardBody>,
): Date | null {
  const raw =
    event.created ?? event.created_at ?? body.created ?? body.created_at;
  if (raw === undefined) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function descriptor(body: z.infer<typeof lithicCardBody>): string {
  return (
    body.merchant?.descriptor ??
    body.merchant?.merchant_descriptor ??
    "merchant"
  );
}

function unwrap(payload: unknown): z.infer<typeof lithicCardBody> | null {
  const direct = lithicCardBody.safeParse(payload);
  if (direct.success) return direct.data;
  const outer = wrapped.safeParse(payload);
  if (!outer.success) return null;
  return outer.data.payload ?? outer.data.card_transaction ?? null;
}

export function normalizeLithicWebhook(
  payload: unknown,
): LithicNormalizeResult {
  const body = unwrap(payload);
  if (body === null) return { ok: false, reason: "malformed" };
  const latest = body.events[body.events.length - 1];
  if (latest === undefined) return { ok: false, reason: "malformed" };
  const amount = asCents(latest.amount);
  const at = occurredAt(latest, body);
  if (amount === null || at === null) return { ok: false, reason: "malformed" };
  const shared = {
    authorizationToken: body.token,
    merchantDescriptor: descriptor(body),
    amount,
    occurredAt: at,
  };
  switch (latest.type) {
    case "AUTHORIZATION":
      return {
        ok: true,
        cardToken: body.card_token,
        draft: { type: "card_authorization", ...shared },
      };
    case "CLEARING":
      return {
        ok: true,
        cardToken: body.card_token,
        draft: { type: "card_clearing", ...shared },
      };
    case "RETURN":
      return {
        ok: true,
        cardToken: body.card_token,
        draft: { type: "card_reversal", ...shared },
      };
    case "AUTHORIZATION_REVERSAL":
      return {
        ok: true,
        cardToken: body.card_token,
        draft: {
          type: "card_expiry",
          authorizationToken: body.token,
          occurredAt: at,
        },
      };
    default:
      return { ok: false, reason: "ignored_unknown" };
  }
}
