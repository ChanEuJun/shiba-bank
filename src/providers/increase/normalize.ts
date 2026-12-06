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

const achTransferUpdated = z.object({
  category: z.literal("ach_transfer.updated"),
  created_at: instant,
  data: z.object({
    id: z.string().min(1),
    account_id: z.string().min(1),
    amount: z.number().int(),
    status: z.string().min(1),
    settlement: z
      .object({
        settled_at: instant.optional(),
      })
      .nullable()
      .optional(),
  }),
});

export type IncreaseCreditDraft = {
  type: "credit_received";
  amount: Cents;
  occurredAt: Date;
  providerRecordId?: string;
};

export type IncreasePullDraft = {
  type: "pull_settled" | "pull_returned";
  providerTransferId: string;
  amount: Cents;
  occurredAt: Date;
};

export type IncreaseOutboundDraft = {
  type: "outbound_submitted" | "outbound_settled" | "outbound_returned";
  providerTransferId: string;
  amount: Cents;
  occurredAt: Date;
};

export type IncreaseDraft =
  | IncreaseCreditDraft
  | IncreasePullDraft
  | IncreaseOutboundDraft;

export type IncreaseNormalizeOk = {
  ok: true;
  accountId: string;
  draft: IncreaseDraft;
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

function normalizeInbound(payload: unknown): IncreaseNormalizeResult | null {
  const parsed = inboundCredit.safeParse(payload);
  if (!parsed.success) {
    return null;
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
  const providerRecordId = data?.id ?? body.associated_object_id;
  return {
    ok: true,
    accountId,
    draft: {
      type: "credit_received",
      amount,
      occurredAt: body.created_at,
      ...(providerRecordId === undefined ? {} : { providerRecordId }),
    },
  };
}

function normalizePull(payload: unknown): IncreaseNormalizeResult | null {
  const parsed = achTransferUpdated.safeParse(payload);
  if (!parsed.success) {
    return null;
  }
  const body = parsed.data;
  if (body.data.amount >= 0) {
    return null;
  }
  const amount = BigInt(-body.data.amount);
  if (amount <= 0n) {
    return { ok: false, reason: "malformed" };
  }
  if (body.data.status === "returned") {
    return {
      ok: true,
      accountId: body.data.account_id,
      draft: {
        type: "pull_returned",
        providerTransferId: body.data.id,
        amount,
        occurredAt: body.created_at,
      },
    };
  }
  if (body.data.settlement == null) {
    return { ok: false, reason: "ignored_unknown" };
  }
  return {
    ok: true,
    accountId: body.data.account_id,
    draft: {
      type: "pull_settled",
      providerTransferId: body.data.id,
      amount,
      occurredAt: body.data.settlement.settled_at ?? body.created_at,
    },
  };
}

function normalizeOutbound(payload: unknown): IncreaseNormalizeResult | null {
  const parsed = achTransferUpdated.safeParse(payload);
  if (!parsed.success) {
    return null;
  }
  const body = parsed.data;
  if (body.data.amount <= 0) {
    return null;
  }
  const amount = BigInt(body.data.amount);
  if (body.data.status === "returned") {
    return {
      ok: true,
      accountId: body.data.account_id,
      draft: {
        type: "outbound_returned",
        providerTransferId: body.data.id,
        amount,
        occurredAt: body.created_at,
      },
    };
  }
  if (body.data.settlement != null) {
    return {
      ok: true,
      accountId: body.data.account_id,
      draft: {
        type: "outbound_settled",
        providerTransferId: body.data.id,
        amount,
        occurredAt: body.data.settlement.settled_at ?? body.created_at,
      },
    };
  }
  if (body.data.status === "submitted") {
    return {
      ok: true,
      accountId: body.data.account_id,
      draft: {
        type: "outbound_submitted",
        providerTransferId: body.data.id,
        amount,
        occurredAt: body.created_at,
      },
    };
  }
  return { ok: false, reason: "ignored_unknown" };
}

function categoryOf(payload: unknown): string | null {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "category" in payload &&
    typeof payload.category === "string"
  ) {
    return payload.category;
  }
  return null;
}

export function normalizeIncreaseWebhook(
  payload: unknown,
): IncreaseNormalizeResult {
  const inbound = normalizeInbound(payload);
  if (inbound !== null) {
    return inbound;
  }
  const pull = normalizePull(payload);
  if (pull !== null) {
    return pull;
  }
  const outbound = normalizeOutbound(payload);
  if (outbound !== null) {
    return outbound;
  }
  const category = categoryOf(payload);
  if (category === null) {
    return { ok: false, reason: "malformed" };
  }
  if (
    category.startsWith("inbound_ach_transfer.") ||
    category === "account.created" ||
    category === "account_number.created" ||
    category.startsWith("pending_transaction.")
  ) {
    return { ok: false, reason: "ignored_unknown" };
  }
  if (
    category === "transaction.created" ||
    category.startsWith("ach_transfer.")
  ) {
    return { ok: false, reason: "malformed" };
  }
  return { ok: false, reason: "ignored_unknown" };
}
