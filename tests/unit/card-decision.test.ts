import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type CardAuthorizationState,
  transition,
} from "@/core/card-authorization";
import {
  type CardAuthorizationView,
  type CardDecision,
  decideCardEvent,
} from "@/core/card-decision";
import type { CardEvent } from "@/core/events";

const PLACED = new Date("2026-12-01T00:00:00.000Z");
const AT = new Date("2026-12-03T00:00:00.000Z");

const base = {
  businessId: "1",
  occurredAt: AT,
  authorizationToken: "tok",
  cardId: "c",
  merchantDescriptor: "BAKERY",
};

function event<T extends CardEvent["type"]>(
  type: T,
  amount = 65n,
): Extract<CardEvent, { type: T }> {
  const built =
    type === "card_expiry" ? { type, ...base } : { type, ...base, amount };
  return built as Extract<CardEvent, { type: T }>;
}

function view(
  state: CardAuthorizationState,
  holdAmount: bigint | null = 80n,
): CardAuthorizationView {
  return {
    state,
    hold:
      holdAmount === null
        ? null
        : {
            hold: { amount: holdAmount, placedAt: PLACED, source: "card_auth" },
            events: [],
          },
  };
}

const PARK: CardDecision = { outcome: "park" };
const STALE: CardDecision = { outcome: "stale" };

describe("card authorization event", () => {
  it("creates an approved authorization and places a hold", () => {
    expect(decideCardEvent(null, event("card_authorization", 80n))).toEqual({
      outcome: "apply",
      nextState: "approved",
      placeHold: { amount: 80n, placedAt: AT },
      holdEvents: [],
      entry: null,
    });
  });

  it("is a no-op when the authorization already exists", () => {
    expect(
      decideCardEvent(view("approved"), event("card_authorization", 80n)),
    ).toEqual(STALE);
  });
});

describe("card clearing event", () => {
  it("is parked until its authorization exists", () => {
    expect(decideCardEvent(null, event("card_clearing"))).toEqual(PARK);
  });

  it("captures the hold, releases the remainder and posts the settlement", () => {
    expect(decideCardEvent(view("approved"), event("card_clearing"))).toEqual({
      outcome: "apply",
      nextState: "settled",
      placeHold: null,
      holdEvents: [
        { type: "captured", amount: 65n, effectiveAt: AT },
        { type: "released", amount: 15n, effectiveAt: AT },
      ],
      entry: { kind: "card_settlement", amount: 65n, effectiveAt: AT },
    });
  });

  it("posts a settlement without hold events when no hold is known", () => {
    expect(
      decideCardEvent(view("approved", null), event("card_clearing")),
    ).toMatchObject({ outcome: "apply", holdEvents: [] });
  });

  it.each([
    "settled",
    "reversed",
  ] as const)("posts another settlement from %s without touching the hold", (state) => {
    expect(decideCardEvent(view(state), event("card_clearing"))).toEqual({
      outcome: "apply",
      nextState: "settled",
      placeHold: null,
      holdEvents: [],
      entry: { kind: "card_settlement", amount: 65n, effectiveAt: AT },
    });
  });

  it.each([
    "voided",
    "expired",
  ] as const)("still posts a late clearing after %s and ends settled", (state) => {
    expect(decideCardEvent(view(state), event("card_clearing"))).toEqual({
      outcome: "apply",
      nextState: "settled",
      placeHold: null,
      holdEvents: [],
      entry: { kind: "card_settlement", amount: 65n, effectiveAt: AT },
    });
  });

  it("is parked from requested because approval was never seen", () => {
    expect(decideCardEvent(view("requested"), event("card_clearing"))).toEqual(
      PARK,
    );
  });

  it("is recorded but not applied from declined", () => {
    expect(decideCardEvent(view("declined"), event("card_clearing"))).toEqual(
      STALE,
    );
  });
});

describe("card reversal event", () => {
  it("is parked until its settlement exists", () => {
    expect(decideCardEvent(null, event("card_reversal"))).toEqual(PARK);
  });

  it.each([
    "approved",
    "voided",
    "expired",
  ] as const)("is parked from %s because no settlement was seen", (state) => {
    expect(decideCardEvent(view(state), event("card_reversal"))).toEqual(PARK);
  });

  it("is recorded but not applied from declined", () => {
    expect(decideCardEvent(view("declined"), event("card_reversal"))).toEqual(
      STALE,
    );
  });

  it.each([
    "settled",
    "reversed",
  ] as const)("posts a reversal from %s", (state) => {
    expect(decideCardEvent(view(state), event("card_reversal"))).toEqual({
      outcome: "apply",
      nextState: "reversed",
      placeHold: null,
      holdEvents: [],
      entry: { kind: "card_reversal", amount: 65n, effectiveAt: AT },
    });
  });
});

describe("card expiry event", () => {
  it("is parked until its authorization exists", () => {
    expect(decideCardEvent(null, event("card_expiry"))).toEqual(PARK);
  });

  it("expires the hold of an approved authorization", () => {
    expect(decideCardEvent(view("approved"), event("card_expiry"))).toEqual({
      outcome: "apply",
      nextState: "expired",
      placeHold: null,
      holdEvents: [{ type: "expired", effectiveAt: AT }],
      entry: null,
    });
  });

  it.each([
    "settled",
    "reversed",
    "expired",
    "declined",
    "voided",
  ] as const)("is a no-op from %s", (state) => {
    expect(decideCardEvent(view(state), event("card_expiry"))).toEqual(STALE);
  });

  it("is parked from requested because approval was never seen", () => {
    expect(decideCardEvent(view("requested"), event("card_expiry"))).toEqual(
      PARK,
    );
  });
});

const STATES: CardAuthorizationState[] = [
  "requested",
  "approved",
  "declined",
  "settled",
  "voided",
  "expired",
  "reversed",
];

const TARGETS = {
  card_authorization: "approved",
  card_clearing: "settled",
  card_reversal: "reversed",
  card_expiry: "expired",
} as const;

describe("card events the state machine does not allow", () => {
  it("are never parked, because no later event can make them allowed", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...STATES),
        fc.constantFrom(...(Object.keys(TARGETS) as (keyof typeof TARGETS)[])),
        fc.boolean(),
        (state, type, withHold) => {
          const moved = transition(state, TARGETS[type]);
          if (moved.ok) {
            return;
          }
          const decision = decideCardEvent(
            view(state, withHold ? 80n : null),
            event(type),
          );
          expect(decision.outcome).toBe("stale");
        },
      ),
    );
  });
});
