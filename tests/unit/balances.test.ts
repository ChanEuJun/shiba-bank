import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  balanceBreakdown,
  type FundingPull,
  type HoldWithEvents,
  notYetAvailable,
  recordedBalance,
} from "@/core/balances";
import { fundsAvailableAt } from "@/core/banking-days";
import { activeHoldAmount, type Hold, type HoldEvent } from "@/core/holds";
import { sumCents } from "@/core/money";

const tuesday = new Date("2026-12-01T10:00:00.000Z");
const friday = new Date("2026-12-04T10:00:00.000Z");

describe("recordedBalance", () => {
  it("is credits minus debits", () => {
    expect(
      recordedBalance([
        { direction: "credit", amount: 500n },
        { direction: "debit", amount: 65n },
      ]),
    ).toBe(435n);
  });

  it("is zero with no lines", () => {
    expect(recordedBalance([])).toBe(0n);
  });
});

describe("notYetAvailable", () => {
  const pull: FundingPull = {
    amount: 1000n,
    settledAt: friday,
    returnedAt: null,
  };

  it("counts a settled pull until two banking days have passed", () => {
    const availableAt = fundsAvailableAt(friday);
    expect(notYetAvailable([pull], new Date(availableAt.getTime() - 1))).toBe(
      1000n,
    );
    expect(notYetAvailable([pull], availableAt)).toBe(0n);
  });

  it("skips pulls returned at or before now", () => {
    expect(notYetAvailable([{ ...pull, returnedAt: friday }], friday)).toBe(0n);
  });

  it("counts a pull that is only returned after now", () => {
    const later = new Date(friday.getTime() + 3_600_000);
    expect(notYetAvailable([{ ...pull, returnedAt: later }], friday)).toBe(
      1000n,
    );
  });

  it("ignores a pull that settles after now", () => {
    const earlier = new Date(friday.getTime() - 3_600_000);
    expect(notYetAvailable([pull], earlier)).toBe(0n);
  });
});

describe("balanceBreakdown", () => {
  it("splits holds by source and subtracts every deduction from recorded", () => {
    const cardHold: Hold = {
      amount: 8000n,
      placedAt: tuesday,
      source: "card_auth",
    };
    const outboundHold: Hold = {
      amount: 2000n,
      placedAt: tuesday,
      source: "ach_out",
    };
    const result = balanceBreakdown({
      recorded: 50_000n,
      holds: [
        { hold: cardHold, events: [] },
        { hold: outboundHold, events: [] },
      ],
      pulls: [{ amount: 1000n, settledAt: tuesday, returnedAt: null }],
      now: tuesday,
    });
    expect(result).toEqual({
      recorded: 50_000n,
      cardHolds: 8000n,
      outboundHolds: 2000n,
      notYetAvailable: 1000n,
      available: 39_000n,
      overdrawn: false,
    });
  });

  it("keeps card and outbound holds of equal amount on their own side", () => {
    const result = balanceBreakdown({
      recorded: 10_000n,
      holds: [
        {
          hold: { amount: 300n, placedAt: tuesday, source: "card_auth" },
          events: [],
        },
        {
          hold: { amount: 300n, placedAt: tuesday, source: "ach_out" },
          events: [{ type: "released", amount: 300n, effectiveAt: tuesday }],
        },
      ],
      pulls: [],
      now: tuesday,
    });
    expect(result.cardHolds).toBe(300n);
    expect(result.outboundHolds).toBe(0n);
  });

  it("flags overdrawn when available is negative", () => {
    const result = balanceBreakdown({
      recorded: 100n,
      holds: [],
      pulls: [{ amount: 500n, settledAt: tuesday, returnedAt: null }],
      now: tuesday,
    });
    expect(result.available).toBe(-400n);
    expect(result.overdrawn).toBe(true);
  });

  it("is not overdrawn at exactly zero available and overdrawn at minus one", () => {
    const withPull = (amount: bigint) =>
      balanceBreakdown({
        recorded: 100n,
        holds: [],
        pulls: [{ amount, settledAt: tuesday, returnedAt: null }],
        now: tuesday,
      });
    expect(withPull(100n).available).toBe(0n);
    expect(withPull(100n).overdrawn).toBe(false);
    expect(withPull(101n).available).toBe(-1n);
    expect(withPull(101n).overdrawn).toBe(true);
  });

  const centsArb = fc.bigInt({ min: 0n, max: 1_000_000n });
  const dateArb = fc.date({
    min: new Date("2026-01-01T00:00:00.000Z"),
    max: new Date("2027-01-01T00:00:00.000Z"),
    noInvalidDate: true,
  });
  const holdEventArb: fc.Arbitrary<HoldEvent> = fc.oneof(
    fc.record({
      type: fc.constant("captured" as const),
      amount: centsArb,
      effectiveAt: dateArb,
    }),
    fc.record({
      type: fc.constant("released" as const),
      amount: centsArb,
      effectiveAt: dateArb,
    }),
    fc.record({ type: fc.constant("expired" as const), effectiveAt: dateArb }),
  );
  const holdArb: fc.Arbitrary<HoldWithEvents> = fc.record({
    hold: fc.record({
      amount: centsArb,
      placedAt: dateArb,
      source: fc.constantFrom("card_auth" as const, "ach_out" as const),
    }),
    events: fc.array(holdEventArb, { maxLength: 4 }),
  });
  const pullArb: fc.Arbitrary<FundingPull> = fc.record({
    amount: centsArb,
    settledAt: dateArb,
    returnedAt: fc.option(dateArb, { nil: null }),
  });

  it("matches independently computed components and never goes negative", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -1_000_000n, max: 10_000_000n }),
        fc.array(holdArb, { maxLength: 5 }),
        fc.array(pullArb, { maxLength: 5 }),
        dateArb,
        (recorded, holds, pulls, now) => {
          const result = balanceBreakdown({ recorded, holds, pulls, now });
          const sumFor = (source: Hold["source"]) =>
            sumCents(
              holds
                .filter((entry) => entry.hold.source === source)
                .map((entry) =>
                  activeHoldAmount(entry.hold, entry.events, now),
                ),
            );
          const cardHolds = sumFor("card_auth");
          const outboundHolds = sumFor("ach_out");
          const pending = sumCents(
            pulls
              .filter(
                (pull) =>
                  pull.settledAt.getTime() <= now.getTime() &&
                  (pull.returnedAt === null ||
                    pull.returnedAt.getTime() > now.getTime()) &&
                  fundsAvailableAt(pull.settledAt).getTime() > now.getTime(),
              )
              .map((pull) => pull.amount),
          );
          expect(result.cardHolds).toBe(cardHolds);
          expect(result.outboundHolds).toBe(outboundHolds);
          expect(result.notYetAvailable).toBe(pending);
          expect(result.cardHolds >= 0n).toBe(true);
          expect(result.outboundHolds >= 0n).toBe(true);
          expect(result.notYetAvailable >= 0n).toBe(true);
          expect(result.available).toBe(
            recorded - cardHolds - outboundHolds - pending,
          );
          expect(result.overdrawn).toBe(result.available < 0n);
        },
      ),
    );
  });
});
