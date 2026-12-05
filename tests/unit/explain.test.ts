import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { balanceBreakdown, recordedBalance } from "@/core/balances";
import { fundsAvailableAt } from "@/core/banking-days";
import {
  type EntryFact,
  entryLabel,
  explainBreakdown,
  explainFigure,
  FIGURE_NAMES,
  type HoldFact,
  holdLabel,
  type OwnerFacts,
  type PullFact,
} from "@/core/explain";
import type { EntryKind } from "@/core/journal";

const base = new Date("2026-12-01T10:00:00.000Z").getTime();
const DAY = 86_400_000;
function at(days: number) {
  return new Date(base + days * DAY);
}

function entry(over: Partial<EntryFact> & { id: string }): EntryFact {
  return {
    kind: "ach_credit_in",
    direction: "credit",
    amount: 100n,
    effectiveAt: at(0),
    authorizationToken: null,
    providerTransferId: null,
    merchant: null,
    ...over,
  };
}

function cardHold(over: Partial<HoldFact> & { id: string }): HoldFact {
  return {
    hold: { amount: 8000n, placedAt: at(0), source: "card_auth" },
    events: [],
    sourceRef: "auth_1",
    merchant: "SHIBA SIM BAKERY",
    ...over,
  };
}

function facts(over: Partial<OwnerFacts>): OwnerFacts {
  return { entries: [], holds: [], pulls: [], now: at(1), ...over };
}

describe("explainFigure", () => {
  it("explains available as recorded minus the card hold, listing both", () => {
    const explanation = explainFigure(
      "available",
      facts({
        entries: [entry({ id: "1", amount: 50000n })],
        holds: [cardHold({ id: "7" })],
      }),
    );
    expect(explanation.total).toBe(42000n);
    expect(
      explanation.parts.map((p) => [p.kind, p.id, p.label, p.amount]),
    ).toEqual([
      ["entry", "1", "Deposit received", 50000n],
      ["hold", "7", "Card purchase at SHIBA SIM BAKERY", -8000n],
    ]);
  });

  it("lists a card hold with its expiry and an outbound hold with none", () => {
    const outbound = cardHold({
      id: "8",
      hold: { amount: 300n, placedAt: at(0), source: "ach_out" },
      merchant: null,
    });
    const card = explainFigure(
      "cardHolds",
      facts({ holds: [cardHold({ id: "7" }), outbound] }),
    );
    expect(card.parts).toEqual([
      {
        kind: "hold",
        id: "7",
        label: "Card purchase at SHIBA SIM BAKERY",
        amount: 8000n,
        expiresAt: at(7),
      },
    ]);
    const out = explainFigure(
      "outboundHolds",
      facts({ holds: [cardHold({ id: "7" }), outbound] }),
    );
    expect(out.parts).toEqual([
      {
        kind: "hold",
        id: "8",
        label: "Payment being sent",
        amount: 300n,
        expiresAt: null,
      },
    ]);
  });

  it("omits holds that have ended and counts debits as negative entries", () => {
    const ended = cardHold({
      id: "7",
      events: [{ type: "released", amount: 8000n, effectiveAt: at(0.5) }],
    });
    const explanation = explainFigure(
      "available",
      facts({
        entries: [
          entry({ id: "1", amount: 500n }),
          entry({ id: "2", direction: "debit", amount: 65n }),
        ],
        holds: [ended],
      }),
    );
    expect(explanation.parts.map((p) => p.amount)).toEqual([500n, -65n]);
    expect(explanation.total).toBe(435n);
  });

  it("lists a pull that is not yet spendable with the date it becomes spendable", () => {
    const settledAt = new Date("2026-12-04T10:00:00.000Z");
    const pull: PullFact = {
      id: "3",
      amount: 900n,
      settledAt,
      returnedAt: null,
    };
    const now = new Date("2026-12-04T12:00:00.000Z");
    const explanation = explainFigure(
      "notYetAvailable",
      facts({ pulls: [pull], now }),
    );
    expect(explanation.parts).toEqual([
      {
        kind: "pull",
        id: "3",
        label: "Transfer from your funding account, not yet spendable",
        amount: 900n,
        availableAt: fundsAvailableAt(settledAt),
      },
    ]);
    expect(
      explainFigure("available", facts({ pulls: [pull], now })).total,
    ).toBe(-900n);
    expect(
      explainFigure("notYetAvailable", facts({ pulls: [pull], now: at(30) }))
        .parts,
    ).toEqual([]);
  });
});

describe("labels", () => {
  it("names every entry kind in owner words, with the merchant when known", () => {
    const kinds: Record<EntryKind, string> = {
      ach_credit_in: "Deposit received",
      ach_pull_settled: "Transfer from your funding account",
      ach_pull_returned: "Funding transfer returned",
      ach_out_submitted: "Payment sent",
      ach_out_returned: "Payment returned",
      card_settlement: "Card purchase",
      card_reversal: "Card purchase reversed",
      correction: "Adjustment",
    };
    for (const [kind, label] of Object.entries(kinds)) {
      const entryKind = kind as EntryKind;
      expect(entryLabel(entryKind, null)).toBe(label);
    }
    expect(entryLabel("card_settlement", "CAFE")).toBe("Card purchase at CAFE");
    expect(entryLabel("card_reversal", "CAFE")).toBe(
      "Card purchase reversed at CAFE",
    );
    expect(holdLabel("card_auth", null)).toBe("Card purchase");
    expect(holdLabel("card_auth", "CAFE")).toBe("Card purchase at CAFE");
    expect(holdLabel("ach_out", "CAFE")).toBe("Payment being sent");
  });
});

describe("explainBreakdown", () => {
  it("is ok when every explanation matches the breakdown", () => {
    const input = facts({
      entries: [entry({ id: "1", amount: 50000n })],
      holds: [cardHold({ id: "7" })],
    });
    const balance = balanceBreakdown({
      recorded: 50000n,
      holds: input.holds,
      pulls: [],
      now: input.now,
    });
    const result = explainBreakdown(balance, input);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.explanations.available.total).toBe(42000n);
      expect(result.explanations.cardHolds.total).toBe(8000n);
    }
  });

  it("names the first figure whose explanation disagrees", () => {
    const input = facts({ entries: [entry({ id: "1", amount: 500n })] });
    const figures = [
      "available",
      "recorded",
      "cardHolds",
      "outboundHolds",
      "notYetAvailable",
    ] as const;
    for (const figure of figures) {
      const balance = {
        ...balanceBreakdown({
          recorded: 500n,
          holds: [],
          pulls: [],
          now: input.now,
        }),
        [figure]: 1n,
      };
      expect(explainBreakdown(balance, input)).toEqual({ ok: false, figure });
    }
  });
});

const day = fc.integer({ min: 0, max: 20 });
const cents = fc.bigInt({ min: 1n, max: 100_000n });

const entryArb = fc
  .record({
    id: fc.uuid(),
    direction: fc.constantFrom("credit" as const, "debit" as const),
    amount: cents,
    days: day,
  })
  .map(({ days, ...rest }) => entry({ ...rest, effectiveAt: at(days) }));

const holdEventArb = fc.oneof(
  fc.record({
    type: fc.constantFrom("captured" as const, "released" as const),
    amount: cents,
    effectiveAt: day.map(at),
  }),
  fc.record({
    type: fc.constant("expired" as const),
    effectiveAt: day.map(at),
  }),
);

const holdArb = fc
  .record({
    id: fc.uuid(),
    source: fc.constantFrom("card_auth" as const, "ach_out" as const),
    amount: cents,
    days: day,
    events: fc.array(holdEventArb, { maxLength: 3 }),
  })
  .map(({ days, source, amount, ...rest }) =>
    cardHold({ ...rest, hold: { amount, placedAt: at(days), source } }),
  );

const pullArb = fc
  .record({
    id: fc.uuid(),
    amount: cents,
    settled: day,
    returned: fc.option(day, { nil: null }),
  })
  .map(({ settled, returned, ...rest }) => ({
    ...rest,
    settledAt: at(settled),
    returnedAt: returned === null ? null : at(returned),
  }));

describe("explanations always add up", () => {
  it("lists parts that sum to every figure for any mix of entries, holds and pulls", () => {
    fc.assert(
      fc.property(
        fc.array(entryArb, { maxLength: 8 }),
        fc.array(holdArb, { maxLength: 6 }),
        fc.array(pullArb, { maxLength: 4 }),
        fc.integer({ min: 0, max: 30 }),
        (entries, holds, pulls, nowDays) => {
          const input: OwnerFacts = {
            entries,
            holds,
            pulls,
            now: at(nowDays),
          };
          const visible = {
            entries: entries.filter(
              (e) => e.effectiveAt.getTime() <= input.now.getTime(),
            ),
            holds,
            pulls: pulls.filter(
              (p) => p.settledAt.getTime() <= input.now.getTime(),
            ),
          };
          const balance = balanceBreakdown({
            recorded: recordedBalance(visible.entries),
            holds: visible.holds,
            pulls: visible.pulls,
            now: input.now,
          });
          const result = explainBreakdown(balance, {
            ...input,
            entries: visible.entries,
            pulls: visible.pulls,
          });
          expect(result.ok).toBe(true);
          if (result.ok) {
            for (const figure of FIGURE_NAMES) {
              const explanation = result.explanations[figure];
              expect(
                explanation.parts.reduce((sum, p) => sum + p.amount, 0n),
              ).toBe(balance[figure]);
            }
          }
        },
      ),
    );
  });
});
