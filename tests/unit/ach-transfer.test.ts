import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type AchEntryKind,
  effectsOnCreate,
  isTerminal,
  type TransferDirection,
  type TransferEffect,
  type TransferState,
  transition,
} from "@/core/ach-transfer";

const STATES: TransferState[] = [
  "created",
  "held_for_review",
  "submitted",
  "settled",
  "returned",
  "failed",
  "cancelled",
];

const DIRECTIONS: TransferDirection[] = ["outbound_payment", "funding_pull"];

const submittedEffects: TransferEffect[] = [
  { type: "release_hold" },
  { type: "post_entry", entryKind: "ach_out_submitted" },
];

type Case = {
  direction: TransferDirection;
  from: TransferState;
  to: TransferState;
  effects: TransferEffect[];
};

const MOVES: Case[] = [
  {
    direction: "outbound_payment",
    from: "created",
    to: "held_for_review",
    effects: [],
  },
  {
    direction: "outbound_payment",
    from: "created",
    to: "submitted",
    effects: submittedEffects,
  },
  {
    direction: "outbound_payment",
    from: "created",
    to: "failed",
    effects: [{ type: "release_hold" }],
  },
  {
    direction: "outbound_payment",
    from: "held_for_review",
    to: "submitted",
    effects: submittedEffects,
  },
  {
    direction: "outbound_payment",
    from: "held_for_review",
    to: "cancelled",
    effects: [{ type: "release_hold" }],
  },
  {
    direction: "outbound_payment",
    from: "submitted",
    to: "settled",
    effects: [],
  },
  {
    direction: "outbound_payment",
    from: "submitted",
    to: "returned",
    effects: [{ type: "post_entry", entryKind: "ach_out_returned" }],
  },
  {
    direction: "outbound_payment",
    from: "settled",
    to: "returned",
    effects: [{ type: "post_entry", entryKind: "ach_out_returned" }],
  },
  { direction: "funding_pull", from: "created", to: "submitted", effects: [] },
  { direction: "funding_pull", from: "created", to: "failed", effects: [] },
  {
    direction: "funding_pull",
    from: "submitted",
    to: "settled",
    effects: [{ type: "post_entry", entryKind: "ach_pull_settled" }],
  },
  { direction: "funding_pull", from: "submitted", to: "returned", effects: [] },
  {
    direction: "funding_pull",
    from: "settled",
    to: "returned",
    effects: [{ type: "post_entry", entryKind: "ach_pull_returned" }],
  },
];

const stateArb = fc.constantFrom(...STATES);
const directionArb = fc.constantFrom(...DIRECTIONS);

describe("ach transfer transitions", () => {
  it.each(
    MOVES,
  )("moves a $direction from $from to $to with the expected effects", ({
    direction,
    from,
    to,
    effects,
  }) => {
    expect(transition(direction, from, to)).toEqual({
      ok: true,
      outcome: "moved",
      steps: [{ from, to, inferred: false }],
      effects,
    });
  });

  it("treats a repeated state as unchanged with no effects", () => {
    for (const direction of DIRECTIONS) {
      for (const state of STATES) {
        if (direction === "funding_pull" && state === "held_for_review")
          continue;
        expect(transition(direction, state, state)).toEqual({
          ok: true,
          outcome: "unchanged",
          steps: [],
          effects: [],
        });
      }
    }
  });

  it("treats submitted arriving after settled as stale", () => {
    expect(transition("outbound_payment", "settled", "submitted")).toEqual({
      ok: true,
      outcome: "stale",
      steps: [],
      effects: [],
    });
    expect(transition("funding_pull", "settled", "submitted")).toEqual({
      ok: true,
      outcome: "stale",
      steps: [],
      effects: [],
    });
  });

  it("treats created arriving after submitted as stale", () => {
    expect(transition("funding_pull", "submitted", "created")).toEqual({
      ok: true,
      outcome: "stale",
      steps: [],
      effects: [],
    });
  });

  it("treats held for review arriving after submitted as stale for outbound payments", () => {
    expect(
      transition("outbound_payment", "submitted", "held_for_review"),
    ).toEqual({
      ok: true,
      outcome: "stale",
      steps: [],
      effects: [],
    });
  });

  it("treats an earlier state arriving after a terminal state as stale", () => {
    const late: [TransferDirection, TransferState, TransferState][] = [
      ["outbound_payment", "returned", "submitted"],
      ["outbound_payment", "returned", "settled"],
      ["outbound_payment", "returned", "created"],
      ["outbound_payment", "cancelled", "held_for_review"],
      ["outbound_payment", "cancelled", "created"],
      ["outbound_payment", "failed", "created"],
      ["funding_pull", "returned", "settled"],
      ["funding_pull", "failed", "created"],
    ];
    for (const [direction, from, to] of late) {
      expect(transition(direction, from, to)).toEqual({
        ok: true,
        outcome: "stale",
        steps: [],
        effects: [],
      });
    }
  });

  it("refuses moves that no path in the diagram explains", () => {
    const impossible: [TransferDirection, TransferState, TransferState][] = [
      ["outbound_payment", "cancelled", "submitted"],
      ["outbound_payment", "returned", "failed"],
      ["outbound_payment", "failed", "submitted"],
      ["outbound_payment", "settled", "failed"],
      ["outbound_payment", "submitted", "cancelled"],
      ["funding_pull", "settled", "failed"],
      ["funding_pull", "failed", "returned"],
    ];
    for (const [direction, from, to] of impossible) {
      expect(transition(direction, from, to)).toEqual({
        ok: false,
        reason: "not_allowed",
      });
    }
  });

  it("catches up through a missed submitted event and marks it inferred", () => {
    expect(transition("outbound_payment", "created", "settled")).toEqual({
      ok: true,
      outcome: "moved",
      steps: [
        { from: "created", to: "submitted", inferred: true },
        { from: "submitted", to: "settled", inferred: false },
      ],
      effects: submittedEffects,
    });
    expect(transition("funding_pull", "created", "settled")).toEqual({
      ok: true,
      outcome: "moved",
      steps: [
        { from: "created", to: "submitted", inferred: true },
        { from: "submitted", to: "settled", inferred: false },
      ],
      effects: [{ type: "post_entry", entryKind: "ach_pull_settled" }],
    });
  });

  it("debits and refunds an outbound payment caught up straight to returned", () => {
    const result = transition("outbound_payment", "created", "returned");
    expect(result).toEqual({
      ok: true,
      outcome: "moved",
      steps: [
        { from: "created", to: "submitted", inferred: true },
        { from: "submitted", to: "returned", inferred: false },
      ],
      effects: [
        ...submittedEffects,
        { type: "post_entry", entryKind: "ach_out_returned" },
      ],
    });
  });

  it("catches up through review to a cancellation", () => {
    expect(transition("outbound_payment", "created", "cancelled")).toEqual({
      ok: true,
      outcome: "moved",
      steps: [
        { from: "created", to: "held_for_review", inferred: true },
        { from: "held_for_review", to: "cancelled", inferred: false },
      ],
      effects: [{ type: "release_hold" }],
    });
  });

  it("refuses review states for funding pulls with their own reason", () => {
    expect(transition("funding_pull", "created", "held_for_review")).toEqual({
      ok: false,
      reason: "review_not_for_pulls",
    });
    expect(transition("funding_pull", "held_for_review", "submitted")).toEqual({
      ok: false,
      reason: "review_not_for_pulls",
    });
  });

  it("places a hold when an outbound payment is created and none for a pull", () => {
    expect(effectsOnCreate("outbound_payment")).toEqual([
      { type: "place_hold" },
    ]);
    expect(effectsOnCreate("funding_pull")).toEqual([]);
  });

  it("knows which states are terminal", () => {
    expect(STATES.filter(isTerminal)).toEqual([
      "returned",
      "failed",
      "cancelled",
    ]);
  });
});

describe("ach transfer properties", () => {
  it("never throws and only moves along a chain of edges ending at the target", () => {
    fc.assert(
      fc.property(directionArb, stateArb, stateArb, (direction, from, to) => {
        const result = transition(direction, from, to);
        if (!result.ok) {
          return;
        }
        if (result.outcome !== "moved") {
          expect(result.steps).toEqual([]);
          expect(result.effects).toEqual([]);
          return;
        }
        let at = from;
        result.steps.forEach((step, index) => {
          expect(step.from).toBe(at);
          expect(step.inferred).toBe(index < result.steps.length - 1);
          expect(
            MOVES.some(
              (m) =>
                m.direction === direction &&
                m.from === step.from &&
                m.to === step.to,
            ),
          ).toBe(true);
          at = step.to;
        });
        expect(at).toBe(to);
      }),
    );
  });

  it("posts the outbound debit at most once however events are replayed", () => {
    fc.assert(
      fc.property(fc.array(stateArb, { maxLength: 40 }), (targets) => {
        let state: TransferState = "created";
        let debits = 0;
        for (const target of targets) {
          const result = transition("outbound_payment", state, target);
          if (result.ok && result.outcome === "moved") {
            state = target;
            debits += result.effects.filter(
              (e) =>
                e.type === "post_entry" && e.entryKind === "ach_out_submitted",
            ).length;
          }
        }
        expect(debits).toBeLessThanOrEqual(1);
      }),
    );
  });

  it("releases an outbound hold at most once however events are replayed", () => {
    fc.assert(
      fc.property(fc.array(stateArb, { maxLength: 40 }), (targets) => {
        let state: TransferState = "created";
        let releases = 0;
        for (const target of targets) {
          const result = transition("outbound_payment", state, target);
          if (result.ok && result.outcome === "moved") {
            state = target;
            releases += result.effects.filter(
              (e) => e.type === "release_hold",
            ).length;
          }
        }
        expect(releases).toBeLessThanOrEqual(1);
      }),
    );
  });

  it("reaches the same state and net balance change whatever order a transfer's events arrive in", () => {
    const signOf: Record<AchEntryKind, bigint> = {
      ach_pull_settled: 1n,
      ach_pull_returned: -1n,
      ach_out_submitted: -1n,
      ach_out_returned: 1n,
    };
    const lives: [TransferDirection, TransferState[]][] = [
      ["outbound_payment", ["submitted", "settled", "returned"]],
      ["outbound_payment", ["held_for_review", "submitted", "settled"]],
      ["funding_pull", ["submitted", "settled", "returned"]],
    ];
    for (const [direction, events] of lives) {
      const replay = (order: TransferState[]) => {
        let state: TransferState = "created";
        let net = 0n;
        for (const target of order) {
          const result = transition(direction, state, target);
          if (result.ok && result.outcome === "moved") {
            state = target;
            for (const effect of result.effects) {
              if (effect.type === "post_entry") {
                net += signOf[effect.entryKind];
              }
            }
          }
        }
        return { state, net };
      };
      const inOrder = replay(events);
      fc.assert(
        fc.property(
          fc.shuffledSubarray(events, { minLength: events.length }),
          (order) => {
            expect(replay(order)).toEqual(inOrder);
          },
        ),
      );
    }
  });
});
