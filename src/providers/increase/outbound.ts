import type { Cents } from "@/core/money";
import {
  type DeliveryLogger,
  type ProcessOutcome,
  processEvent,
} from "@/db/pipeline";
import { fakeDelivery, fakeEventId } from "@/providers/fake/events";
import {
  createOutboundCredit as createOutboundCreditLive,
  simulateAchTransfer,
} from "./client";

export async function createOutboundCredit(input: {
  accountId: string;
  amountCents: Cents;
  routingNumber: string;
  accountNumber: string;
  individualName: string;
  idempotencyKey: string;
}): Promise<{ id: string; status: string }> {
  return createOutboundCreditLive({
    accountId: input.accountId,
    amountCents: Number(input.amountCents),
    routingNumber: input.routingNumber,
    accountNumber: input.accountNumber,
    individualName: input.individualName,
    idempotencyKey: input.idempotencyKey,
  });
}

export async function submitOutboundCredit(transferId: string): Promise<void> {
  await simulateAchTransfer(transferId, "submit");
}

export async function applyOutboundSubmittedLocal(input: {
  businessId: string;
  providerTransferId: string;
  amountCents: Cents;
  occurredAt?: Date;
}): Promise<ProcessOutcome> {
  const occurredAt = input.occurredAt ?? new Date();
  const eventId = fakeEventId();
  const delivery = fakeDelivery(eventId, {
    type: "outbound_submitted",
    businessId: input.businessId,
    providerTransferId: input.providerTransferId,
    amount: input.amountCents,
    occurredAt,
  });
  const logger: DeliveryLogger = async (c, status) => {
    await c.query(
      `INSERT INTO webhook_deliveries
         (provider, channel, event_id, outcome, payload_sha256, detail, received_at)
       VALUES ('increase', 'simulate', $1, $2, $3, $4, $5)`,
      [eventId, status, delivery.payloadSha256, status, occurredAt],
    );
  };
  return processEvent(delivery, occurredAt, logger);
}

export async function settleOutboundCredit(transferId: string): Promise<void> {
  await simulateAchTransfer(transferId, "settle");
}

export async function returnOutboundCredit(
  transferId: string,
  reason = "account_closed",
): Promise<void> {
  await simulateAchTransfer(transferId, "return", { reason });
}

export async function advanceOutboundCredit(
  transferId: string,
  steps: readonly ("submit" | "settle" | "return")[],
): Promise<void> {
  for (const step of steps) {
    if (step === "return") {
      await returnOutboundCredit(transferId);
    } else if (step === "submit") {
      await submitOutboundCredit(transferId);
    } else {
      await settleOutboundCredit(transferId);
    }
  }
}
