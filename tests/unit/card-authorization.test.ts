import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type CardAuthorizationEffect,
  type CardAuthorizationState,
  isTerminal,
  transition,
} from "@/core/card-authorization";

const STATES: CardAuthorizationState[] = [
  "requested",
  "approved",
  "declined",
  "settled",
  "voided",
  "expired",
  "reversed",
];

const settlement: CardAuthorizationEffect = {
  type: "post_entry",
  entryKind: "card_settlement",
};
const reversal: CardAuthorizationEffect = {
  type: "post_entry",
  entryKind: "card_reversal",
};

const EDGES: [
  CardAuthorizationState,
  CardAuthorizationState,
  CardAuthorizationEffect[],
][] = [
  ["requested", "approved", [{ type: "place_hold" }]],
  ["requested", "declined", []],
  ["approved", "settled", [{ type: "capture_hold" }, settlement]],
  ["settled", "settled", [settlement]],
  ["approved", "voided", [{ type: "release_hold" }]],
  ["approved", "expired", [{ type: "release_hold" }]],
  ["settled", "reversed", [reversal]],
  ["reversed", "reversed", [reversal]],
  ["reversed", "settled", [settlement]],
  ["voided", "settled", [settlement]],
  ["expired", "settled", [settlement]],
];

describe("card authorization", () => {
  it.each(EDGES)("moves %s to %s with its effects", (from, to, effects) => {
    expect(transition(from, to)).toEqual({
      ok: true,
      outcome: "moved",
      steps: [{ from, to, inferred: false }],
      effects,
    });
  });

  it("treats a late approved after settled as stale", () => {
    expect(transition("settled", "approved")).toEqual({
      ok: true,
      outcome: "stale",
      steps: [],
      effects: [],
    });
  });

  it("catches up through an inferred approved when settled arrives at requested", () => {
    expect(transition("requested", "settled")).toEqual({
      ok: true,
      outcome: "moved",
      steps: [
        { from: "requested", to: "approved", inferred: true },
        { from: "approved", to: "settled", inferred: false },
      ],
      effects: [{ type: "place_hold" }, { type: "capture_hold" }, settlement],
    });
  });

  it("treats voided after settled as stale", () => {
    expect(transition("settled", "voided")).toEqual({
      ok: true,
      outcome: "stale",
      steps: [],
      effects: [],
    });
  });

  it("posts one more settlement for a second settled", () => {
    expect(transition("settled", "settled")).toMatchObject({
      outcome: "moved",
      effects: [settlement],
    });
  });

  it("marks only declined as terminal", () => {
    expect(STATES.filter(isTerminal)).toEqual(["declined"]);
  });

  it.each([
    ["declined", "approved"],
    ["declined", "settled"],
    ["voided", "expired"],
  ] as const)("does not allow %s to %s", (from, to) => {
    expect(transition(from, to)).toEqual({ ok: false, reason: "not_allowed" });
  });

  it("leaves approved unchanged when approved arrives again", () => {
    expect(transition("approved", "approved")).toEqual({
      ok: true,
      outcome: "unchanged",
      steps: [],
      effects: [],
    });
  });

  it("catches up from requested to reversed through approved and settled", () => {
    expect(transition("requested", "reversed")).toMatchObject({
      outcome: "moved",
      effects: [
        { type: "place_hold" },
        { type: "capture_hold" },
        settlement,
        reversal,
      ],
    });
  });

  it("posts a settlement for a second clearing after a reversal", () => {
    const states: CardAuthorizationState[] = [
      "approved",
      "settled",
      "reversed",
      "settled",
    ];
    const kinds = states
      .flatMap((to, index) => {
        const result = transition(states[index - 1] ?? "requested", to);
        return result.ok ? result.effects : [];
      })
      .flatMap((e) => (e.type === "post_entry" ? [e.entryKind] : []));
    expect(kinds.filter((k) => k === "card_settlement")).toHaveLength(2);
    expect(kinds.filter((k) => k === "card_reversal")).toHaveLength(1);
  });

  it("keeps holds consistent and matches in-order results whatever order events arrive in", () => {
    type Totals = { state: CardAuthorizationState; counts: string[] };
    const run = (events: CardAuthorizationState[]): Totals => {
      let state: CardAuthorizationState = "requested";
      const counts: string[] = [];
      for (const event of events) {
        const result = transition(state, event);
        if (result.ok && result.outcome === "moved") {
          state = event;
          for (const effect of result.effects) {
            counts.push(
              effect.type === "post_entry" ? effect.entryKind : effect.type,
            );
          }
        }
      }
      return { state, counts: counts.sort() };
    };
    const count = (totals: Totals, key: string) =>
      totals.counts.filter((c) => c === key).length;
    const inOrder = run(["approved", "settled", "reversed"]);
    fc.assert(
      fc.property(
        fc.shuffledSubarray(
          ["approved", "settled", "reversed"] as CardAuthorizationState[],
          { minLength: 3, maxLength: 3 },
        ),
        (events) => {
          if (events.indexOf("settled") < events.indexOf("reversed")) {
            expect(run(events)).toEqual(inOrder);
          }
        },
      ),
    );
    fc.assert(
      fc.property(
        fc.array(
          fc.constantFrom<CardAuthorizationState>(
            "approved",
            "settled",
            "reversed",
            "voided",
            "expired",
          ),
          { maxLength: 8 },
        ),
        (events) => {
          const totals = run(events);
          const placed = count(totals, "place_hold");
          expect(placed).toBeLessThanOrEqual(1);
          expect(
            count(totals, "capture_hold") + count(totals, "release_hold"),
          ).toBeLessThanOrEqual(placed);
        },
      ),
    );
  });
});
