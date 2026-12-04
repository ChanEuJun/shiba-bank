import type { Cents } from "@/core/money";

export type RefundToMatch = {
  cardId: string;
  merchantDescriptor: string;
  amount: Cents;
  occurredAt: Date;
};

export type SettlementCandidate = {
  entryId: string;
  cardId: string;
  merchantDescriptor: string;
  amount: Cents;
  alreadyLinked: Cents;
  settledAt: Date;
};

export type RefundMatch =
  | { kind: "auto"; entryId: string; rule: "card_descriptor_amount" }
  | { kind: "unlinked"; reason: "no_candidate" }
  | { kind: "unlinked"; reason: "ambiguous"; candidateIds: string[] };

export function unlinkedAmount(candidate: SettlementCandidate): Cents {
  return candidate.amount - candidate.alreadyLinked;
}

function normaliseDescriptor(descriptor: string): string {
  return descriptor.trim().toLowerCase();
}

function qualifies(
  refund: RefundToMatch,
  candidate: SettlementCandidate,
): boolean {
  return (
    candidate.cardId === refund.cardId &&
    normaliseDescriptor(candidate.merchantDescriptor) ===
      normaliseDescriptor(refund.merchantDescriptor) &&
    candidate.settledAt.getTime() <= refund.occurredAt.getTime() &&
    refund.amount <= unlinkedAmount(candidate)
  );
}

export function matchRefund(
  refund: RefundToMatch,
  candidates: readonly SettlementCandidate[],
): RefundMatch {
  const qualifying = candidates
    .filter((candidate) => qualifies(refund, candidate))
    .sort(
      (a, b) =>
        a.settledAt.getTime() - b.settledAt.getTime() ||
        a.entryId.localeCompare(b.entryId),
    );
  const [first, second] = qualifying;
  if (first === undefined) {
    return { kind: "unlinked", reason: "no_candidate" };
  }
  if (second === undefined) {
    return {
      kind: "auto",
      entryId: first.entryId,
      rule: "card_descriptor_amount",
    };
  }
  return {
    kind: "unlinked",
    reason: "ambiguous",
    candidateIds: qualifying.map((candidate) => candidate.entryId),
  };
}
