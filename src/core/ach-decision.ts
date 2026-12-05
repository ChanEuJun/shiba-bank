import {
  type AchEntryKind,
  type TransferDirection,
  type TransferEffect,
  type TransferState,
  transition,
} from "@/core/ach-transfer";
import { fundsAvailableAt } from "@/core/banking-days";
import type { AchEvent, TransferEvent } from "@/core/events";
import { type HoldView, releaseRemainingEvents } from "@/core/hold-actions";
import type { HoldEvent } from "@/core/holds";
import type { Cents } from "@/core/money";
import type { Step } from "@/core/state-graph";

export type TransferView = {
  direction: TransferDirection;
  state: TransferState;
  settledAt: Date | null;
  hold: HoldView | null;
};

export type AchEntryPlan = {
  kind: AchEntryKind | "ach_credit_in";
  amount: Cents;
  effectiveAt: Date;
  returns: AchEntryKind | null;
};

export type AchDecision =
  | { outcome: "park" }
  | { outcome: "stale" }
  | {
      outcome: "apply";
      nextState: TransferState | null;
      steps: Step<TransferState>[];
      holdEvents: HoldEvent[];
      entry: AchEntryPlan | null;
      settledAt: Date | null;
      availableAt: Date | null;
      returnedAt: Date | null;
    };

const PARK: AchDecision = { outcome: "park" };

type Target = { direction: TransferDirection; state: TransferState };

function targetOf(event: TransferEvent): Target {
  switch (event.type) {
    case "pull_settled":
      return { direction: "funding_pull", state: "settled" };
    case "pull_returned":
      return { direction: "funding_pull", state: "returned" };
    case "outbound_submitted":
      return { direction: "outbound_payment", state: "submitted" };
    case "outbound_settled":
      return { direction: "outbound_payment", state: "settled" };
    case "outbound_returned":
      return { direction: "outbound_payment", state: "returned" };
    default: {
      const unreachable: never = event.type;
      return unreachable;
    }
  }
}

function returnedKind(kind: AchEntryKind): AchEntryKind | null {
  switch (kind) {
    case "ach_pull_returned":
      return "ach_pull_settled";
    case "ach_out_returned":
      return "ach_out_submitted";
    case "ach_pull_settled":
    case "ach_out_submitted":
      return null;
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

function entryKindOf(effects: readonly TransferEffect[]): AchEntryKind | null {
  for (const effect of effects) {
    if (effect.type === "post_entry") {
      return effect.entryKind;
    }
  }
  return null;
}

function inferredStepsCarryEffects(
  direction: TransferDirection,
  steps: readonly Step<TransferState>[],
): boolean {
  return steps.some((step) => {
    if (!step.inferred) {
      return false;
    }
    const moved = transition(direction, step.from, step.to);
    return moved.ok && moved.effects.length > 0;
  });
}

function maxDate(a: Date, b: Date): Date {
  return new Date(Math.max(a.getTime(), b.getTime()));
}

function transfer(
  current: TransferView | null,
  event: TransferEvent,
): AchDecision {
  const target = targetOf(event);
  if (current === null) {
    return PARK;
  }
  if (current.direction !== target.direction) {
    return { outcome: "stale" };
  }
  const moved = transition(current.direction, current.state, target.state);
  if (!moved.ok || moved.outcome !== "moved") {
    return { outcome: "stale" };
  }
  if (inferredStepsCarryEffects(current.direction, moved.steps)) {
    return PARK;
  }
  const kind = entryKindOf(moved.effects);
  const releases = moved.effects.some(
    (effect) => effect.type === "release_hold",
  );
  const holdEvents =
    releases && current.hold !== null
      ? releaseRemainingEvents(current.hold, event.occurredAt)
      : [];
  const settles = target.state === "settled";
  return {
    outcome: "apply",
    nextState: target.state,
    steps: moved.steps,
    holdEvents,
    entry:
      kind === null
        ? null
        : {
            kind,
            amount: event.amount,
            effectiveAt: event.occurredAt,
            returns: returnedKind(kind),
          },
    settledAt: settles ? event.occurredAt : null,
    availableAt:
      settles && current.direction === "funding_pull"
        ? fundsAvailableAt(event.occurredAt)
        : null,
    returnedAt:
      target.state === "returned"
        ? maxDate(event.occurredAt, current.settledAt ?? event.occurredAt)
        : null,
  };
}

export function decideAchEvent(
  current: TransferView | null,
  event: AchEvent,
): AchDecision {
  if (event.type === "credit_received") {
    return {
      outcome: "apply",
      nextState: null,
      steps: [],
      holdEvents: [],
      entry: {
        kind: "ach_credit_in",
        amount: event.amount,
        effectiveAt: event.occurredAt,
        returns: null,
      },
      settledAt: null,
      availableAt: null,
      returnedAt: null,
    };
  }
  return transfer(current, event);
}
