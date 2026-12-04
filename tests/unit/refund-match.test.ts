import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  matchRefund,
  type RefundToMatch,
  type SettlementCandidate,
  unlinkedAmount,
} from "@/core/refund-match";

const refund: RefundToMatch = {
  cardId: "card_1",
  merchantDescriptor: "ACME COFFEE",
  amount: 500n,
  occurredAt: new Date("2026-03-10T12:00:00Z"),
};

function candidate(
  overrides: Partial<SettlementCandidate> = {},
): SettlementCandidate {
  return {
    entryId: "e1",
    cardId: "card_1",
    merchantDescriptor: "ACME COFFEE",
    amount: 1000n,
    alreadyLinked: 0n,
    settledAt: new Date("2026-03-05T12:00:00Z"),
    ...overrides,
  };
}

describe("matchRefund", () => {
  it("links automatically when exactly one candidate matches", () => {
    expect(matchRefund(refund, [candidate()])).toEqual({
      kind: "auto",
      entryId: "e1",
      rule: "card_descriptor_amount",
    });
  });

  it("does not match a different card", () => {
    expect(matchRefund(refund, [candidate({ cardId: "card_2" })])).toEqual({
      kind: "unlinked",
      reason: "no_candidate",
    });
  });

  it("does not match a different descriptor", () => {
    expect(
      matchRefund(refund, [candidate({ merchantDescriptor: "OTHER" })]),
    ).toEqual({ kind: "unlinked", reason: "no_candidate" });
  });

  it("matches a descriptor that differs only in case and whitespace", () => {
    expect(
      matchRefund(refund, [candidate({ merchantDescriptor: "  acme Coffee " })])
        .kind,
    ).toBe("auto");
  });

  it("does not match when the refund exceeds the unrefunded remainder", () => {
    expect(
      matchRefund(refund, [candidate({ amount: 1000n, alreadyLinked: 600n })]),
    ).toEqual({ kind: "unlinked", reason: "no_candidate" });
  });

  it("matches when the refund equals the unrefunded remainder", () => {
    expect(
      matchRefund(refund, [candidate({ amount: 1000n, alreadyLinked: 500n })])
        .kind,
    ).toBe("auto");
  });

  it("does not match a settlement after the refund", () => {
    expect(
      matchRefund(refund, [
        candidate({ settledAt: new Date("2026-03-11T00:00:00Z") }),
      ]),
    ).toEqual({ kind: "unlinked", reason: "no_candidate" });
  });

  it("matches a settlement at exactly the refund time", () => {
    expect(
      matchRefund(refund, [candidate({ settledAt: refund.occurredAt })]).kind,
    ).toBe("auto");
  });

  it("orders equal settlement times by entry id whatever the input order", () => {
    const at = new Date("2026-03-02T00:00:00Z");
    const a = candidate({ entryId: "a", settledAt: at });
    const b = candidate({ entryId: "b", settledAt: at });
    const expected = {
      kind: "unlinked",
      reason: "ambiguous",
      candidateIds: ["a", "b"],
    };
    expect(matchRefund(refund, [a, b])).toEqual(expected);
    expect(matchRefund(refund, [b, a])).toEqual(expected);
  });

  it("reports no candidate for an empty list", () => {
    expect(matchRefund(refund, [])).toEqual({
      kind: "unlinked",
      reason: "no_candidate",
    });
  });

  it("is ambiguous with two qualifying candidates, oldest first", () => {
    const newer = candidate({
      entryId: "newer",
      settledAt: new Date("2026-03-08T00:00:00Z"),
    });
    const older = candidate({
      entryId: "older",
      settledAt: new Date("2026-03-02T00:00:00Z"),
    });
    expect(matchRefund(refund, [newer, older])).toEqual({
      kind: "unlinked",
      reason: "ambiguous",
      candidateIds: ["older", "newer"],
    });
  });
});

describe("unlinkedAmount", () => {
  it("is the amount minus what is already linked", () => {
    expect(
      unlinkedAmount(candidate({ amount: 1000n, alreadyLinked: 300n })),
    ).toBe(700n);
  });
});

const dateArb = fc
  .integer({ min: 0, max: 4 })
  .map((day) => new Date(Date.UTC(2026, 0, 1 + day)));
const descriptorArb = fc.constantFrom("ACME", " acme ", "Other");
const cardArb = fc.constantFrom("card_1", "card_2");
const candidatesArb = fc.array(
  fc.record({
    cardId: cardArb,
    merchantDescriptor: descriptorArb,
    amount: fc.bigInt({ min: 1n, max: 10n }),
    alreadyLinked: fc.bigInt({ min: 0n, max: 15n }),
    settledAt: dateArb,
  }),
  { maxLength: 8 },
);
const refundArb = fc.record({
  cardId: cardArb,
  merchantDescriptor: descriptorArb,
  amount: fc.bigInt({ min: 1n, max: 10n }),
  occurredAt: dateArb,
});

function oracleIds(
  r: RefundToMatch,
  cs: readonly SettlementCandidate[],
): string[] {
  return cs
    .filter(
      (c) =>
        c.cardId === r.cardId &&
        c.merchantDescriptor.trim().toLowerCase() ===
          r.merchantDescriptor.trim().toLowerCase() &&
        c.settledAt.getTime() <= r.occurredAt.getTime() &&
        c.amount - c.alreadyLinked >= r.amount,
    )
    .sort(
      (x, y) =>
        x.settledAt.getTime() - y.settledAt.getTime() ||
        x.entryId.localeCompare(y.entryId),
    )
    .map((c) => c.entryId);
}

describe("matchRefund properties", () => {
  it("agrees with an independent oracle on every outcome", () => {
    fc.assert(
      fc.property(refundArb, candidatesArb, (r, raw) => {
        const cs = raw.map((c, index) => ({ ...c, entryId: `e${index}` }));
        const expected = oracleIds(r, cs);
        const result = matchRefund(r, cs);
        if (expected.length === 0) {
          return result.kind === "unlinked" && result.reason === "no_candidate";
        }
        if (expected.length === 1) {
          return result.kind === "auto" && result.entryId === expected[0];
        }
        return (
          result.kind === "unlinked" &&
          result.reason === "ambiguous" &&
          JSON.stringify(result.candidateIds) === JSON.stringify(expected)
        );
      }),
      { numRuns: 500 },
    );
  });

  it("an auto match names a candidate whose remaining amount covers the refund", () => {
    fc.assert(
      fc.property(refundArb, candidatesArb, (r, raw) => {
        const cs = raw.map((c, index) => ({ ...c, entryId: `e${index}` }));
        const result = matchRefund(r, cs);
        if (result.kind !== "auto") {
          return true;
        }
        const chosen = cs.find((c) => c.entryId === result.entryId);
        return chosen !== undefined && unlinkedAmount(chosen) >= r.amount;
      }),
    );
  });
});
