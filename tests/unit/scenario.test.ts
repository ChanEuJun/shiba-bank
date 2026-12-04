import { describe, expect, it } from "vitest";
import { balanceBreakdown, recordedBalance } from "@/core/balances";
import {
  applyClearing,
  type Hold,
  type HoldEvent,
  holdStatus,
} from "@/core/holds";
import {
  businessDelta,
  isBalanced,
  type JournalLine,
  type LinesInput,
  linesFor,
  signedSum,
} from "@/core/journal";
import type { Cents } from "@/core/money";

const dayMs = 86_400_000;
const start = new Date("2026-12-01T09:00:00.000Z");

type Snapshot = { recorded: Cents; cardHolds: Cents; available: Cents };

function buildScenario() {
  const lines: JournalLine[] = [];
  const holdEvents: HoldEvent[] = [];
  const applied = new Set<string>();
  let hold: Hold | null = null;
  let now = start;

  function post(input: LinesInput): void {
    const result = linesFor(input);
    if (!result.ok) {
      throw new Error("expected lines");
    }
    expect(isBalanced(result.lines)).toBe(true);
    lines.push(...result.lines);
  }

  function snapshot(): Snapshot {
    const recorded = recordedBalance(
      lines.filter((line) => line.account === "customer_deposits"),
    );
    const result = balanceBreakdown({
      recorded,
      holds: hold === null ? [] : [{ hold, events: holdEvents }],
      pulls: [],
      now,
    });
    return {
      recorded: result.recorded,
      cardHolds: result.cardHolds,
      available: result.available,
    };
  }

  function clearingEvent(eventId: string, amount: Cents): void {
    if (applied.has(eventId) || hold === null) {
      return;
    }
    applied.add(eventId);
    const status = holdStatus(hold, holdEvents, now);
    const outcome = applyClearing(status.remaining, amount);
    post({ kind: "card_settlement", amount });
    holdEvents.push({
      type: "captured",
      amount: outcome.captured,
      effectiveAt: now,
    });
    if (outcome.released > 0n) {
      holdEvents.push({
        type: "released",
        amount: outcome.released,
        effectiveAt: now,
      });
    }
  }

  return {
    lines,
    post,
    snapshot,
    clearingEvent,
    placeHold(amount: Cents): void {
      hold = { amount, placedAt: now, source: "card_auth" };
    },
    advanceDays(days: number): void {
      now = new Date(now.getTime() + days * dayMs);
    },
  };
}

describe("ARCHITECTURE section 4 scenario", () => {
  it("shows recorded, card holds and available after every step, modelling deduplication of E2 that the database enforces in production", () => {
    const scenario = buildScenario();

    scenario.post({ kind: "ach_credit_in", amount: 50_000n });
    expect(scenario.snapshot()).toEqual({
      recorded: 50_000n,
      cardHolds: 0n,
      available: 50_000n,
    });

    scenario.placeHold(8000n);
    expect(scenario.snapshot()).toEqual({
      recorded: 50_000n,
      cardHolds: 8000n,
      available: 42_000n,
    });

    scenario.advanceDays(2);
    expect(scenario.snapshot()).toEqual({
      recorded: 50_000n,
      cardHolds: 8000n,
      available: 42_000n,
    });

    scenario.clearingEvent("E2", 6500n);
    expect(scenario.snapshot()).toEqual({
      recorded: 43_500n,
      cardHolds: 0n,
      available: 43_500n,
    });

    scenario.clearingEvent("E2", 6500n);
    expect(scenario.snapshot()).toEqual({
      recorded: 43_500n,
      cardHolds: 0n,
      available: 43_500n,
    });

    scenario.post({ kind: "card_reversal", amount: 6500n });
    expect(scenario.snapshot()).toEqual({
      recorded: 50_000n,
      cardHolds: 0n,
      available: 50_000n,
    });

    const clearing = scenario.lines.filter(
      (line) => line.account === "card_settlement_clearing",
    );
    expect(clearing).toHaveLength(2);
    expect(signedSum(clearing)).toBe(0n);
    expect(businessDelta(scenario.lines)).toBe(50_000n);
  });

  it("keeps the hold active at day 2 and lets it expire after day 7", () => {
    const scenario = buildScenario();
    scenario.post({ kind: "ach_credit_in", amount: 50_000n });
    scenario.placeHold(8000n);
    scenario.advanceDays(6);
    expect(scenario.snapshot().cardHolds).toBe(8000n);
    scenario.advanceDays(1);
    expect(scenario.snapshot().cardHolds).toBe(0n);
  });
});
