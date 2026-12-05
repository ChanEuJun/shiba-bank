import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decideAchEvent, type TransferView } from "@/core/ach-decision";
import {
  type TransferDirection,
  type TransferState,
  transition,
} from "@/core/ach-transfer";
import type { AchEvent, TransferEvent } from "@/core/events";

const PLACED = new Date("2026-12-01T00:00:00.000Z");
const SETTLED = new Date("2026-12-02T10:00:00.000Z");
const AT = new Date("2026-12-03T10:00:00.000Z");

function transferEvent(type: TransferEvent["type"], at = AT): TransferEvent {
  return {
    type,
    businessId: "1",
    occurredAt: at,
    providerTransferId: "tr",
    amount: 50n,
  };
}

function view(
  direction: TransferDirection,
  state: TransferState,
  extra: Partial<TransferView> = {},
): TransferView {
  return {
    direction,
    state,
    settledAt: null,
    hold:
      direction === "outbound_payment"
        ? {
            hold: { amount: 50n, placedAt: PLACED, source: "ach_out" },
            events: [],
          }
        : null,
    ...extra,
  };
}

describe("inbound credit", () => {
  it("posts an ach_credit_in entry and touches no transfer", () => {
    const credit: AchEvent = {
      type: "credit_received",
      businessId: "1",
      occurredAt: AT,
      amount: 500n,
    };
    expect(decideAchEvent(null, credit)).toEqual({
      outcome: "apply",
      nextState: null,
      steps: [],
      holdEvents: [],
      entry: {
        kind: "ach_credit_in",
        amount: 500n,
        effectiveAt: AT,
        returns: null,
      },
      settledAt: null,
      availableAt: null,
      returnedAt: null,
    });
  });
});

describe("transfer events", () => {
  it("parks an event for a transfer we do not know", () => {
    expect(decideAchEvent(null, transferEvent("pull_settled"))).toEqual({
      outcome: "park",
    });
  });

  it("records but does not apply an event whose direction does not match the transfer", () => {
    expect(
      decideAchEvent(
        view("outbound_payment", "created"),
        transferEvent("pull_settled"),
      ),
    ).toEqual({ outcome: "stale" });
    expect(
      decideAchEvent(
        view("funding_pull", "created"),
        transferEvent("outbound_submitted"),
      ),
    ).toEqual({ outcome: "stale" });
  });

  it("releases the hold and posts the debit when an outbound payment is submitted", () => {
    expect(
      decideAchEvent(
        view("outbound_payment", "created"),
        transferEvent("outbound_submitted"),
      ),
    ).toEqual({
      outcome: "apply",
      nextState: "submitted",
      steps: [{ from: "created", to: "submitted", inferred: false }],
      holdEvents: [{ type: "released", amount: 50n, effectiveAt: AT }],
      entry: {
        kind: "ach_out_submitted",
        amount: 50n,
        effectiveAt: AT,
        returns: null,
      },
      settledAt: null,
      availableAt: null,
      returnedAt: null,
    });
  });

  it("settles an outbound payment without an entry", () => {
    const decision = decideAchEvent(
      view("outbound_payment", "submitted"),
      transferEvent("outbound_settled"),
    );
    expect(decision).toMatchObject({
      outcome: "apply",
      nextState: "settled",
      entry: null,
      settledAt: AT,
      availableAt: null,
    });
  });

  it("returns an outbound payment and links the return to the submission", () => {
    expect(
      decideAchEvent(
        view("outbound_payment", "settled", { settledAt: SETTLED }),
        transferEvent("outbound_returned"),
      ),
    ).toMatchObject({
      outcome: "apply",
      nextState: "returned",
      entry: {
        kind: "ach_out_returned",
        amount: 50n,
        returns: "ach_out_submitted",
      },
      returnedAt: AT,
    });
  });

  it.each([
    ["outbound_settled", "created"],
    ["outbound_returned", "created"],
    ["outbound_returned", "held_for_review"],
  ] as const)("parks %s from %s because the submission was never seen", (type, state) => {
    expect(
      decideAchEvent(view("outbound_payment", state), transferEvent(type)),
    ).toEqual({ outcome: "park" });
  });

  it("posts the pull credit and sets availability two banking days later", () => {
    const decision = decideAchEvent(
      view("funding_pull", "submitted"),
      transferEvent("pull_settled", new Date("2026-12-03T10:00:00.000Z")),
    );
    expect(decision).toMatchObject({
      outcome: "apply",
      nextState: "settled",
      entry: { kind: "ach_pull_settled", amount: 50n, returns: null },
      settledAt: new Date("2026-12-03T10:00:00.000Z"),
      availableAt: new Date("2026-12-07T10:00:00.000Z"),
    });
  });

  it("catches a pull up through an inferred submission when it settles from created", () => {
    expect(
      decideAchEvent(
        view("funding_pull", "created"),
        transferEvent("pull_settled"),
      ),
    ).toMatchObject({
      outcome: "apply",
      steps: [
        { from: "created", to: "submitted", inferred: true },
        { from: "submitted", to: "settled", inferred: false },
      ],
      entry: { kind: "ach_pull_settled" },
    });
  });

  it("returns a settled pull and links the return to the settlement", () => {
    expect(
      decideAchEvent(
        view("funding_pull", "settled", { settledAt: SETTLED }),
        transferEvent("pull_returned"),
      ),
    ).toMatchObject({
      outcome: "apply",
      nextState: "returned",
      entry: {
        kind: "ach_pull_returned",
        returns: "ach_pull_settled",
      },
      returnedAt: AT,
      settledAt: null,
    });
  });

  it("posts nothing when a pull is returned before it settled", () => {
    expect(
      decideAchEvent(
        view("funding_pull", "submitted"),
        transferEvent("pull_returned"),
      ),
    ).toMatchObject({ outcome: "apply", nextState: "returned", entry: null });
  });

  it("never dates a return before the settlement", () => {
    const early = new Date("2026-12-01T00:00:00.000Z");
    expect(
      decideAchEvent(
        view("funding_pull", "settled", { settledAt: SETTLED }),
        transferEvent("pull_returned", early),
      ),
    ).toMatchObject({ returnedAt: SETTLED });
  });

  it("is a no-op for an event about an earlier step", () => {
    expect(
      decideAchEvent(
        view("funding_pull", "returned"),
        transferEvent("pull_settled"),
      ),
    ).toEqual({ outcome: "stale" });
    expect(
      decideAchEvent(
        view("outbound_payment", "settled"),
        transferEvent("outbound_submitted"),
      ),
    ).toEqual({ outcome: "stale" });
  });

  it("is a no-op when the transfer is already in the target state", () => {
    expect(
      decideAchEvent(
        view("funding_pull", "settled"),
        transferEvent("pull_settled"),
      ),
    ).toEqual({ outcome: "stale" });
  });

  it("records but does not apply an event the state machine does not allow", () => {
    expect(
      decideAchEvent(
        view("outbound_payment", "cancelled"),
        transferEvent("outbound_submitted"),
      ),
    ).toEqual({ outcome: "stale" });
  });

  it("never parks an event from a transfer that cannot reach its target", () => {
    const types = [
      "pull_settled",
      "pull_returned",
      "outbound_submitted",
      "outbound_settled",
      "outbound_returned",
    ] as const;
    const targets = {
      pull_settled: "settled",
      pull_returned: "returned",
      outbound_submitted: "submitted",
      outbound_settled: "settled",
      outbound_returned: "returned",
    } as const;
    const states: TransferState[] = [
      "created",
      "held_for_review",
      "submitted",
      "settled",
      "returned",
      "failed",
      "cancelled",
    ];
    fc.assert(
      fc.property(
        fc.constantFrom<TransferDirection>("outbound_payment", "funding_pull"),
        fc.constantFrom(...states),
        fc.constantFrom(...types),
        (direction, state, type) => {
          const moved = transition(direction, state, targets[type]);
          if (moved.ok) {
            return;
          }
          const decision = decideAchEvent(
            view(direction, state),
            transferEvent(type),
          );
          expect(decision.outcome).toBe("stale");
        },
      ),
    );
  });

  it.each([
    ["outbound_settled", "submitted"],
    ["outbound_returned", "settled"],
  ] as const)("leaves a hold alone on %s", (type, state) => {
    expect(
      decideAchEvent(view("outbound_payment", state), transferEvent(type)),
    ).toMatchObject({ outcome: "apply", holdEvents: [] });
  });
});
