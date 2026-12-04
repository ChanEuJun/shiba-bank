import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  businessDelta,
  type EntryKind,
  isBalanced,
  type JournalLine,
  type LedgerAccountKind,
  type LinesInput,
  linesFor,
} from "@/core/journal";
import { MAX_AMOUNT } from "@/core/money";

const amountArb = fc.bigInt({ min: 1n, max: MAX_AMOUNT });

type Account = LedgerAccountKind;

const EXPECTED_ACCOUNTS: Record<
  Exclude<EntryKind, "correction">,
  readonly [Account, Account]
> = {
  ach_credit_in: ["ach_clearing", "customer_deposits"],
  ach_pull_settled: ["ach_clearing", "customer_deposits"],
  ach_pull_returned: ["customer_deposits", "ach_clearing"],
  ach_out_submitted: ["customer_deposits", "ach_clearing"],
  ach_out_returned: ["ach_clearing", "customer_deposits"],
  card_settlement: ["customer_deposits", "card_settlement_clearing"],
  card_reversal: ["card_settlement_clearing", "customer_deposits"],
};

const plainKinds = Object.keys(EXPECTED_ACCOUNTS).filter(isPlainKind);

function isPlainKind(kind: string): kind is keyof typeof EXPECTED_ACCOUNTS {
  return kind in EXPECTED_ACCOUNTS;
}

const inputArb: fc.Arbitrary<LinesInput> = fc.oneof(
  fc.record({ kind: fc.constantFrom(...plainKinds), amount: amountArb }),
  fc.record({
    kind: fc.constant("correction" as const),
    amount: amountArb,
    effect: fc.constantFrom(
      "credit_business" as const,
      "debit_business" as const,
    ),
  }),
);

function linesOf(input: LinesInput): readonly JournalLine[] {
  const result = linesFor(input);
  if (!result.ok) {
    throw new Error("expected lines");
  }
  return result.lines;
}

describe("linesFor", () => {
  it.each(plainKinds)("posts %s on the accounts of the chart", (kind) => {
    const [debit, credit] = EXPECTED_ACCOUNTS[kind];
    expect(linesOf({ kind, amount: 123n })).toEqual([
      { account: debit, direction: "debit", amount: 123n },
      { account: credit, direction: "credit", amount: 123n },
    ]);
  });

  it("debits ach_clearing and credits customer_deposits for an inbound credit", () => {
    expect(linesOf({ kind: "ach_credit_in", amount: 50_000n })).toEqual([
      { account: "ach_clearing", direction: "debit", amount: 50_000n },
      { account: "customer_deposits", direction: "credit", amount: 50_000n },
    ]);
  });

  it("debits customer_deposits and credits card_settlement_clearing for a card settlement", () => {
    expect(linesOf({ kind: "card_settlement", amount: 6500n })).toEqual([
      { account: "customer_deposits", direction: "debit", amount: 6500n },
      {
        account: "card_settlement_clearing",
        direction: "credit",
        amount: 6500n,
      },
    ]);
  });

  it("mirrors the settlement for a card reversal", () => {
    expect(linesOf({ kind: "card_reversal", amount: 6500n })).toEqual([
      {
        account: "card_settlement_clearing",
        direction: "debit",
        amount: 6500n,
      },
      { account: "customer_deposits", direction: "credit", amount: 6500n },
    ]);
  });

  it("posts a correction against ops_adjustments in the chosen direction", () => {
    expect(
      linesOf({ kind: "correction", amount: 100n, effect: "credit_business" }),
    ).toEqual([
      { account: "ops_adjustments", direction: "debit", amount: 100n },
      { account: "customer_deposits", direction: "credit", amount: 100n },
    ]);
    expect(
      linesOf({ kind: "correction", amount: 100n, effect: "debit_business" }),
    ).toEqual([
      { account: "customer_deposits", direction: "debit", amount: 100n },
      { account: "ops_adjustments", direction: "credit", amount: 100n },
    ]);
  });

  it("rejects zero and negative amounts", () => {
    expect(linesFor({ kind: "card_settlement", amount: 0n })).toEqual({
      ok: false,
      reason: "not_positive",
    });
    expect(
      linesFor({ kind: "correction", amount: -5n, effect: "debit_business" }),
    ).toEqual({ ok: false, reason: "not_positive" });
  });

  it("always returns a balanced pair whose business delta has the sign the kind implies", () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const lines = linesOf(input);
        expect(isBalanced(lines)).toBe(true);
        const delta = businessDelta(lines);
        const credits =
          input.kind === "correction"
            ? input.effect === "credit_business"
            : EXPECTED_ACCOUNTS[input.kind][1] === "customer_deposits";
        expect(delta).toBe(credits ? input.amount : -input.amount);
      }),
    );
  });
});

describe("isBalanced", () => {
  it("is false for a single line", () => {
    expect(
      isBalanced([{ account: "suspense", direction: "debit", amount: 0n }]),
    ).toBe(false);
  });

  it("is false when debits and credits differ", () => {
    expect(
      isBalanced([
        { account: "suspense", direction: "debit", amount: 10n },
        { account: "ach_clearing", direction: "credit", amount: 9n },
      ]),
    ).toBe(false);
  });

  it("is true for several lines that net to zero", () => {
    expect(
      isBalanced([
        { account: "suspense", direction: "debit", amount: 10n },
        { account: "ach_clearing", direction: "credit", amount: 4n },
        { account: "ops_adjustments", direction: "credit", amount: 6n },
      ]),
    ).toBe(true);
  });
});

describe("businessDelta", () => {
  it("ignores lines on other accounts", () => {
    expect(
      businessDelta([
        { account: "suspense", direction: "credit", amount: 10n },
        { account: "ach_clearing", direction: "debit", amount: 10n },
      ]),
    ).toBe(0n);
  });
});
