import type { AchEntryKind } from "@/core/ach-transfer";
import type { Cents } from "@/core/money";

export type LedgerAccountKind =
  | "customer_deposits"
  | "card_settlement_clearing"
  | "ach_clearing"
  | "suspense"
  | "ops_adjustments";

export type EntryKind =
  | AchEntryKind
  | "ach_credit_in"
  | "card_settlement"
  | "card_reversal"
  | "correction";

export type Direction = "debit" | "credit";

export type JournalLine = {
  account: LedgerAccountKind;
  direction: Direction;
  amount: Cents;
};

export type CorrectionEffect = "credit_business" | "debit_business";

export type LinesInput =
  | { kind: Exclude<EntryKind, "correction">; amount: Cents }
  | { kind: "correction"; amount: Cents; effect: CorrectionEffect };

export type LinesResult =
  | { ok: true; lines: readonly [JournalLine, JournalLine] }
  | { ok: false; reason: "not_positive" };

type AccountPair = readonly [
  debit: LedgerAccountKind,
  credit: LedgerAccountKind,
];

const ACCOUNTS_BY_KIND = {
  ach_credit_in: ["ach_clearing", "customer_deposits"],
  ach_pull_settled: ["ach_clearing", "customer_deposits"],
  ach_pull_returned: ["customer_deposits", "ach_clearing"],
  ach_out_submitted: ["customer_deposits", "ach_clearing"],
  ach_out_returned: ["ach_clearing", "customer_deposits"],
  card_settlement: ["customer_deposits", "card_settlement_clearing"],
  card_reversal: ["card_settlement_clearing", "customer_deposits"],
} as const satisfies Record<Exclude<EntryKind, "correction">, AccountPair>;

const ACCOUNTS_BY_CORRECTION_EFFECT = {
  credit_business: ["ops_adjustments", "customer_deposits"],
  debit_business: ["customer_deposits", "ops_adjustments"],
} as const satisfies Record<CorrectionEffect, AccountPair>;

function accountsFor(input: LinesInput): AccountPair {
  return input.kind === "correction"
    ? ACCOUNTS_BY_CORRECTION_EFFECT[input.effect]
    : ACCOUNTS_BY_KIND[input.kind];
}

export function linesFor(input: LinesInput): LinesResult {
  if (input.amount <= 0n) {
    return { ok: false, reason: "not_positive" };
  }
  const [debit, credit] = accountsFor(input);
  return {
    ok: true,
    lines: [
      { account: debit, direction: "debit", amount: input.amount },
      { account: credit, direction: "credit", amount: input.amount },
    ],
  };
}

export function signedSum(
  lines: readonly { direction: Direction; amount: Cents }[],
): Cents {
  let total: Cents = 0n;
  for (const line of lines) {
    total += line.direction === "credit" ? line.amount : -line.amount;
  }
  return total;
}

export function isBalanced(lines: readonly JournalLine[]): boolean {
  return lines.length >= 2 && signedSum(lines) === 0n;
}

export function businessDelta(lines: readonly JournalLine[]): Cents {
  return signedSum(
    lines.filter((line) => line.account === "customer_deposits"),
  );
}
