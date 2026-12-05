import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  attributeEffects,
  type DeliveryOutcome,
  type DeliveryRow,
  type Effects,
  foldTimeline,
  NO_EFFECTS,
  type TimelineInput,
  type TimelineLine,
} from "@/core/timeline";

const DAY_MS = 86_400_000;
const START = new Date("2026-12-01T10:00:00.000Z");

function day(days: number): Date {
  return new Date(START.getTime() + days * DAY_MS);
}

function input(
  n: number,
  outcome: DeliveryOutcome,
  at: Date,
  effects: Partial<Effects> = {},
): TimelineInput {
  return {
    deliveryId: `d${n}`,
    eventId: `e${n}`,
    providerEventId: `fake_${n}`,
    eventType: "x",
    outcome,
    at,
    parentKey: null,
    effects: { ...NO_EFFECTS, ...effects },
  };
}

function line(
  direction: "debit" | "credit",
  amount: bigint,
  at: Date,
): TimelineLine {
  return { direction, amount, effectiveAt: at };
}

function figures(rows: ReturnType<typeof foldTimeline>) {
  return rows.map((row) => [
    row.balances.recorded,
    row.balances.cardHolds,
    row.balances.available,
  ]);
}

describe("foldTimeline", () => {
  it("shows recorded and available after each step of the specified scenario", () => {
    const funded = input(1, "applied", day(0), {
      lines: [line("credit", 50000n, day(0))],
    });
    const authorised = input(2, "applied", day(0), {
      holds: [
        {
          key: "h1",
          hold: { amount: 8000n, placedAt: day(0), source: "card_auth" },
        },
      ],
    });
    const cleared = input(3, "applied", day(2), {
      lines: [line("debit", 6500n, day(2))],
      holdEvents: [
        {
          holdKey: "h1",
          event: { type: "captured", amount: 6500n, effectiveAt: day(2) },
        },
        {
          holdKey: "h1",
          event: { type: "released", amount: 1500n, effectiveAt: day(2) },
        },
      ],
    });
    const resent = input(3, "duplicate", day(2));
    const reversed = input(4, "applied", day(2), {
      lines: [line("credit", 6500n, day(2))],
    });
    const rows = foldTimeline([funded, authorised, cleared, resent, reversed]);
    expect(figures(rows)).toEqual([
      [50000n, 0n, 50000n],
      [50000n, 8000n, 42000n],
      [43500n, 0n, 43500n],
      [43500n, 0n, 43500n],
      [50000n, 0n, 50000n],
    ]);
  });

  it("ignores the effects of a duplicate, a conflict and a parked delivery", () => {
    const credit = { lines: [line("credit", 100n, day(0))] };
    const rows = foldTimeline([
      input(1, "duplicate", day(0), credit),
      input(2, "conflict", day(0), credit),
      input(3, "parked", day(0), credit),
      input(4, "applied", day(0), credit),
    ]);
    expect(rows.map((row) => row.balances.recorded)).toEqual([
      0n,
      0n,
      0n,
      100n,
    ]);
  });

  it("does not count a line before it is effective", () => {
    const rows = foldTimeline([
      input(1, "applied", day(0), { lines: [line("credit", 100n, day(1))] }),
      input(2, "applied", day(2)),
    ]);
    expect(rows.map((row) => row.balances.recorded)).toEqual([0n, 100n]);
  });

  it("holds back the deposit of a funding pull until it is available, and drops it on return", () => {
    const friday = new Date("2026-12-04T10:00:00.000Z");
    const saturday = new Date("2026-12-05T10:00:00.000Z");
    const sunday = new Date("2026-12-06T10:00:00.000Z");
    const monday = new Date("2026-12-07T10:00:00.000Z");
    const wednesday = new Date("2026-12-09T10:00:00.000Z");
    const rows = foldTimeline([
      input(1, "applied", friday, {
        lines: [line("credit", 1000n, friday)],
        pulls: [
          {
            transferKey: "t1",
            pull: { amount: 1000n, settledAt: friday, returnedAt: null },
          },
        ],
      }),
      input(2, "applied", saturday),
      input(3, "applied", sunday, {
        returns: [{ transferKey: "t1", returnedAt: sunday }],
      }),
      input(4, "applied", monday),
      input(5, "applied", wednesday),
    ]);
    expect(rows.map((row) => row.balances.notYetAvailable)).toEqual([
      1000n,
      1000n,
      0n,
      0n,
      0n,
    ]);
  });

  it("makes a funding pull available after two banking days when it is not returned", () => {
    const friday = new Date("2026-12-04T10:00:00.000Z");
    const monday = new Date("2026-12-07T10:00:00.000Z");
    const wednesday = new Date("2026-12-09T10:00:00.000Z");
    const rows = foldTimeline([
      input(1, "applied", friday, {
        lines: [line("credit", 1000n, friday)],
        pulls: [
          {
            transferKey: "t1",
            pull: { amount: 1000n, settledAt: friday, returnedAt: null },
          },
        ],
      }),
      input(2, "applied", monday),
      input(3, "applied", wednesday),
    ]);
    expect(rows.map((row) => row.balances.available)).toEqual([0n, 0n, 1000n]);
  });

  it("expires a card hold seven days after it was placed", () => {
    const rows = foldTimeline([
      input(1, "applied", day(0), {
        lines: [line("credit", 500n, day(0))],
        holds: [
          {
            key: "h",
            hold: { amount: 80n, placedAt: day(0), source: "card_auth" },
          },
        ],
      }),
      input(2, "duplicate", day(6)),
      input(3, "duplicate", day(7)),
    ]);
    expect(rows.map((row) => row.balances.available)).toEqual([
      420n,
      420n,
      500n,
    ]);
  });

  it("keeps outbound holds apart from card holds", () => {
    const rows = foldTimeline([
      input(1, "applied", day(0), {
        lines: [line("credit", 500n, day(0))],
        holds: [
          {
            key: "o",
            hold: { amount: 100n, placedAt: day(0), source: "ach_out" },
          },
        ],
      }),
    ]);
    expect(rows[0]?.balances).toMatchObject({
      cardHolds: 0n,
      outboundHolds: 100n,
      available: 400n,
    });
  });
});

describe("attributeEffects", () => {
  function delivery(
    n: number,
    outcome: DeliveryOutcome,
    parentKey: string | null,
    finalStatus: DeliveryRow["finalStatus"] = "applied",
    eventId = `e${n}`,
  ): DeliveryRow {
    return {
      deliveryId: `d${n}`,
      eventId,
      providerEventId: `fake_${eventId}`,
      eventType: "x",
      outcome,
      at: day(0),
      parentKey,
      finalStatus,
    };
  }

  it("moves the effects of a parked event to the delivery that released it", () => {
    const reversal: Effects = {
      ...NO_EFFECTS,
      lines: [line("credit", 65n, day(0))],
    };
    const authorisation: Effects = {
      ...NO_EFFECTS,
      lines: [line("credit", 1n, day(0))],
    };
    const rows = attributeEffects(
      [
        delivery(1, "parked", "card:a"),
        delivery(2, "applied", "card:a"),
        delivery(3, "duplicate", "card:a", "applied", "e2"),
      ],
      new Map([
        ["e1", reversal],
        ["e2", authorisation],
      ]),
    );
    expect(rows.map((row) => row.effects.lines.length)).toEqual([0, 2, 0]);
  });

  it("carries every kind of effect of a parked event to the delivery that released it", () => {
    const parked: Effects = {
      lines: [line("credit", 5n, day(0))],
      holds: [
        {
          key: "h",
          hold: { amount: 5n, placedAt: day(0), source: "card_auth" },
        },
      ],
      holdEvents: [
        {
          holdKey: "h",
          event: { type: "captured", amount: 5n, effectiveAt: day(0) },
        },
      ],
      pulls: [
        {
          transferKey: "t",
          pull: { amount: 5n, settledAt: day(0), returnedAt: null },
        },
      ],
      returns: [{ transferKey: "t", returnedAt: day(0) }],
    };
    const rows = attributeEffects(
      [delivery(1, "parked", "card:a"), delivery(2, "applied", "card:a")],
      new Map([
        ["e1", parked],
        ["e2", NO_EFFECTS],
      ]),
    );
    expect(rows[1]?.effects).toEqual(parked);
  });

  it("puts the effects of a parked event that was never released on the last row", () => {
    const rows = attributeEffects(
      [delivery(1, "parked", "card:a"), delivery(2, "applied", "card:b")],
      new Map([["e1", { ...NO_EFFECTS, lines: [line("credit", 5n, day(0))] }]]),
    );
    expect(rows.map((row) => row.effects.lines.length)).toEqual([0, 1]);
  });

  it("leaves a parked event that is still parked without effects", () => {
    const rows = attributeEffects(
      [delivery(1, "parked", "card:a", "parked")],
      new Map([["e1", { ...NO_EFFECTS, lines: [line("credit", 5n, day(0))] }]]),
    );
    expect(rows[0]?.effects.lines).toEqual([]);
  });

  it("gives effects only to the first delivery of an event", () => {
    const effects: Effects = {
      ...NO_EFFECTS,
      lines: [line("credit", 5n, day(0))],
    };
    const rows = attributeEffects(
      [
        delivery(1, "applied", null),
        delivery(2, "duplicate", null, "applied", "e1"),
        delivery(3, "applied", null, "applied", "e1"),
      ],
      new Map([["e1", effects]]),
    );
    expect(rows.map((row) => row.effects.lines.length)).toEqual([1, 0, 0]);
  });
});

const outcomes: DeliveryOutcome[] = [
  "applied",
  "parked",
  "stale",
  "duplicate",
  "conflict",
];

const stepArb = fc.record({
  outcome: fc.constantFrom(...outcomes),
  credit: fc.bigInt({ min: 0n, max: 100_000n }),
  debit: fc.bigInt({ min: 0n, max: 100_000n }),
  hold: fc.bigInt({ min: 0n, max: 50_000n }),
  captured: fc.bigInt({ min: 0n, max: 50_000n }),
  hours: fc.integer({ min: 0, max: 5 }),
});

type Step = {
  outcome: DeliveryOutcome;
  credit: bigint;
  debit: bigint;
  hold: bigint;
  captured: bigint;
  hours: number;
};

function build(steps: readonly Step[]): TimelineInput[] {
  let hours = 0;
  return steps.map((step, index) => {
    hours += step.hours;
    const at = new Date(START.getTime() + hours * 3_600_000);
    const lines: TimelineLine[] = [];
    if (step.credit > 0n) {
      lines.push(line("credit", step.credit, at));
    }
    if (step.debit > 0n) {
      lines.push(line("debit", step.debit, at));
    }
    const holds =
      step.hold > 0n
        ? [
            {
              key: `h${index}`,
              hold: { amount: step.hold, placedAt: at, source: "card_auth" },
            } as const,
          ]
        : [];
    const captured = step.captured < step.hold ? step.captured : step.hold;
    const holdEvents =
      step.hold > 0n && captured > 0n
        ? [
            {
              holdKey: `h${index}`,
              event: {
                type: "captured",
                amount: captured,
                effectiveAt: at,
              } as const,
            },
          ]
        : [];
    return input(index, step.outcome, at, { lines, holds, holdEvents });
  });
}

function counts(outcome: DeliveryOutcome): boolean {
  return outcome === "applied" || outcome === "stale";
}

describe("foldTimeline properties", () => {
  it("moves recorded by exactly the net of each applied row and never skips one", () => {
    fc.assert(
      fc.property(fc.array(stepArb, { maxLength: 30 }), (steps) => {
        const rows = foldTimeline(build(steps));
        expect(rows).toHaveLength(steps.length);
        let previous = 0n;
        steps.forEach((step, index) => {
          const expectedMove = counts(step.outcome)
            ? step.credit - step.debit
            : 0n;
          const row = rows[index];
          expect(row?.balances.recorded).toBe(previous + expectedMove);
          previous += expectedMove;
        });
      }),
    );
  });

  it("ends on the recorded and card hold totals computed over all rows at once", () => {
    fc.assert(
      fc.property(
        fc.array(stepArb, { minLength: 1, maxLength: 30 }),
        (steps) => {
          const rows = foldTimeline(build(steps));
          const counted = steps.filter((step) => counts(step.outcome));
          let recorded = 0n;
          let held = 0n;
          for (const step of counted) {
            recorded += step.credit - step.debit;
            if (step.hold > 0n) {
              const captured =
                step.captured < step.hold ? step.captured : step.hold;
              held += step.hold - captured;
            }
          }
          const last = rows.at(-1);
          expect(last?.balances.recorded).toBe(recorded);
          const lastHours = steps.reduce((sum, step) => sum + step.hours, 0);
          const withinLifetime = lastHours < 7 * 24;
          if (withinLifetime) {
            expect(last?.balances.cardHolds).toBe(held);
            expect(last?.balances.available).toBe(recorded - held);
          }
        },
      ),
    );
  });

  it("leaves balances unchanged across a row that is not applied", () => {
    fc.assert(
      fc.property(
        fc.array(stepArb, { minLength: 2, maxLength: 20 }),
        (steps) => {
          const rows = foldTimeline(build(steps));
          steps.forEach((step, index) => {
            const before = rows[index - 1];
            const row = rows[index];
            if (index > 0 && !counts(step.outcome) && step.hours === 0) {
              expect(row?.balances).toEqual(before?.balances);
            }
          });
        },
      ),
    );
  });
});
