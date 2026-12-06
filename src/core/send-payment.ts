import { createHash } from "node:crypto";
import { type Cents, parseUsd } from "@/core/money";

export const IDEMPOTENCY_SCOPE = "owner_send_payment" as const;

export type PayeeInput = {
  name: string;
  routingNumber: string;
  accountNumber: string;
};

export type SendPaymentRequest = {
  amountCents: Cents;
  payee: PayeeInput;
};

export type IdempotencyRecord = {
  key: string;
  scope: typeof IDEMPOTENCY_SCOPE;
  businessId: string;
  requestHash: string;
  responseStatus: number;
  responseBody: unknown;
  createdAt: Date;
};

export type SendPaymentSuccess = {
  transferId: string;
  providerTransferId: string;
  amountCents: string;
  payeeName: string;
  state: "created" | "submitted";
};

export type ParsedSendPayment =
  | { ok: true; request: SendPaymentRequest }
  | {
      ok: false;
      reason: "invalid_amount" | "invalid_payee" | "invalid_routing";
    };

function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

export function parseSendPayment(raw: {
  amountCents: unknown;
  payeeName: unknown;
  routingNumber: unknown;
  accountNumber: unknown;
}): ParsedSendPayment {
  const amountRaw =
    typeof raw.amountCents === "string" || typeof raw.amountCents === "number"
      ? String(raw.amountCents).trim()
      : "";
  if (!/^[1-9][0-9]*$/.test(amountRaw)) {
    return { ok: false, reason: "invalid_amount" };
  }
  const amountCents = BigInt(amountRaw);
  const name = typeof raw.payeeName === "string" ? raw.payeeName.trim() : "";
  const routing = digitsOnly(
    typeof raw.routingNumber === "string" ? raw.routingNumber : "",
  );
  const account = digitsOnly(
    typeof raw.accountNumber === "string" ? raw.accountNumber : "",
  );
  if (name.length === 0 || account.length < 4) {
    return { ok: false, reason: "invalid_payee" };
  }
  if (routing.length !== 9) {
    return { ok: false, reason: "invalid_routing" };
  }
  return {
    ok: true,
    request: {
      amountCents,
      payee: {
        name,
        routingNumber: routing,
        accountNumber: account,
      },
    },
  };
}

export function requestHashOf(request: SendPaymentRequest): string {
  const canonical = JSON.stringify({
    amountCents: request.amountCents.toString(),
    payee: {
      name: request.payee.name,
      routingNumber: request.payee.routingNumber,
      accountNumber: request.payee.accountNumber,
    },
  });
  return createHash("sha256").update(canonical).digest("hex");
}

export function lastFour(accountNumber: string): string {
  return accountNumber.slice(-4);
}

export function amountCentsFromForm(fields: {
  dollars: string;
  cents: string;
}): string {
  if (fields.dollars.trim().length === 0) {
    return fields.cents;
  }
  const parsed = parseUsd(fields.dollars);
  return parsed.ok ? parsed.cents.toString() : "";
}
