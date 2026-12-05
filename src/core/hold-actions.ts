import {
  applyClearing,
  type Hold,
  type HoldEvent,
  holdStatus,
} from "@/core/holds";
import type { Cents } from "@/core/money";

export type HoldView = { hold: Hold; events: readonly HoldEvent[] };

function latest(dates: readonly Date[]): Date {
  return new Date(Math.max(...dates.map((date) => date.getTime())));
}

export function orderedAt(view: HoldView, effectiveAt: Date): Date {
  return latest([
    effectiveAt,
    view.hold.placedAt,
    ...view.events.map((event) => event.effectiveAt),
  ]);
}

export function clearingHoldEvents(
  view: HoldView,
  effectiveAt: Date,
  clearingAmount: Cents,
): HoldEvent[] {
  const at = orderedAt(view, effectiveAt);
  const status = holdStatus(view.hold, view.events, at);
  const outcome = applyClearing(status.remaining, clearingAmount);
  const events: HoldEvent[] = [];
  if (outcome.captured > 0n) {
    events.push({
      type: "captured",
      amount: outcome.captured,
      effectiveAt: at,
    });
  }
  if (outcome.released > 0n) {
    events.push({
      type: "released",
      amount: outcome.released,
      effectiveAt: at,
    });
  }
  return events;
}

export function releaseRemainingEvents(
  view: HoldView,
  effectiveAt: Date,
): HoldEvent[] {
  const at = orderedAt(view, effectiveAt);
  const status = holdStatus(view.hold, view.events, at);
  if (status.state !== "active") {
    return [];
  }
  return [{ type: "released", amount: status.remaining, effectiveAt: at }];
}

export function expiryHoldEvents(
  view: HoldView,
  effectiveAt: Date,
): HoldEvent[] {
  const at = orderedAt(view, effectiveAt);
  const status = holdStatus(view.hold, view.events, at);
  if (status.state !== "active") {
    return [];
  }
  return [{ type: "expired", effectiveAt: at }];
}
