import {
  type BalanceBreakdown,
  type BalanceLine,
  balanceBreakdown,
  type FundingPull,
  type HoldWithEvents,
  recordedBalance,
} from "@/core/balances";
import type { Hold, HoldEvent } from "@/core/holds";

export type DeliveryOutcome =
  | "applied"
  | "parked"
  | "stale"
  | "duplicate"
  | "conflict";

export type TimelineLine = BalanceLine & { effectiveAt: Date };

export type TimelinePull = {
  transferKey: string;
  pull: FundingPull;
};

export type TimelineReturn = { transferKey: string; returnedAt: Date };

export type Effects = {
  lines: readonly TimelineLine[];
  holds: readonly { key: string; hold: Hold }[];
  holdEvents: readonly { holdKey: string; event: HoldEvent }[];
  pulls: readonly TimelinePull[];
  returns: readonly TimelineReturn[];
};

export const NO_EFFECTS: Effects = {
  lines: [],
  holds: [],
  holdEvents: [],
  pulls: [],
  returns: [],
};

export type DeliveryRow = {
  deliveryId: string;
  eventId: string;
  providerEventId: string;
  eventType: string;
  outcome: DeliveryOutcome;
  at: Date;
  parentKey: string | null;
  finalStatus: "applied" | "parked" | "stale" | "received";
};

export type TimelineInput = Omit<DeliveryRow, "finalStatus"> & {
  effects: Effects;
};

export type TimelineRow = TimelineInput & { balances: BalanceBreakdown };

function appliesEffects(outcome: DeliveryOutcome): boolean {
  return outcome === "applied" || outcome === "stale";
}

function merge(left: Effects, right: Effects): Effects {
  return {
    lines: [...left.lines, ...right.lines],
    holds: [...left.holds, ...right.holds],
    holdEvents: [...left.holdEvents, ...right.holdEvents],
    pulls: [...left.pulls, ...right.pulls],
    returns: [...left.returns, ...right.returns],
  };
}

export function attributeEffects(
  deliveries: readonly DeliveryRow[],
  effectsByEvent: ReadonlyMap<string, Effects>,
): TimelineInput[] {
  const seen = new Set<string>();
  const waiting = new Map<string, Effects>();
  const rows: TimelineInput[] = deliveries.map((delivery) => {
    const { finalStatus, ...rest } = delivery;
    const first = !seen.has(delivery.eventId);
    seen.add(delivery.eventId);
    const own = first
      ? (effectsByEvent.get(delivery.eventId) ?? NO_EFFECTS)
      : NO_EFFECTS;
    if (first && delivery.outcome === "parked" && finalStatus === "applied") {
      const key = delivery.parentKey ?? delivery.eventId;
      waiting.set(key, merge(waiting.get(key) ?? NO_EFFECTS, own));
      return { ...rest, effects: NO_EFFECTS };
    }
    if (!appliesEffects(delivery.outcome)) {
      return { ...rest, effects: NO_EFFECTS };
    }
    const released =
      delivery.parentKey === null ? undefined : waiting.get(delivery.parentKey);
    if (delivery.parentKey !== null) {
      waiting.delete(delivery.parentKey);
    }
    return {
      ...rest,
      effects: released === undefined ? own : merge(own, released),
    };
  });
  const last = rows.at(-1);
  if (last !== undefined) {
    let leftover: Effects = last.effects;
    for (const effects of waiting.values()) {
      leftover = merge(leftover, effects);
    }
    rows[rows.length - 1] = { ...last, effects: leftover };
  }
  return rows;
}

type HoldState = { hold: Hold; events: HoldEvent[] };

export function foldTimeline(inputs: readonly TimelineInput[]): TimelineRow[] {
  const lines: TimelineLine[] = [];
  const holds = new Map<string, HoldState>();
  const holdEvents = new Map<string, HoldEvent[]>();
  const pulls = new Map<string, FundingPull>();
  const returns = new Map<string, Date>();
  return inputs.map((input) => {
    if (appliesEffects(input.outcome)) {
      lines.push(...input.effects.lines);
      for (const { key, hold } of input.effects.holds) {
        holds.set(key, { hold, events: [] });
      }
      for (const { holdKey, event } of input.effects.holdEvents) {
        holdEvents.set(holdKey, [...(holdEvents.get(holdKey) ?? []), event]);
      }
      for (const { transferKey, pull } of input.effects.pulls) {
        pulls.set(transferKey, pull);
      }
      for (const { transferKey, returnedAt } of input.effects.returns) {
        returns.set(transferKey, returnedAt);
      }
    }
    const visible = lines.filter(
      (line) => line.effectiveAt.getTime() <= input.at.getTime(),
    );
    const withEvents: HoldWithEvents[] = [...holds.entries()].map(
      ([key, state]) => ({
        hold: state.hold,
        events: holdEvents.get(key) ?? [],
      }),
    );
    const currentPulls: FundingPull[] = [...pulls.entries()].map(
      ([key, pull]) => ({
        ...pull,
        returnedAt: returns.get(key) ?? pull.returnedAt,
      }),
    );
    return {
      ...input,
      balances: balanceBreakdown({
        recorded: recordedBalance(visible),
        holds: withEvents,
        pulls: currentPulls,
        now: input.at,
      }),
    };
  });
}
