import {
  type EntryFact,
  entryLabel,
  type HoldFact,
  holdLabel,
  type OwnerFacts,
} from "@/core/explain";
import { holdExpiresAt, holdStatus } from "@/core/holds";
import { signedSum } from "@/core/journal";
import { type Cents, sumCents } from "@/core/money";

export type StepName =
  | "Authorised"
  | "Cleared"
  | "Reversed"
  | "Released"
  | "Expired"
  | "Received"
  | "Sent"
  | "Returned"
  | "Adjusted";

export type ItemStatus =
  | "open"
  | "paid"
  | "reversed"
  | "cancelled"
  | "expired"
  | "received"
  | "sent"
  | "returned"
  | "adjusted";

export type ItemStep = { name: StepName; at: Date; amount: Cents };

export type ActivityItem = {
  key: string;
  title: string;
  headline: Cents;
  status: ItemStatus;
  at: Date;
  steps: readonly ItemStep[];
};

export type DayGroup = { day: string; items: readonly ActivityItem[] };

type Standalone = { step: StepName; status: ItemStatus };

function standaloneWords(kind: EntryFact["kind"]): Standalone {
  switch (kind) {
    case "ach_credit_in":
    case "ach_pull_settled":
      return { step: "Received", status: "received" };
    case "ach_pull_returned":
    case "ach_out_returned":
      return { step: "Returned", status: "returned" };
    case "ach_out_submitted":
      return { step: "Sent", status: "sent" };
    case "card_settlement":
      return { step: "Cleared", status: "paid" };
    case "card_reversal":
      return { step: "Reversed", status: "reversed" };
    case "correction":
      return { step: "Adjusted", status: "adjusted" };
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

function entryActivityItem(entry: EntryFact): ActivityItem {
  const words = standaloneWords(entry.kind);
  const amount = signedSum([entry]);
  return {
    key: `e${entry.id}`,
    title: entryLabel(entry.kind, entry.merchant),
    headline: amount,
    status: words.status,
    at: entry.effectiveAt,
    steps: [{ name: words.step, at: entry.effectiveAt, amount: entry.amount }],
  };
}

function latest(dates: readonly Date[], fallback: Date): Date {
  if (dates.length === 0) {
    return fallback;
  }
  return new Date(Math.max(...dates.map((date) => date.getTime())));
}

type EndedWithoutClearing = {
  status: ItemStatus;
  step: ItemStep | null;
};

function endedWithoutClearing(fact: HoldFact, now: Date): EndedWithoutClearing {
  const state = holdStatus(fact.hold, fact.events, now).state;
  const placedAt = fact.hold.placedAt;
  const endedAt = (type: "released" | "expired", fallback: Date) =>
    latest(
      fact.events.filter((e) => e.type === type).map((e) => e.effectiveAt),
      fallback,
    );
  switch (state) {
    case "active":
      return { status: "open", step: null };
    case "captured":
      return { status: "paid", step: null };
    case "released":
      return {
        status: "cancelled",
        step: {
          name: "Released",
          at: endedAt("released", placedAt),
          amount: fact.hold.amount,
        },
      };
    case "expired":
      return {
        status: "expired",
        step: {
          name: "Expired",
          at: endedAt("expired", holdExpiresAt(fact.hold) ?? placedAt),
          amount: fact.hold.amount,
        },
      };
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

function cardActivityItem(
  fact: HoldFact,
  linked: readonly EntryFact[],
  now: Date,
): ActivityItem {
  const settlements = linked.filter((e) => e.kind === "card_settlement");
  const reversals = linked.filter((e) => e.kind === "card_reversal");
  const stepOf = (name: StepName, entry: EntryFact): ItemStep => ({
    name,
    at: entry.effectiveAt,
    amount: entry.amount,
  });
  const authorised: ItemStep = {
    name: "Authorised",
    at: fact.hold.placedAt,
    amount: fact.hold.amount,
  };
  const ended = endedWithoutClearing(fact, now);
  const steps = [
    authorised,
    ...settlements.map((e) => stepOf("Cleared", e)),
    ...reversals.map((e) => stepOf("Reversed", e)),
    ...(settlements.length === 0 && ended.step !== null ? [ended.step] : []),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const status: ItemStatus =
    reversals.length > 0
      ? "reversed"
      : settlements.length > 0
        ? "paid"
        : ended.status;
  const charged =
    settlements.length > 0
      ? sumCents(settlements.map((e) => e.amount))
      : fact.hold.amount;
  return {
    key: `h${fact.id}`,
    title: holdLabel(fact.hold.source, fact.merchant),
    headline: -charged,
    status,
    at: fact.hold.placedAt,
    steps,
  };
}

function outboundActivityItem(
  fact: HoldFact,
  linked: readonly EntryFact[],
  now: Date,
): ActivityItem {
  const submitted = linked.filter((e) => e.kind === "ach_out_submitted");
  const returned = linked.filter((e) => e.kind === "ach_out_returned");
  const stepOf = (name: StepName, entry: EntryFact): ItemStep => ({
    name,
    at: entry.effectiveAt,
    amount: entry.amount,
  });
  const ended = endedWithoutClearing(fact, now);
  const steps = [
    ...submitted.map((e) => stepOf("Sent", e)),
    ...returned.map((e) => stepOf("Returned", e)),
    ...(submitted.length === 0 && ended.step !== null ? [ended.step] : []),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const status: ItemStatus =
    returned.length > 0
      ? "returned"
      : submitted.length > 0
        ? "sent"
        : ended.status;
  const headline =
    returned.length > 0
      ? 0n
      : submitted.length > 0
        ? -sumCents(submitted.map((e) => e.amount))
        : -fact.hold.amount;
  const title =
    returned.length > 0
      ? entryLabel("ach_out_returned", fact.merchant)
      : submitted.length > 0
        ? entryLabel("ach_out_submitted", fact.merchant)
        : holdLabel(fact.hold.source, fact.merchant);
  return {
    key: `h${fact.id}`,
    title,
    headline,
    status,
    at: fact.hold.placedAt,
    steps,
  };
}

function newestFirst(a: ActivityItem, b: ActivityItem): number {
  const byTime = b.at.getTime() - a.at.getTime();
  if (byTime !== 0) {
    return byTime;
  }
  return b.key.localeCompare(a.key, "en", { numeric: true });
}

export function activityOf(facts: OwnerFacts): ActivityItem[] {
  const cardHolds = facts.holds.filter((h) => h.hold.source === "card_auth");
  const outboundHolds = facts.holds.filter((h) => h.hold.source === "ach_out");
  const cardTokens = new Set(cardHolds.map((h) => h.sourceRef));
  const outboundRefs = new Set(outboundHolds.map((h) => h.sourceRef));
  const cards = cardHolds.map((fact) =>
    cardActivityItem(
      fact,
      facts.entries.filter((e) => e.authorizationToken === fact.sourceRef),
      facts.now,
    ),
  );
  const outbounds = outboundHolds.map((fact) =>
    outboundActivityItem(
      fact,
      facts.entries.filter((e) => e.providerTransferId === fact.sourceRef),
      facts.now,
    ),
  );
  const standalone = facts.entries
    .filter((e) => {
      if (
        e.authorizationToken !== null &&
        cardTokens.has(e.authorizationToken)
      ) {
        return false;
      }
      if (
        e.providerTransferId !== null &&
        outboundRefs.has(e.providerTransferId)
      ) {
        return false;
      }
      return true;
    })
    .map(entryActivityItem);
  return [...cards, ...outbounds, ...standalone].sort(newestFirst);
}

export function dayOf(at: Date): string {
  return at.toISOString().slice(0, 10);
}

export function groupByDay(items: readonly ActivityItem[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const item of [...items].sort(newestFirst)) {
    const day = dayOf(item.at);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.day === day) {
      groups[groups.length - 1] = {
        day,
        items: [...last.items, item],
      };
    } else {
      groups.push({ day, items: [item] });
    }
  }
  return groups;
}

export function findActivityItem(
  items: readonly ActivityItem[],
  key: string,
): ActivityItem | null {
  return items.find((t) => t.key === key) ?? null;
}
