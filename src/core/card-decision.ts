import {
  type CardAuthorizationEffect,
  type CardAuthorizationState,
  transition,
} from "@/core/card-authorization";
import type { CardEvent } from "@/core/events";
import {
  clearingHoldEvents,
  expiryHoldEvents,
  type HoldView,
} from "@/core/hold-actions";
import type { HoldEvent } from "@/core/holds";
import type { Cents } from "@/core/money";

export type CardAuthorizationView = {
  state: CardAuthorizationState;
  hold: HoldView | null;
};

export type CardEntryPlan = {
  kind: "card_settlement" | "card_reversal";
  amount: Cents;
  effectiveAt: Date;
};

export type CardDecision =
  | { outcome: "park" }
  | { outcome: "stale" }
  | {
      outcome: "apply";
      nextState: CardAuthorizationState;
      placeHold: { amount: Cents; placedAt: Date } | null;
      holdEvents: HoldEvent[];
      entry: CardEntryPlan | null;
    };

const PARK: CardDecision = { outcome: "park" };
const STALE: CardDecision = { outcome: "stale" };

function entryKindOf(
  effects: readonly CardAuthorizationEffect[],
): CardEntryPlan["kind"] | null {
  for (const effect of effects) {
    if (effect.type === "post_entry") {
      return effect.entryKind;
    }
  }
  return null;
}

function through(
  current: CardAuthorizationView,
  target: CardAuthorizationState,
  event: Exclude<CardEvent, { type: "card_authorization" }>,
): CardDecision {
  const moved = transition(current.state, target);
  if (!moved.ok || moved.outcome !== "moved") {
    return STALE;
  }
  if (moved.steps.length !== 1) {
    return PARK;
  }
  const kind = entryKindOf(moved.effects);
  const amount = event.type === "card_expiry" ? null : event.amount;
  const wantsCapture = moved.effects.some(
    (effect) => effect.type === "capture_hold",
  );
  let holdEvents: HoldEvent[] = [];
  if (current.hold !== null && amount !== null && wantsCapture) {
    holdEvents = clearingHoldEvents(current.hold, event.occurredAt, amount);
  }
  if (current.hold !== null && event.type === "card_expiry") {
    holdEvents = expiryHoldEvents(current.hold, event.occurredAt);
  }
  return {
    outcome: "apply",
    nextState: target,
    placeHold: null,
    holdEvents,
    entry:
      kind !== null && amount !== null
        ? { kind, amount, effectiveAt: event.occurredAt }
        : null,
  };
}

function clearing(
  current: CardAuthorizationView | null,
  event: Extract<CardEvent, { type: "card_clearing" }>,
): CardDecision {
  if (current === null) {
    return PARK;
  }
  return through(current, "settled", event);
}

function expiry(
  current: CardAuthorizationView | null,
  event: Extract<CardEvent, { type: "card_expiry" }>,
): CardDecision {
  if (current === null) {
    return PARK;
  }
  return through(current, "expired", event);
}

export function decideCardEvent(
  current: CardAuthorizationView | null,
  event: CardEvent,
): CardDecision {
  switch (event.type) {
    case "card_authorization":
      return current === null
        ? {
            outcome: "apply",
            nextState: "approved",
            placeHold: { amount: event.amount, placedAt: event.occurredAt },
            holdEvents: [],
            entry: null,
          }
        : STALE;
    case "card_clearing":
      return clearing(current, event);
    case "card_reversal":
      return current === null ? PARK : through(current, "reversed", event);
    case "card_expiry":
      return expiry(current, event);
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
