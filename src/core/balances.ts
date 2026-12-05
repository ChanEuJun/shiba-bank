import { fundsAvailableAt } from "@/core/banking-days";
import { activeHoldAmount, type Hold, type HoldEvent } from "@/core/holds";
import { type Direction, signedSum } from "@/core/journal";
import type { Cents } from "@/core/money";

export type BalanceLine = { direction: Direction; amount: Cents };

export type FundingPull = {
  amount: Cents;
  settledAt: Date;
  returnedAt: Date | null;
};

export type HoldWithEvents = {
  hold: Hold;
  events: readonly HoldEvent[];
};

export type BalanceBreakdown = {
  recorded: Cents;
  cardHolds: Cents;
  outboundHolds: Cents;
  notYetAvailable: Cents;
  available: Cents;
  overdrawn: boolean;
};

export function recordedBalance(lines: readonly BalanceLine[]): Cents {
  return signedSum(lines);
}

export function pullNotYetAvailable(pull: FundingPull, now: Date): Cents {
  const settled = pull.settledAt.getTime() <= now.getTime();
  const returned =
    pull.returnedAt !== null && pull.returnedAt.getTime() <= now.getTime();
  const waiting =
    settled &&
    !returned &&
    fundsAvailableAt(pull.settledAt).getTime() > now.getTime();
  return waiting ? pull.amount : 0n;
}

export function notYetAvailable(
  pulls: readonly FundingPull[],
  now: Date,
): Cents {
  let total: Cents = 0n;
  for (const pull of pulls) {
    total += pullNotYetAvailable(pull, now);
  }
  return total;
}

export function balanceBreakdown(input: {
  recorded: Cents;
  holds: readonly HoldWithEvents[];
  pulls: readonly FundingPull[];
  now: Date;
}): BalanceBreakdown {
  let cardHolds: Cents = 0n;
  let outboundHolds: Cents = 0n;
  for (const { hold, events } of input.holds) {
    const active = activeHoldAmount(hold, events, input.now);
    if (hold.source === "card_auth") {
      cardHolds += active;
    } else {
      outboundHolds += active;
    }
  }
  const notYetAvailableTotal = notYetAvailable(input.pulls, input.now);
  const available =
    input.recorded - cardHolds - outboundHolds - notYetAvailableTotal;
  return {
    recorded: input.recorded,
    cardHolds,
    outboundHolds,
    notYetAvailable: notYetAvailableTotal,
    available,
    overdrawn: available < 0n,
  };
}
