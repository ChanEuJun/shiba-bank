import type { Cents } from "@/core/money";

export type HoldSource = "card_auth" | "ach_out";

export type Hold = {
  amount: Cents;
  placedAt: Date;
  source: HoldSource;
};

export type HoldEvent =
  | { type: "captured"; amount: Cents; effectiveAt: Date }
  | { type: "released"; amount: Cents; effectiveAt: Date }
  | { type: "expired"; effectiveAt: Date };

export type HoldState = "active" | "captured" | "released" | "expired";

export type HoldStatus = {
  state: HoldState;
  remaining: Cents;
  captured: Cents;
  released: Cents;
};

export type HoldEventValidation =
  | { ok: true }
  | { ok: false; reason: "hold_closed" | "exceeds_remaining" | "not_positive" };

export type ClearingOutcome = {
  captured: Cents;
  released: Cents;
  overSettlement: Cents;
};

export const HOLD_LIFETIME_DAYS = 7;

const DAY_MS = 86_400_000;

export function holdExpiresAt(hold: Hold): Date | null {
  if (hold.source !== "card_auth") {
    return null;
  }
  return new Date(hold.placedAt.getTime() + HOLD_LIFETIME_DAYS * DAY_MS);
}

function expiresByTime(hold: Hold, now: Date): boolean {
  const expiresAt = holdExpiresAt(hold);
  return expiresAt !== null && expiresAt.getTime() <= now.getTime();
}

type EventEffect = { captured: Cents; released: Cents; expired: boolean };

function eventEffect(event: HoldEvent): EventEffect {
  switch (event.type) {
    case "captured":
      return { captured: event.amount, released: 0n, expired: false };
    case "released":
      return { captured: 0n, released: event.amount, expired: false };
    case "expired":
      return { captured: 0n, released: 0n, expired: true };
  }
}

export function holdStatus(
  hold: Hold,
  events: readonly HoldEvent[],
  now: Date,
): HoldStatus {
  let captured: Cents = 0n;
  let released: Cents = 0n;
  let expiredEvent = false;
  for (const event of events) {
    if (event.effectiveAt.getTime() > now.getTime()) {
      continue;
    }
    const effect = eventEffect(event);
    captured += effect.captured;
    released += effect.released;
    expiredEvent = expiredEvent || effect.expired;
  }
  const remaining = hold.amount - captured - released;
  if (remaining <= 0n) {
    return {
      state: captured > 0n ? "captured" : "released",
      remaining: 0n,
      captured,
      released,
    };
  }
  if (expiredEvent || expiresByTime(hold, now)) {
    return { state: "expired", remaining: 0n, captured, released };
  }
  return { state: "active", remaining, captured, released };
}

export function activeHoldAmount(
  hold: Hold,
  events: readonly HoldEvent[],
  now: Date,
): Cents {
  if (hold.placedAt.getTime() > now.getTime()) {
    return 0n;
  }
  const status = holdStatus(hold, events, now);
  return status.state === "active" ? status.remaining : 0n;
}

export function applyClearing(
  remaining: Cents,
  clearingAmount: Cents,
): ClearingOutcome {
  const captured = clearingAmount < remaining ? clearingAmount : remaining;
  return {
    captured,
    released: remaining - captured,
    overSettlement: clearingAmount - captured,
  };
}

export function validateHoldEvent(
  hold: Hold,
  events: readonly HoldEvent[],
  next: HoldEvent,
  now: Date,
): HoldEventValidation {
  const status = holdStatus(hold, events, now);
  if (status.state !== "active") {
    return { ok: false, reason: "hold_closed" };
  }
  if (next.type === "expired") {
    return { ok: true };
  }
  if (next.amount <= 0n) {
    return { ok: false, reason: "not_positive" };
  }
  if (next.amount > status.remaining) {
    return { ok: false, reason: "exceeds_remaining" };
  }
  return { ok: true };
}
