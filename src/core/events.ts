import type { Cents } from "@/core/money";

type EventBase = { businessId: string; occurredAt: Date };

export type CardAuthorizationEvent = EventBase & {
  type: "card_authorization";
  authorizationToken: string;
  cardId: string;
  merchantDescriptor: string;
  amount: Cents;
};

export type CardClearingEvent = EventBase & {
  type: "card_clearing";
  authorizationToken: string;
  cardId: string;
  merchantDescriptor: string;
  amount: Cents;
};

export type CardReversalEvent = EventBase & {
  type: "card_reversal";
  authorizationToken: string;
  cardId: string;
  merchantDescriptor: string;
  amount: Cents;
};

export type CardExpiryEvent = EventBase & {
  type: "card_expiry";
  authorizationToken: string;
};

export type CardEvent =
  | CardAuthorizationEvent
  | CardClearingEvent
  | CardReversalEvent
  | CardExpiryEvent;

export type CreditReceivedEvent = EventBase & {
  type: "credit_received";
  amount: Cents;
  providerRecordId?: string;
};

export type TransferEventType =
  | "pull_settled"
  | "pull_returned"
  | "outbound_submitted"
  | "outbound_settled"
  | "outbound_returned";

export type TransferEvent = EventBase & {
  type: TransferEventType;
  providerTransferId: string;
  amount: Cents;
};

export type AchEvent = CreditReceivedEvent | TransferEvent;

export type NormalisedEvent = CardEvent | AchEvent;

export type IncomingEvent = {
  provider: string;
  eventId: string;
  payloadSha256: string;
  event: NormalisedEvent;
};

export function parentKey(event: NormalisedEvent): string | null {
  switch (event.type) {
    case "card_authorization":
    case "card_clearing":
    case "card_reversal":
    case "card_expiry":
      return `card:${event.authorizationToken}`;
    case "pull_settled":
    case "pull_returned":
    case "outbound_submitted":
    case "outbound_settled":
    case "outbound_returned":
      return `transfer:${event.providerTransferId}`;
    case "credit_received":
      return null;
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
