import {
  type Edge,
  type GraphTransition,
  transition as graphTransition,
} from "@/core/state-graph";

export type CardAuthorizationState =
  | "requested"
  | "approved"
  | "declined"
  | "settled"
  | "voided"
  | "expired"
  | "reversed";

export type CardAuthorizationEffect =
  | { type: "place_hold" }
  | { type: "capture_hold" }
  | { type: "release_hold" }
  | { type: "post_entry"; entryKind: "card_settlement" | "card_reversal" };

export type CardAuthorizationTransition = GraphTransition<
  CardAuthorizationState,
  CardAuthorizationEffect
>;

const placeHold: CardAuthorizationEffect = { type: "place_hold" };
const captureHold: CardAuthorizationEffect = { type: "capture_hold" };
const releaseHold: CardAuthorizationEffect = { type: "release_hold" };
const postSettlement: CardAuthorizationEffect = {
  type: "post_entry",
  entryKind: "card_settlement",
};
const postReversal: CardAuthorizationEffect = {
  type: "post_entry",
  entryKind: "card_reversal",
};

const EDGES: readonly Edge<CardAuthorizationState, CardAuthorizationEffect>[] =
  [
    { from: "requested", to: "approved", effects: [placeHold] },
    { from: "requested", to: "declined", effects: [] },
    {
      from: "approved",
      to: "settled",
      effects: [captureHold, postSettlement],
    },
    { from: "settled", to: "settled", effects: [postSettlement] },
    { from: "approved", to: "voided", effects: [releaseHold] },
    { from: "approved", to: "expired", effects: [releaseHold] },
    { from: "settled", to: "reversed", effects: [postReversal] },
    { from: "reversed", to: "reversed", effects: [postReversal] },
    { from: "reversed", to: "settled", effects: [postSettlement] },
    { from: "voided", to: "settled", effects: [postSettlement] },
    { from: "expired", to: "settled", effects: [postSettlement] },
  ];

const TERMINAL_STATES: readonly CardAuthorizationState[] = ["declined"];

export function isTerminal(state: CardAuthorizationState): boolean {
  return TERMINAL_STATES.includes(state);
}

export function transition(
  from: CardAuthorizationState,
  to: CardAuthorizationState,
): CardAuthorizationTransition {
  return graphTransition(EDGES, from, to);
}
