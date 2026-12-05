import { describe, expect, it } from "vitest";
import {
  clearingHoldEvents,
  expiryHoldEvents,
  type HoldView,
  orderedAt,
  releaseRemainingEvents,
} from "@/core/hold-actions";
import type { HoldEvent } from "@/core/holds";

const PLACED = new Date("2026-12-01T00:00:00.000Z");
const LATER = new Date("2026-12-02T00:00:00.000Z");
const LATEST = new Date("2026-12-03T00:00:00.000Z");

function view(amount: bigint, events: HoldEvent[] = []): HoldView {
  return { hold: { amount, placedAt: PLACED, source: "card_auth" }, events };
}

describe("hold actions", () => {
  it("never orders an event before the hold's placement or its last event", () => {
    const early = new Date("2026-11-01T00:00:00.000Z");
    expect(orderedAt(view(10n), early)).toEqual(PLACED);
    const withEvent = view(10n, [
      { type: "captured", amount: 1n, effectiveAt: LATEST },
    ]);
    expect(orderedAt(withEvent, LATER)).toEqual(LATEST);
    expect(orderedAt(view(10n), LATEST)).toEqual(LATEST);
  });

  it("captures the clearing and releases the remainder", () => {
    expect(clearingHoldEvents(view(80n), LATER, 65n)).toEqual([
      { type: "captured", amount: 65n, effectiveAt: LATER },
      { type: "released", amount: 15n, effectiveAt: LATER },
    ]);
  });

  it("captures only what is held when the clearing is larger", () => {
    expect(clearingHoldEvents(view(80n), LATER, 100n)).toEqual([
      { type: "captured", amount: 80n, effectiveAt: LATER },
    ]);
  });

  it("captures everything and releases nothing when the clearing equals the hold", () => {
    expect(clearingHoldEvents(view(80n), LATER, 80n)).toEqual([
      { type: "captured", amount: 80n, effectiveAt: LATER },
    ]);
  });

  it("does nothing for a hold that is no longer active", () => {
    const closed = view(80n, [
      { type: "captured", amount: 80n, effectiveAt: LATER },
    ]);
    expect(clearingHoldEvents(closed, LATEST, 10n)).toEqual([]);
    expect(releaseRemainingEvents(closed, LATEST)).toEqual([]);
    expect(expiryHoldEvents(closed, LATEST)).toEqual([]);
  });

  it("does nothing for a hold that expired by time", () => {
    const old = new Date("2026-12-20T00:00:00.000Z");
    expect(clearingHoldEvents(view(80n), old, 10n)).toEqual([]);
  });

  it("releases what remains", () => {
    const partly = view(80n, [
      { type: "captured", amount: 30n, effectiveAt: LATER },
    ]);
    expect(releaseRemainingEvents(partly, LATEST)).toEqual([
      { type: "released", amount: 50n, effectiveAt: LATEST },
    ]);
  });

  it("expires an active hold", () => {
    expect(expiryHoldEvents(view(80n), LATER)).toEqual([
      { type: "expired", effectiveAt: LATER },
    ]);
  });
});
