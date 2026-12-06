import type { NormalisedEvent } from "@/core/events";
import type { Cents } from "@/core/money";

export type ReconProvider = "increase" | "lithic" | "fake";

export const RECON_PROVIDERS: readonly ReconProvider[] = [
  "increase",
  "lithic",
  "fake",
];

export function reconProviderOf(value: string): ReconProvider | null {
  return RECON_PROVIDERS.find((provider) => provider === value) ?? null;
}

export type RunStatus = "complete" | "partial" | "failed";

export function runStatus(
  attempted: readonly ReconProvider[],
  completed: ReadonlySet<ReconProvider>,
): RunStatus {
  const done = attempted.filter((provider) => completed.has(provider)).length;
  if (done === attempted.length) {
    return "complete";
  }
  return done === 0 ? "failed" : "partial";
}

export type Direction = "in" | "out";

export type ProviderCategory =
  | "standard"
  | "ach_transfer_intention"
  | "ach_transfer_return";

export type ProviderTransfer = {
  direction: "funding_pull" | "outbound_payment";
  settled: boolean;
};

export type ProviderRecord = {
  provider: ReconProvider;
  key: string;
  direction: Direction;
  amountCents: Cents;
  businessId: string | null;
  ref: string;
  category: ProviderCategory;
  transfer: ProviderTransfer | null;
};

export type OurRecord = {
  provider: ReconProvider;
  key: string;
  direction: Direction;
  amountCents: Cents;
  businessId: string | null;
  entryId: string;
};

export type BreakKind =
  | "missing_internally"
  | "missing_externally"
  | "amount_mismatch";

export type SignedAmount = { direction: Direction; amountCents: Cents };

export type ClassifiedBreak = {
  kind: BreakKind;
  provider: ReconProvider;
  providerRef: string;
  ourRef: string | null;
  businessId: string | null;
  detail: {
    provider?: SignedAmountText;
    ours?: SignedAmountText;
    providerRefs?: string[];
    entryIds?: string[];
    droppedEventId?: string;
  };
};

export type SignedAmountText = { direction: Direction; amount: string };

export type RecordStep = "clearing" | "return" | "credit" | "intention";

export function stepOf(
  event: NormalisedEvent,
): { step: RecordStep; direction: Direction } | null {
  switch (event.type) {
    case "card_clearing":
      return { step: "clearing", direction: "out" };
    case "card_reversal":
      return { step: "return", direction: "in" };
    case "credit_received":
      return { step: "credit", direction: "in" };
    case "pull_settled":
      return { step: "intention", direction: "in" };
    case "outbound_submitted":
      return { step: "intention", direction: "out" };
    case "pull_returned":
      return { step: "return", direction: "out" };
    case "outbound_returned":
      return { step: "return", direction: "in" };
    case "card_authorization":
    case "card_expiry":
    case "outbound_settled":
      return null;
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

export function cardKey(
  provider: ReconProvider,
  authorizationToken: string,
  step: "clearing" | "return",
): string {
  return `${provider}:card:${authorizationToken}:${step}`;
}

export function transferKey(
  provider: ReconProvider,
  providerTransferId: string,
  step: "intention" | "return",
): string {
  return `${provider}:ach:${providerTransferId}:${step}`;
}

export function creditKey(provider: ReconProvider, recordId: string): string {
  return `${provider}:credit:${recordId}`;
}

export function creditRecordId(
  provider: ReconProvider,
  eventId: string,
  event: NormalisedEvent,
): string | null {
  if (event.type !== "credit_received") {
    return null;
  }
  if (provider === "fake") {
    return eventId;
  }
  return event.providerRecordId ?? null;
}

export function ourRecordKey(
  provider: ReconProvider,
  eventId: string,
  event: NormalisedEvent,
): { key: string; direction: Direction } | null {
  const step = stepOf(event);
  if (step === null) {
    return null;
  }
  switch (event.type) {
    case "card_clearing":
    case "card_reversal":
      return {
        key: cardKey(
          provider,
          event.authorizationToken,
          step.step === "clearing" ? "clearing" : "return",
        ),
        direction: step.direction,
      };
    case "credit_received": {
      const recordId = creditRecordId(provider, eventId, event);
      return recordId === null
        ? null
        : { key: creditKey(provider, recordId), direction: step.direction };
    }
    case "pull_settled":
    case "outbound_submitted":
    case "pull_returned":
    case "outbound_returned":
      return {
        key: transferKey(
          provider,
          event.providerTransferId,
          step.step === "intention" ? "intention" : "return",
        ),
        direction: step.direction,
      };
    default:
      return null;
  }
}

export function isExpectedTiming(record: ProviderRecord): boolean {
  return (
    record.category !== "standard" &&
    record.transfer !== null &&
    record.transfer.direction === "funding_pull" &&
    !record.transfer.settled
  );
}

function signed(direction: Direction, amount: Cents): bigint {
  return direction === "in" ? amount : -amount;
}

function unsigned(net: bigint): SignedAmount {
  return net < 0n
    ? { direction: "out", amountCents: -net }
    : { direction: "in", amountCents: net };
}

type Side = {
  provider: ReconProvider;
  businessId: string | null;
  net: bigint;
  refs: string[];
};

function fold<T>(
  rows: readonly T[],
  view: (row: T) => {
    key: string;
    provider: ReconProvider;
    businessId: string | null;
    direction: Direction;
    amountCents: Cents;
    ref: string;
  },
): Map<string, Side> {
  const byKey = new Map<string, Side>();
  for (const row of rows) {
    const item = view(row);
    const amount = signed(item.direction, item.amountCents);
    const existing = byKey.get(item.key);
    if (existing === undefined) {
      byKey.set(item.key, {
        provider: item.provider,
        businessId: item.businessId,
        net: amount,
        refs: [item.ref],
      });
      continue;
    }
    existing.net += amount;
    existing.refs.push(item.ref);
    existing.businessId = existing.businessId ?? item.businessId;
  }
  return byKey;
}

function text(net: bigint): SignedAmountText {
  const value = unsigned(net);
  return { direction: value.direction, amount: value.amountCents.toString() };
}

export function classify(
  providerRows: readonly ProviderRecord[],
  ourRows: readonly OurRecord[],
  completed: ReadonlySet<ReconProvider>,
): ClassifiedBreak[] {
  const counted = providerRows.filter((row) => completed.has(row.provider));
  const theirs = fold(counted, (row) => row);
  const timing = new Map<string, boolean>();
  for (const row of counted) {
    timing.set(row.key, (timing.get(row.key) ?? true) && isExpectedTiming(row));
  }
  const ours = fold(
    ourRows.filter((row) => completed.has(row.provider)),
    (row) => ({ ...row, ref: row.entryId }),
  );
  const breaks: ClassifiedBreak[] = [];
  for (const [key, provider] of theirs) {
    const mine = ours.get(key);
    if (mine === undefined) {
      if (timing.get(key) === true) {
        continue;
      }
      breaks.push({
        kind: "missing_internally",
        provider: provider.provider,
        providerRef: key,
        ourRef: null,
        businessId: provider.businessId,
        detail: { provider: text(provider.net), providerRefs: provider.refs },
      });
      continue;
    }
    if (mine.net !== provider.net) {
      breaks.push({
        kind: "amount_mismatch",
        provider: provider.provider,
        providerRef: key,
        ourRef: mine.refs[0] ?? null,
        businessId: provider.businessId ?? mine.businessId,
        detail: {
          provider: text(provider.net),
          ours: text(mine.net),
          providerRefs: provider.refs,
          entryIds: mine.refs,
        },
      });
    }
  }
  for (const [key, mine] of ours) {
    if (theirs.has(key)) {
      continue;
    }
    breaks.push({
      kind: "missing_externally",
      provider: mine.provider,
      providerRef: key,
      ourRef: mine.refs[0] ?? null,
      businessId: mine.businessId,
      detail: { ours: text(mine.net), entryIds: mine.refs },
    });
  }
  return breaks;
}
