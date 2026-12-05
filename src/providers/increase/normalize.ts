import { z } from "zod";
import type { Cents } from "@/core/money";

const instant = z.string().transform((value, ctx) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    ctx.addIssue({ code: "custom", message: "invalid instant" });
    return z.NEVER;
  }
  return date;
});

const centsFromNumber = z
  .number()
  .int()
  .positive()
  .transform((n) => BigInt(n));

const inboundCredit = z.object({
  category: z.literal("transaction.created"),
  created_at: instant,
  associated_object_id: z.string().min(1).optional(),
  data: z
    .object({
      id: z.string().optional(),
      account_id: z.string().min(1),
      amount: centsFromNumber,
      source: z
        .object({
          category: z.string().optional(),
          type: z.string().optional(),
        })
        .partial()
        .optional(),
    })
    .optional(),
  account_id: z.string().min(1).optional(),
  amount: centsFromNumber.optional(),
});

export type IncreaseCreditDraft = {
  type: "credit_received";
  amount: Cents;
  occurredAt: Date;
};

export type IncreaseNormalizeOk = {
  ok: true;
  accountId: string;
  draft: IncreaseCreditDraft;
};

export type IncreaseNormalizeErr = {
  ok: false;
  reason: "malformed" | "ignored_unknown";
};

export type IncreaseNormalizeResult =
  | IncreaseNormalizeOk
  | IncreaseNormalizeErr;

function isInboundSource(source: {
  category?: string;
  type?: string;
}): boolean {
  const label = `${source.category ?? ""} ${source.type ?? ""}`.toLowerCase();
  return label.includes("inbound_ach") || label.includes("inbound ach");
}

export function normalizeIncreaseWebhook(
  payload: unknown,
): IncreaseNormalizeResult {
  const parsed = inboundCredit.safeParse(payload);
  if (!parsed.success) {
    const category =
      typeof payload === "object" &&
      payload !== null &&
      "category" in payload &&
      typeof payload.category === "string"
        ? payload.category
        : null;
    if (category === null) return { ok: false, reason: "malformed" };
    if (
      category.startsWith("inbound_ach_transfer.") ||
      category === "transaction.created"
    ) {
      return { ok: false, reason: "malformed" };
    }
    return { ok: false, reason: "ignored_unknown" };
  }
  const body = parsed.data;
  const data = body.data;
  const amount = data?.amount ?? body.amount;
  const accountId = data?.account_id ?? body.account_id;
  if (amount === undefined || accountId === undefined) {
    return { ok: false, reason: "malformed" };
  }
  if (data?.source !== undefined && !isInboundSource(data.source)) {
    return { ok: false, reason: "ignored_unknown" };
  }
  return {
    ok: true,
    accountId,
    draft: {
      type: "credit_received",
      amount,
      occurredAt: body.created_at,
    },
  };
}
