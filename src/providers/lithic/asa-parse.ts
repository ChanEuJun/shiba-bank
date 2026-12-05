import { z } from "zod";
import type { Cents } from "@/core/money";

const amountPart = z.object({
  amount: z.number().int(),
});

const asaBody = z.object({
  token: z.string().min(1),
  amount: z.number().int().optional(),
  authorization_amount: z.number().int().optional(),
  created: z.string().optional(),
  merchant: z
    .object({
      descriptor: z.string().optional(),
    })
    .optional(),
  card: z.object({
    token: z.string().min(1),
  }),
  amounts: z
    .object({
      hold: amountPart.optional(),
      cardholder: amountPart.optional(),
    })
    .optional(),
});

export type AsaRequest = {
  token: string;
  cardToken: string;
  amount: Cents;
  merchantDescriptor: string;
  occurredAt: Date;
};

export type AsaParseResult =
  | { ok: true; request: AsaRequest }
  | { ok: false; reason: "malformed" };

function asCents(amount: number): Cents | null {
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  return BigInt(amount);
}

function pickAmount(body: z.infer<typeof asaBody>): number | null {
  const hold = body.amounts?.hold?.amount;
  if (hold !== undefined) return hold;
  const cardholder = body.amounts?.cardholder?.amount;
  if (cardholder !== undefined) return cardholder;
  if (body.authorization_amount !== undefined) return body.authorization_amount;
  if (body.amount !== undefined) return body.amount;
  return null;
}

export function parseAsaRequest(payload: unknown): AsaParseResult {
  const parsed = asaBody.safeParse(payload);
  if (!parsed.success) return { ok: false, reason: "malformed" };
  const rawAmount = pickAmount(parsed.data);
  if (rawAmount === null) return { ok: false, reason: "malformed" };
  const amount = asCents(rawAmount);
  if (amount === null) return { ok: false, reason: "malformed" };
  let occurredAt: Date;
  if (parsed.data.created === undefined) {
    occurredAt = new Date(0);
  } else {
    occurredAt = new Date(parsed.data.created);
    if (Number.isNaN(occurredAt.getTime())) {
      return { ok: false, reason: "malformed" };
    }
  }
  return {
    ok: true,
    request: {
      token: parsed.data.token,
      cardToken: parsed.data.card.token,
      amount,
      merchantDescriptor: parsed.data.merchant?.descriptor ?? "merchant",
      occurredAt,
    },
  };
}
