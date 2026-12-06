import type { Cents } from "@/core/money";
import { pool } from "@/db/client";
import { recordFakeEmission } from "@/db/fake-provider";
import {
  type DeliveryLogger,
  type ProcessOutcome,
  processEvent,
} from "@/db/pipeline";
import { fakeDelivery, fakeEventId } from "@/providers/fake/events";
import {
  createFundingPull,
  simulateAchTransfer,
  simulateInboundAchCredit,
} from "./client";

export async function recordLocalFundingPull(input: {
  businessId: string;
  externalAccountId: string;
  providerTransferId: string;
  amount: Cents;
  state?: "created" | "submitted";
}): Promise<string> {
  const { rows } = await pool().query<{ id: string }>(
    `INSERT INTO ach_transfers
       (business_id, external_account_id, direction, amount, state, provider_transfer_id)
     VALUES ($1, $2, 'funding_pull', $3, $4, $5)
     RETURNING id::text AS id`,
    [
      input.businessId,
      input.externalAccountId,
      input.amount.toString(),
      input.state ?? "created",
      input.providerTransferId,
    ],
  );
  return rows[0]?.id ?? "";
}

async function applyLocal(
  businessId: string,
  event: {
    type:
      | "credit_received"
      | "pull_settled"
      | "pull_returned"
      | "outbound_submitted"
      | "outbound_settled"
      | "outbound_returned";
    amount: Cents;
    occurredAt: Date;
    providerTransferId?: string;
  },
  now: Date,
): Promise<ProcessOutcome> {
  const eventId = fakeEventId();
  const normalised =
    event.type === "credit_received"
      ? {
          type: "credit_received" as const,
          businessId,
          occurredAt: event.occurredAt,
          amount: event.amount,
        }
      : {
          type: event.type,
          businessId,
          occurredAt: event.occurredAt,
          amount: event.amount,
          providerTransferId: event.providerTransferId ?? "",
        };
  const delivery = fakeDelivery(eventId, normalised);
  await recordFakeEmission({ businessId, eventId, event: normalised });
  const logger: DeliveryLogger = async (c, status) => {
    await c.query(
      `INSERT INTO webhook_deliveries
         (provider, channel, event_id, outcome, payload_sha256, detail, received_at)
       VALUES ('increase', 'simulate', $1, $2, $3, $4, $5)`,
      [eventId, status, delivery.payloadSha256, status, now],
    );
  };
  return processEvent(delivery, now, logger);
}

export async function applyInboundCreditLocal(input: {
  businessId: string;
  amount: Cents;
  occurredAt: Date;
}): Promise<ProcessOutcome> {
  return applyLocal(
    input.businessId,
    {
      type: "credit_received",
      amount: input.amount,
      occurredAt: input.occurredAt,
    },
    input.occurredAt,
  );
}

export async function applyFundingPullSettledLocal(input: {
  businessId: string;
  providerTransferId: string;
  amount: Cents;
  occurredAt: Date;
}): Promise<ProcessOutcome> {
  return applyLocal(
    input.businessId,
    {
      type: "pull_settled",
      amount: input.amount,
      occurredAt: input.occurredAt,
      providerTransferId: input.providerTransferId,
    },
    input.occurredAt,
  );
}

export async function applyOutboundLocal(input: {
  businessId: string;
  providerTransferId: string;
  amount: Cents;
  occurredAt: Date;
  type: "outbound_submitted" | "outbound_settled" | "outbound_returned";
}): Promise<ProcessOutcome> {
  return applyLocal(
    input.businessId,
    {
      type: input.type,
      amount: input.amount,
      occurredAt: input.occurredAt,
      providerTransferId: input.providerTransferId,
    },
    input.occurredAt,
  );
}

export async function simulateLiveInboundCredit(input: {
  accountNumberId: string;
  amountCents: number;
}): Promise<{ id: string }> {
  return simulateInboundAchCredit(input);
}

export async function simulateLiveFundingPull(input: {
  accountId: string;
  amountCents: number;
  routingNumber: string;
  accountNumber: string;
  settle?: boolean;
  returnAfterSettle?: boolean;
}): Promise<{ id: string }> {
  const created = await createFundingPull({
    accountId: input.accountId,
    amountCents: input.amountCents,
    routingNumber: input.routingNumber,
    accountNumber: input.accountNumber,
  });
  await simulateAchTransfer(created.id, "submit");
  if (input.settle === true) {
    await simulateAchTransfer(created.id, "settle");
  }
  if (input.returnAfterSettle === true) {
    await simulateAchTransfer(created.id, "return", {
      reason: "insufficient_fund",
    });
  }
  return { id: created.id };
}
