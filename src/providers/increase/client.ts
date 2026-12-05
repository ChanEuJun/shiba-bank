import { z } from "zod";
import type { DepositInstructions } from "@/db/open-business";
import { env } from "@/env";

const SANDBOX = "https://sandbox.increase.com";
const PRODUCTION = "https://api.increase.com";

function baseUrl(): string {
  const value = process.env.INCREASE_ENV?.trim().toLowerCase();
  return value === "production" ? PRODUCTION : SANDBOX;
}

function apiKey(): string {
  const key = env().INCREASE_API_KEY;
  if (key === undefined) {
    throw new Error("INCREASE_API_KEY is not set");
  }
  return key;
}

export async function fetchIncreaseJson(
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  const response = await fetch(`${baseUrl()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`Increase ${method} ${path} returned non-JSON`);
    }
  }
  if (!response.ok) {
    throw new Error(
      `Increase ${method} ${path} failed with ${response.status}`,
    );
  }
  return parsed;
}

async function call(
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  return fetchIncreaseJson(method, path, body);
}

const accountSchema = z.object({ id: z.string().min(1) });

const accountNumberSchema = z.object({
  id: z.string().min(1),
  account_id: z.string().min(1),
  routing_number: z.string().min(1),
  account_number: z.string().min(4),
});

const achTransferSchema = z.object({
  id: z.string().min(1),
  account_id: z.string().min(1),
  amount: z.number().int(),
  status: z.string().min(1),
});

const inboundSchema = z.object({
  id: z.string().min(1),
  status: z.string().optional(),
  amount: z.number().int().optional(),
});

function lastFour(accountNumber: string): string {
  return accountNumber.slice(-4);
}

export async function createIncreaseAccount(
  _businessId: string,
  name: string,
): Promise<DepositInstructions> {
  const account = accountSchema.parse(
    await call("POST", "/accounts", { name }),
  );
  const number = accountNumberSchema.parse(
    await call("POST", "/account_numbers", {
      account_id: account.id,
      name: `${name} inbound`,
    }),
  );
  return {
    accountId: account.id,
    routingNumber: number.routing_number,
    accountNumberLastFour: lastFour(number.account_number),
    accountNumberId: number.id,
  };
}

export async function fetchAccountNumber(
  accountNumberId: string,
): Promise<{ accountNumber: string; routingNumber: string } | null> {
  if (env().INCREASE_API_KEY === undefined) {
    return null;
  }
  const number = accountNumberSchema.parse(
    await call("GET", `/account_numbers/${accountNumberId}`),
  );
  return {
    accountNumber: number.account_number,
    routingNumber: number.routing_number,
  };
}

export async function fetchAccountNumberForAccount(accountId: string): Promise<{
  accountNumberId: string;
  accountNumber: string;
  routingNumber: string;
  lastFour: string;
} | null> {
  if (env().INCREASE_API_KEY === undefined) {
    return null;
  }
  const list = z
    .object({
      data: z.array(accountNumberSchema),
    })
    .parse(await call("GET", `/account_numbers?account_id=${accountId}`));
  const first = list.data[0];
  if (first === undefined) {
    return null;
  }
  return {
    accountNumberId: first.id,
    accountNumber: first.account_number,
    routingNumber: first.routing_number,
    lastFour: lastFour(first.account_number),
  };
}

export async function simulateInboundAchCredit(input: {
  accountNumberId: string;
  amountCents: number;
}): Promise<{ id: string }> {
  const body = inboundSchema.parse(
    await call("POST", "/simulations/inbound_ach_transfers", {
      account_number_id: input.accountNumberId,
      amount: input.amountCents,
    }),
  );
  return { id: body.id };
}

export async function createFundingPull(input: {
  accountId: string;
  amountCents: number;
  routingNumber: string;
  accountNumber: string;
}): Promise<{ id: string; status: string }> {
  const transfer = achTransferSchema.parse(
    await call("POST", "/ach_transfers", {
      account_id: input.accountId,
      amount: -input.amountCents,
      routing_number: input.routingNumber,
      account_number: input.accountNumber,
      company_name: "Shiba Funding",
      individual_name: "Funding Account",
      company_entry_description: "FUNDING",
      standard_entry_class_code: "corporate_credit_or_debit",
    }),
  );
  return { id: transfer.id, status: transfer.status };
}

export async function createOutboundCredit(input: {
  accountId: string;
  amountCents: number;
  routingNumber: string;
  accountNumber: string;
  individualName: string;
  idempotencyKey: string;
}): Promise<{ id: string; status: string }> {
  const response = await fetch(`${baseUrl()}/ach_transfers`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
      "Idempotency-Key": input.idempotencyKey,
    },
    body: JSON.stringify({
      account_id: input.accountId,
      amount: input.amountCents,
      routing_number: input.routingNumber,
      account_number: input.accountNumber,
      company_name: "Shiba Bank",
      individual_name: input.individualName,
      company_entry_description: "PAYMENT",
      standard_entry_class_code: "corporate_credit_or_debit",
    }),
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Increase POST /ach_transfers returned non-JSON");
    }
  }
  if (!response.ok) {
    throw new Error(
      `Increase POST /ach_transfers failed with ${response.status}`,
    );
  }
  const transfer = achTransferSchema.parse(parsed);
  return { id: transfer.id, status: transfer.status };
}

export async function simulateAchTransfer(
  transferId: string,
  action: "submit" | "settle" | "return",
  body?: { reason: string },
): Promise<void> {
  try {
    await call(
      "POST",
      `/simulations/ach_transfers/${transferId}/${action}`,
      body,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (action === "submit" && /\b409\b/.test(message)) {
      return;
    }
    throw error;
  }
}
