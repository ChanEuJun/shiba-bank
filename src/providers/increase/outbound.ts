import type { Cents } from "@/core/money";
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
