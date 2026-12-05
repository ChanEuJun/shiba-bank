import { describe, expect, it } from "vitest";
import { type NormalisedEvent, parentKey } from "@/core/events";
import { decodeEvent, encodeEvent } from "@/db/event-codec";

const at = new Date("2026-12-04T12:00:00.000Z");

const card = {
  businessId: "1",
  occurredAt: at,
  authorizationToken: "tok",
  cardId: "9",
  merchantDescriptor: "BAKERY",
  amount: 80n,
};
const transfer = {
  businessId: "1",
  occurredAt: at,
  providerTransferId: "tr",
  amount: 5n,
};

const CLEARING: NormalisedEvent = { type: "card_clearing", ...card };

const EVENTS: NormalisedEvent[] = [
  { type: "card_authorization", ...card },
  CLEARING,
  { type: "card_reversal", ...card },
  {
    type: "card_expiry",
    businessId: "1",
    occurredAt: at,
    authorizationToken: "tok",
  },
  { type: "credit_received", businessId: "1", occurredAt: at, amount: 7n },
  { type: "pull_settled", ...transfer },
  { type: "pull_returned", ...transfer },
  { type: "outbound_submitted", ...transfer },
  { type: "outbound_settled", ...transfer },
  { type: "outbound_returned", ...transfer },
];

describe("event parent keys", () => {
  it("groups card events by authorization and transfer events by transfer", () => {
    expect(EVENTS.map(parentKey)).toEqual([
      "card:tok",
      "card:tok",
      "card:tok",
      "card:tok",
      null,
      "transfer:tr",
      "transfer:tr",
      "transfer:tr",
      "transfer:tr",
      "transfer:tr",
    ]);
  });
});

describe("event codec", () => {
  it.each(
    EVENTS.map((event) => [event.type, event] as const),
  )("round-trips %s through its stored form", (_type, event) => {
    const stored = JSON.parse(JSON.stringify(encodeEvent(event)));
    expect(decodeEvent(stored)).toEqual(event);
  });

  it("stores the parent key beside the event", () => {
    const [first] = EVENTS;
    if (first === undefined) throw new Error("no events");
    expect(encodeEvent(first)).toMatchObject({ key: "card:tok", amount: "80" });
  });

  it("refuses amounts that are not whole cents", () => {
    const stored = { ...encodeEvent(CLEARING), amount: "1.5" };
    expect(() => decodeEvent(stored)).toThrow();
  });
});
