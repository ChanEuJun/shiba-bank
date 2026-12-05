import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decideAchEvent, type TransferView } from "@/core/ach-decision";
import type { TransferDirection } from "@/core/ach-transfer";
import {
  type CardAuthorizationView,
  decideCardEvent,
} from "@/core/card-decision";
import type { CardEvent, TransferEvent } from "@/core/events";
import { holdStatus } from "@/core/holds";

const DAY_MS = 86_400_000;
const START = new Date("2026-12-01T00:00:00.000Z");

function at(days: number): Date {
  return new Date(START.getTime() + days * DAY_MS);
}

type Replay<E> = { events: readonly E[]; apply: (event: E) => boolean };

function replay<E>({ events, apply }: Replay<E>): void {
  let waiting: E[] = [];
  for (const event of events) {
    if (!apply(event)) {
      waiting.push(event);
      continue;
    }
    let progressed = true;
    while (progressed) {
      progressed = false;
      const stillWaiting: E[] = [];
      for (const parked of waiting) {
        if (apply(parked)) {
          progressed = true;
        } else {
          stillWaiting.push(parked);
        }
      }
      waiting = stillWaiting;
    }
  }
}

function shuffled<E>(list: readonly E[]) {
  return fc.shuffledSubarray([...list], {
    minLength: list.length,
    maxLength: list.length,
  });
}

function runCard(order: readonly CardEvent[]) {
  const model: { current: CardAuthorizationView | null } = { current: null };
  let net = 0n;
  let placed = 0n;
  const fired: CardEvent[] = [];
  const applyOne = (event: CardEvent): boolean => {
    const decision = decideCardEvent(model.current, event);
    if (decision.outcome === "park") {
      return false;
    }
    fired.push(event);
    if (decision.outcome === "stale") {
      return true;
    }
    if (decision.placeHold !== null) {
      placed = decision.placeHold.amount;
      model.current = {
        state: decision.nextState,
        hold: {
          hold: {
            amount: decision.placeHold.amount,
            placedAt: decision.placeHold.placedAt,
            source: "card_auth",
          },
          events: [],
        },
      };
    } else if (model.current !== null) {
      const hold = model.current.hold;
      model.current = {
        state: decision.nextState,
        hold:
          hold === null
            ? null
            : {
                hold: hold.hold,
                events: [...hold.events, ...decision.holdEvents],
              },
      };
    }
    if (decision.entry !== null) {
      net +=
        decision.entry.kind === "card_settlement"
          ? decision.entry.amount
          : -decision.entry.amount;
    }
    return true;
  };
  replay({ events: order, apply: applyOne });
  return { net, placed, current: model.current };
}

const cardBase = {
  businessId: "1",
  authorizationToken: "tok",
  cardId: "c",
  merchantDescriptor: "BAKERY",
};

const cardScenario = fc
  .record({
    placed: fc.bigInt({ min: 1n, max: 1000n }),
    withAuthorization: fc.boolean(),
    clearings: fc.array(
      fc.record({
        amount: fc.bigInt({ min: 1n, max: 1500n }),
        day: fc.integer({ min: 1, max: 12 }),
      }),
      { maxLength: 3 },
    ),
    reversals: fc.array(
      fc.record({
        amount: fc.bigInt({ min: 1n, max: 1500n }),
        day: fc.integer({ min: 1, max: 12 }),
      }),
      { maxLength: 3 },
    ),
    expiryDay: fc.option(fc.integer({ min: 1, max: 12 }), { nil: null }),
  })
  .chain((scenario) => {
    const events: CardEvent[] = [
      ...(scenario.withAuthorization
        ? [
            {
              type: "card_authorization" as const,
              ...cardBase,
              occurredAt: at(0),
              amount: scenario.placed,
            },
          ]
        : []),
      ...scenario.clearings.map((c) => ({
        type: "card_clearing" as const,
        ...cardBase,
        occurredAt: at(c.day),
        amount: c.amount,
      })),
      ...scenario.reversals.map((r) => ({
        type: "card_reversal" as const,
        ...cardBase,
        occurredAt: at(r.day),
        amount: r.amount,
      })),
      ...(scenario.expiryDay === null
        ? []
        : [
            {
              type: "card_expiry" as const,
              businessId: "1",
              authorizationToken: "tok",
              occurredAt: at(scenario.expiryDay),
            },
          ]),
    ];
    return fc.tuple(fc.constant(scenario), shuffled(events), shuffled(events));
  });

function expectedCardNet(scenario: {
  withAuthorization: boolean;
  clearings: { amount: bigint }[];
  reversals: { amount: bigint }[];
}): bigint {
  if (!scenario.withAuthorization || scenario.clearings.length === 0) {
    return 0n;
  }
  const cleared = scenario.clearings.reduce((sum, c) => sum + c.amount, 0n);
  const reversed = scenario.reversals.reduce((sum, r) => sum + r.amount, 0n);
  return cleared - reversed;
}

function allowedCardStates(scenario: {
  withAuthorization: boolean;
  expiryDay: number | null;
  clearings: readonly unknown[];
  reversals: readonly unknown[];
}): (string | null)[] {
  if (!scenario.withAuthorization) {
    return [null];
  }
  if (scenario.clearings.length === 0) {
    return [scenario.expiryDay === null ? "approved" : "expired"];
  }
  if (scenario.reversals.length === 0) {
    return ["settled"];
  }
  return scenario.clearings.length === 1
    ? ["reversed"]
    : ["settled", "reversed"];
}

describe("card events in any order", () => {
  it("end in a state their contents allow", () => {
    fc.assert(
      fc.property(cardScenario, ([scenario, first, second]) => {
        const allowed = allowedCardStates(scenario);
        expect(allowed).toContain(runCard(first).current?.state ?? null);
        expect(allowed).toContain(runCard(second).current?.state ?? null);
      }),
      { numRuns: 400 },
    );
  });

  it("net the same money, whatever order they arrive in", () => {
    fc.assert(
      fc.property(cardScenario, ([scenario, first, second]) => {
        const expected = expectedCardNet(scenario);
        expect(runCard(first).net).toBe(expected);
        expect(runCard(second).net).toBe(expected);
      }),
      { numRuns: 400 },
    );
  });

  it("never capture and release more than was held", () => {
    fc.assert(
      fc.property(cardScenario, ([, order]) => {
        const { current, placed } = runCard(order);
        const hold = current?.hold;
        if (hold === null || hold === undefined) {
          return;
        }
        const status = holdStatus(hold.hold, hold.events, at(30));
        expect(status.captured + status.released).toBeLessThanOrEqual(placed);
        expect(status.captured).toBeLessThanOrEqual(placed);
      }),
      { numRuns: 400 },
    );
  });
});

function transferEvents(
  direction: TransferDirection,
  amount: bigint,
  present: readonly boolean[],
  days: readonly number[],
): TransferEvent[] {
  const types: TransferEvent["type"][] =
    direction === "funding_pull"
      ? ["pull_settled", "pull_returned"]
      : ["outbound_submitted", "outbound_settled", "outbound_returned"];
  return types.flatMap((type, index) =>
    present[index]
      ? [
          {
            type,
            businessId: "1",
            providerTransferId: "tr",
            amount,
            occurredAt: at(days[index] ?? 1),
          },
        ]
      : [],
  );
}

function runTransfer(
  direction: TransferDirection,
  order: readonly TransferEvent[],
) {
  let view: TransferView = {
    direction,
    state: "created",
    settledAt: null,
    hold:
      direction === "outbound_payment"
        ? {
            hold: { amount: 70n, placedAt: at(0), source: "ach_out" },
            events: [],
          }
        : null,
  };
  let net = 0n;
  const sign = {
    ach_pull_settled: 1n,
    ach_pull_returned: -1n,
    ach_out_submitted: -1n,
    ach_out_returned: 1n,
  } as const;
  const applyOne = (event: TransferEvent): boolean => {
    const decision = decideAchEvent(view, event);
    if (decision.outcome === "park") {
      return false;
    }
    if (decision.outcome === "apply") {
      view = {
        direction,
        state: decision.nextState ?? view.state,
        settledAt: decision.settledAt ?? view.settledAt,
        hold:
          view.hold === null
            ? null
            : {
                hold: view.hold.hold,
                events: [...view.hold.events, ...decision.holdEvents],
              },
      };
      if (decision.entry !== null && decision.entry.kind !== "ach_credit_in") {
        net += sign[decision.entry.kind] * decision.entry.amount;
      }
    }
    return true;
  };
  replay({ events: order, apply: applyOne });
  return { net, view };
}

const transferScenario = fc
  .record({
    direction: fc.constantFrom<TransferDirection>(
      "funding_pull",
      "outbound_payment",
    ),
    amount: fc.bigInt({ min: 1n, max: 70n }),
    present: fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }),
    days: fc.array(fc.integer({ min: 1, max: 12 }), {
      minLength: 3,
      maxLength: 3,
    }),
  })
  .chain((scenario) => {
    const events = transferEvents(
      scenario.direction,
      scenario.amount,
      scenario.present,
      scenario.days,
    );
    return fc.tuple(fc.constant(scenario), shuffled(events), shuffled(events));
  });

function expectedTransferNet(scenario: {
  direction: TransferDirection;
  amount: bigint;
  present: readonly boolean[];
}): bigint {
  const [first, , third] = scenario.present;
  if (scenario.direction === "funding_pull") {
    const [settled, returned] = scenario.present;
    return settled && !returned ? scenario.amount : 0n;
  }
  if (!first) {
    return 0n;
  }
  return third ? 0n : -scenario.amount;
}

function expectedTransferState(scenario: {
  direction: TransferDirection;
  present: readonly boolean[];
}): string {
  const [first, second, third] = scenario.present;
  if (scenario.direction === "funding_pull") {
    if (second) {
      return "returned";
    }
    return first ? "settled" : "created";
  }
  if (!first) {
    return "created";
  }
  if (third) {
    return "returned";
  }
  return second ? "settled" : "submitted";
}

describe("transfer events in any order", () => {
  it("end in the same state, whatever order they arrive in", () => {
    fc.assert(
      fc.property(transferScenario, ([scenario, first, second]) => {
        const expected = expectedTransferState(scenario);
        expect(runTransfer(scenario.direction, first).view.state).toBe(
          expected,
        );
        expect(runTransfer(scenario.direction, second).view.state).toBe(
          expected,
        );
      }),
      { numRuns: 400 },
    );
  });

  it("net the same money, whatever order they arrive in", () => {
    fc.assert(
      fc.property(transferScenario, ([scenario, first, second]) => {
        const expected = expectedTransferNet(scenario);
        expect(runTransfer(scenario.direction, first).net).toBe(expected);
        expect(runTransfer(scenario.direction, second).net).toBe(expected);
      }),
      { numRuns: 400 },
    );
  });

  it("never release more than the hold held", () => {
    fc.assert(
      fc.property(transferScenario, ([scenario, order]) => {
        const { view } = runTransfer(scenario.direction, order);
        if (view.hold === null) {
          return;
        }
        const status = holdStatus(view.hold.hold, view.hold.events, at(30));
        expect(status.released).toBeLessThanOrEqual(70n);
      }),
      { numRuns: 200 },
    );
  });
});
