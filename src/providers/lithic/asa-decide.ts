import type { Cents } from "@/core/money";

export type AsaDecision =
  | { result: "APPROVED"; reason: "ok" }
  | {
      result: "DECLINED";
      reason: "insufficient" | "unknown_card" | "malformed";
    };

export function decideAgainstAvailable(
  available: Cents,
  amount: Cents,
): AsaDecision {
  if (amount <= available) {
    return { result: "APPROVED", reason: "ok" };
  }
  return { result: "DECLINED", reason: "insufficient" };
}

export function lithicAsaResult(decision: AsaDecision): string {
  switch (decision.reason) {
    case "ok":
      return "APPROVED";
    case "insufficient":
      return "INSUFFICIENT_FUNDS";
    case "unknown_card":
      return "CARD_PAUSED";
    case "malformed":
      return "UNAUTHORIZED_MERCHANT";
    default: {
      const unreachable: never = decision;
      return unreachable;
    }
  }
}
