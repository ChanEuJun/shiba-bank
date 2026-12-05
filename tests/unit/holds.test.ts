import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  activeHoldAmount,
  applyClearing,
  HOLD_LIFETIME_DAYS,
  type Hold,
  type HoldEvent,
  holdStatus,
  validateHoldEvent,
} from "@/core/holds";

const placedAt = new Date("2026-12-01T09:00:00.000Z");
const hourMs = 3_600_000;
const dayMs = 24 * hourMs;

const cardHold: Hold = { amount: 8000n, placedAt, source: "card_auth" };
const achHold: Hold = { amount: 8000n, placedAt, source: "ach_out" };

function after(ms: number): Date {
  return new Date(placedAt.getTime() + ms);
}

describe("holdStatus", () => {
  it("is active with the full amount remaining when nothing has happened", () => {
    expect(holdStatus(cardHold, [], after(hourMs))).toEqual({
      state: "active",
      remaining: 8000n,
      captured: 0n,
      released: 0n,
    });
  });

  it("stays active after a partial release", () => {
    const events: HoldEvent[] = [
      { type: "released", amount: 3000n, effectiveAt: after(hourMs) },
    ];
    expect(holdStatus(cardHold, events, after(2 * hourMs))).toEqual({
      state: "active",
      remaining: 5000n,
      captured: 0n,
      released: 3000n,
    });
  });

  it("stays active after a partial capture", () => {
    const events: HoldEvent[] = [
      { type: "captured", amount: 3000n, effectiveAt: after(hourMs) },
    ];
    expect(holdStatus(cardHold, events, after(2 * hourMs))).toEqual({
      state: "active",
      remaining: 5000n,
      captured: 3000n,
      released: 0n,
    });
  });

  it("ignores events that take effect after now", () => {
    const events: HoldEvent[] = [
      { type: "captured", amount: 8000n, effectiveAt: after(2 * hourMs) },
    ];
    expect(holdStatus(cardHold, events, after(hourMs)).state).toBe("active");
  });

  it("is captured when a capture and release use up the amount", () => {
    const events: HoldEvent[] = [
      { type: "captured", amount: 6500n, effectiveAt: after(hourMs) },
      { type: "released", amount: 1500n, effectiveAt: after(hourMs) },
    ];
    expect(holdStatus(cardHold, events, after(2 * hourMs))).toEqual({
      state: "captured",
      remaining: 0n,
      captured: 6500n,
      released: 1500n,
    });
  });

  it("is released when everything is released and nothing captured", () => {
    const events: HoldEvent[] = [
      { type: "released", amount: 8000n, effectiveAt: after(hourMs) },
    ];
    expect(holdStatus(cardHold, events, after(2 * hourMs)).state).toBe(
      "released",
    );
  });

  it("is expired from an expired event with nothing remaining", () => {
    const events: HoldEvent[] = [
      { type: "expired", effectiveAt: after(hourMs) },
    ];
    expect(holdStatus(cardHold, events, after(2 * hourMs))).toEqual({
      state: "expired",
      remaining: 0n,
      captured: 0n,
      released: 0n,
    });
  });

  it("uses a seven day lifetime", () => {
    expect(HOLD_LIFETIME_DAYS).toBe(7);
  });

  it("keeps a card hold active at six days and 23 hours", () => {
    expect(holdStatus(cardHold, [], after(7 * dayMs - hourMs)).state).toBe(
      "active",
    );
  });

  it("expires a card hold at exactly seven days", () => {
    expect(holdStatus(cardHold, [], after(7 * dayMs))).toEqual({
      state: "expired",
      remaining: 0n,
      captured: 0n,
      released: 0n,
    });
  });

  it("does not expire an outbound payment hold by time", () => {
    expect(holdStatus(achHold, [], after(30 * dayMs)).state).toBe("active");
  });

  it("keeps a fully captured card hold captured after seven days", () => {
    const events: HoldEvent[] = [
      { type: "captured", amount: 8000n, effectiveAt: after(hourMs) },
    ];
    expect(holdStatus(cardHold, events, after(8 * dayMs)).state).toBe(
      "captured",
    );
  });
});

describe("activeHoldAmount", () => {
  it("is zero for a hold placed after now and full from the instant it is placed", () => {
    expect(activeHoldAmount(cardHold, [], after(-1))).toBe(0n);
    expect(activeHoldAmount(cardHold, [], after(0))).toBe(8000n);
    expect(activeHoldAmount(achHold, [], after(-1))).toBe(0n);
  });

  it("is the remaining amount while active", () => {
    const events: HoldEvent[] = [
      { type: "captured", amount: 3000n, effectiveAt: after(hourMs) },
    ];
    expect(activeHoldAmount(cardHold, events, after(2 * hourMs))).toBe(5000n);
  });

  it("is zero once the hold has expired", () => {
    expect(activeHoldAmount(cardHold, [], after(7 * dayMs))).toBe(0n);
  });

  it("is zero once the hold has been captured", () => {
    const events: HoldEvent[] = [
      { type: "captured", amount: 8000n, effectiveAt: after(hourMs) },
    ];
    expect(activeHoldAmount(cardHold, events, after(2 * hourMs))).toBe(0n);
  });
});

describe("applyClearing", () => {
  it("captures the clearing and releases the remainder when the clearing is smaller", () => {
    expect(applyClearing(8000n, 6500n)).toEqual({
      captured: 6500n,
      released: 1500n,
      overSettlement: 0n,
    });
  });

  it("captures everything when the clearing equals the hold", () => {
    expect(applyClearing(8000n, 8000n)).toEqual({
      captured: 8000n,
      released: 0n,
      overSettlement: 0n,
    });
  });

  it("raises an over-settlement when the clearing is bigger than the hold", () => {
    expect(applyClearing(8000n, 9500n)).toEqual({
      captured: 8000n,
      released: 0n,
      overSettlement: 1500n,
    });
  });

  it("closes the hold in the architecture scenario of an 80 dollar hold cleared at 65", () => {
    const outcome = applyClearing(8000n, 6500n);
    const events: HoldEvent[] = [
      {
        type: "captured",
        amount: outcome.captured,
        effectiveAt: after(hourMs),
      },
      {
        type: "released",
        amount: outcome.released,
        effectiveAt: after(hourMs),
      },
    ];
    const status = holdStatus(cardHold, events, after(2 * hourMs));
    expect(outcome).toEqual({
      captured: 6500n,
      released: 1500n,
      overSettlement: 0n,
    });
    expect(status.state).not.toBe("active");
    expect(status.state).toBe("captured");
    expect(activeHoldAmount(cardHold, events, after(2 * hourMs))).toBe(0n);
  });
});

describe("validateHoldEvent", () => {
  const now = after(2 * hourMs);

  it("accepts a capture within the remaining amount", () => {
    const next: HoldEvent = {
      type: "captured",
      amount: 8000n,
      effectiveAt: now,
    };
    expect(validateHoldEvent(cardHold, [], next, now)).toEqual({ ok: true });
  });

  it("refuses an amount beyond what remains", () => {
    const events: HoldEvent[] = [
      { type: "captured", amount: 5000n, effectiveAt: after(hourMs) },
    ];
    const next: HoldEvent = {
      type: "released",
      amount: 3001n,
      effectiveAt: now,
    };
    expect(validateHoldEvent(cardHold, events, next, now)).toEqual({
      ok: false,
      reason: "exceeds_remaining",
    });
  });

  it("refuses zero and negative amounts", () => {
    const zero: HoldEvent = { type: "captured", amount: 0n, effectiveAt: now };
    const negative: HoldEvent = {
      type: "released",
      amount: -5n,
      effectiveAt: now,
    };
    expect(validateHoldEvent(cardHold, [], zero, now)).toEqual({
      ok: false,
      reason: "not_positive",
    });
    expect(validateHoldEvent(cardHold, [], negative, now)).toEqual({
      ok: false,
      reason: "not_positive",
    });
  });

  it("refuses events on a closed hold", () => {
    const events: HoldEvent[] = [
      { type: "released", amount: 8000n, effectiveAt: after(hourMs) },
    ];
    const next: HoldEvent = {
      type: "captured",
      amount: 100n,
      effectiveAt: now,
    };
    expect(validateHoldEvent(cardHold, events, next, now)).toEqual({
      ok: false,
      reason: "hold_closed",
    });
  });

  it("refuses events on an expired card hold", () => {
    const late = after(7 * dayMs);
    const next: HoldEvent = {
      type: "captured",
      amount: 100n,
      effectiveAt: late,
    };
    expect(validateHoldEvent(cardHold, [], next, late)).toEqual({
      ok: false,
      reason: "hold_closed",
    });
  });
});

describe("hold invariant 4", () => {
  const eventInput = fc.record({
    kind: fc.constantFrom("captured", "released", "expired"),
    amount: fc.bigInt({ min: -100n, max: 20_000n }),
    offsetMs: fc.integer({ min: 0, max: 10 * dayMs }),
  });

  it("keeps remaining non-negative and captured plus released within the amount for accepted events", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 20_000n }),
        fc.constantFrom<Hold["source"]>("card_auth", "ach_out"),
        fc.array(eventInput, { maxLength: 20 }),
        (amount, source, unsorted) => {
          const inputs = [...unsorted].sort((a, b) => a.offsetMs - b.offsetMs);
          const hold: Hold = { amount, placedAt, source };
          const accepted: HoldEvent[] = [];
          for (const input of inputs) {
            const effectiveAt = after(input.offsetMs);
            const next: HoldEvent =
              input.kind === "expired"
                ? { type: "expired", effectiveAt }
                : { type: input.kind, amount: input.amount, effectiveAt };
            const verdict = validateHoldEvent(
              hold,
              accepted,
              next,
              effectiveAt,
            );
            if (verdict.ok) {
              accepted.push(next);
            }
            const status = holdStatus(hold, accepted, effectiveAt);
            expect(status.remaining).toBeGreaterThanOrEqual(0n);
            expect(status.captured + status.released).toBeLessThanOrEqual(
              hold.amount,
            );
            expect(
              activeHoldAmount(hold, accepted, effectiveAt),
            ).toBeGreaterThanOrEqual(0n);
          }
        },
      ),
    );
  });
});
