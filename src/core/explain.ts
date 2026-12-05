import {
  type BalanceBreakdown,
  type FundingPull,
  type HoldWithEvents,
  pullNotYetAvailable,
} from "@/core/balances";
import { fundsAvailableAt } from "@/core/banking-days";
import { activeHoldAmount, holdExpiresAt } from "@/core/holds";
import { type Direction, type EntryKind, signedSum } from "@/core/journal";
import { type Cents, sumCents } from "@/core/money";

export type EntryFact = {
  id: string;
  kind: EntryKind;
  direction: Direction;
  amount: Cents;
  effectiveAt: Date;
  authorizationToken: string | null;
  providerTransferId: string | null;
  merchant: string | null;
};

export type HoldFact = HoldWithEvents & {
  id: string;
  sourceRef: string;
  merchant: string | null;
};

export type PullFact = FundingPull & { id: string };

export type OwnerFacts = {
  entries: readonly EntryFact[];
  holds: readonly HoldFact[];
  pulls: readonly PullFact[];
  now: Date;
};

export type FigureName =
  | "available"
  | "recorded"
  | "cardHolds"
  | "outboundHolds"
  | "notYetAvailable";

export const FIGURE_NAMES: readonly FigureName[] = [
  "available",
  "recorded",
  "cardHolds",
  "outboundHolds",
  "notYetAvailable",
];

export type ExplainPart =
  | { kind: "entry"; id: string; label: string; amount: Cents; at: Date }
  | {
      kind: "hold";
      id: string;
      label: string;
      amount: Cents;
      expiresAt: Date | null;
    }
  | {
      kind: "pull";
      id: string;
      label: string;
      amount: Cents;
      availableAt: Date;
    };

export type Explanation = {
  figure: FigureName;
  total: Cents;
  parts: readonly ExplainPart[];
};

export type ExplainResult =
  | { ok: true; explanations: Record<FigureName, Explanation> }
  | { ok: false; figure: FigureName };

function atMerchant(prefix: string, merchant: string | null): string {
  return merchant === null ? prefix : `${prefix} at ${merchant}`;
}

export function entryLabel(kind: EntryKind, merchant: string | null): string {
  switch (kind) {
    case "ach_credit_in":
      return "Deposit received";
    case "ach_pull_settled":
      return "Transfer from your funding account";
    case "ach_pull_returned":
      return "Funding transfer returned";
    case "ach_out_submitted":
      return "Payment sent";
    case "ach_out_returned":
      return "Payment returned";
    case "card_settlement":
      return atMerchant("Card purchase", merchant);
    case "card_reversal":
      return atMerchant("Card purchase reversed", merchant);
    case "correction":
      return "Adjustment";
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

export function holdLabel(
  source: HoldFact["hold"]["source"],
  merchant: string | null,
): string {
  return source === "card_auth"
    ? atMerchant("Card purchase", merchant)
    : "Payment being sent";
}

function entryParts(facts: OwnerFacts): ExplainPart[] {
  return facts.entries.map((entry) => ({
    kind: "entry",
    id: entry.id,
    label: entryLabel(entry.kind, entry.merchant),
    amount: signedSum([entry]),
    at: entry.effectiveAt,
  }));
}

function holdParts(
  facts: OwnerFacts,
  source: HoldFact["hold"]["source"] | null,
  deduction: boolean,
): ExplainPart[] {
  const parts: ExplainPart[] = [];
  for (const fact of facts.holds) {
    if (source !== null && fact.hold.source !== source) {
      continue;
    }
    const active = activeHoldAmount(fact.hold, fact.events, facts.now);
    if (active > 0n) {
      parts.push({
        kind: "hold",
        id: fact.id,
        label: holdLabel(fact.hold.source, fact.merchant),
        amount: deduction ? -active : active,
        expiresAt: holdExpiresAt(fact.hold),
      });
    }
  }
  return parts;
}

function pullParts(facts: OwnerFacts, deduction: boolean): ExplainPart[] {
  const parts: ExplainPart[] = [];
  for (const pull of facts.pulls) {
    const waiting = pullNotYetAvailable(pull, facts.now);
    if (waiting > 0n) {
      parts.push({
        kind: "pull",
        id: pull.id,
        label: "Transfer from your funding account, not yet spendable",
        amount: deduction ? -waiting : waiting,
        availableAt: fundsAvailableAt(pull.settledAt),
      });
    }
  }
  return parts;
}

function partsFor(figure: FigureName, facts: OwnerFacts): ExplainPart[] {
  switch (figure) {
    case "recorded":
      return entryParts(facts);
    case "cardHolds":
      return holdParts(facts, "card_auth", false);
    case "outboundHolds":
      return holdParts(facts, "ach_out", false);
    case "notYetAvailable":
      return pullParts(facts, false);
    case "available":
      return [
        ...entryParts(facts),
        ...holdParts(facts, null, true),
        ...pullParts(facts, true),
      ];
    default: {
      const unreachable: never = figure;
      return unreachable;
    }
  }
}

export function explainFigure(
  figure: FigureName,
  facts: OwnerFacts,
): Explanation {
  const parts = partsFor(figure, facts);
  return { figure, total: sumCents(parts.map((part) => part.amount)), parts };
}

export function explainBreakdown(
  balance: BalanceBreakdown,
  facts: OwnerFacts,
): ExplainResult {
  const explanations: Record<FigureName, Explanation> = {
    available: explainFigure("available", facts),
    recorded: explainFigure("recorded", facts),
    cardHolds: explainFigure("cardHolds", facts),
    outboundHolds: explainFigure("outboundHolds", facts),
    notYetAvailable: explainFigure("notYetAvailable", facts),
  };
  for (const figure of FIGURE_NAMES) {
    if (explanations[figure].total !== balance[figure]) {
      return { ok: false, figure };
    }
  }
  return { ok: true, explanations };
}
