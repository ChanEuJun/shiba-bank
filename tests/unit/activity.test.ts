import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type ActivityItem,
  activityOf,
  dayOf,
  findActivityItem,
  groupByDay,
} from "@/core/activity";
import type { EntryFact, HoldFact, OwnerFacts } from "@/core/explain";
import type { EntryKind } from "@/core/journal";

const base = new Date("2026-12-01T10:00:00.000Z").getTime();
const HOUR = 3_600_000;
function at(hours: number) {
  return new Date(base + hours * HOUR);
}

function entry(over: Partial<EntryFact> & { id: string }): EntryFact {
  return {
    kind: "ach_credit_in",
    direction: "credit",
    amount: 50000n,
    effectiveAt: at(0),
    authorizationToken: null,
    providerTransferId: null,
    merchant: null,
    ...over,
  };
}

function hold(over: Partial<HoldFact> & { id: string }): HoldFact {
  return {
    hold: { amount: 8000n, placedAt: at(1), source: "card_auth" },
    events: [],
    sourceRef: "auth_1",
    merchant: "BAKERY",
    ...over,
  };
}

function facts(over: Partial<OwnerFacts>): OwnerFacts {
  return { entries: [], holds: [], pulls: [], now: at(100), ...over };
}

function only(list: readonly ActivityItem[]): ActivityItem {
  expect(list).toHaveLength(1);
  return list[0] as ActivityItem;
}

const settlement = entry({
  id: "2",
  kind: "card_settlement",
  direction: "debit",
  amount: 6500n,
  effectiveAt: at(49),
  authorizationToken: "auth_1",
  merchant: "BAKERY",
});
const reversal = entry({
  id: "3",
  kind: "card_reversal",
  direction: "credit",
  amount: 6500n,
  effectiveAt: at(50),
  authorizationToken: "auth_1",
  merchant: "BAKERY",
});

describe("card items", () => {
  it("is pending after authorisation with one step", () => {
    const t = only(
      activityOf(facts({ holds: [hold({ id: "7" })], now: at(2) })),
    );
    expect(t).toMatchObject({
      key: "h7",
      title: "Card purchase at BAKERY",
      headline: -8000n,
      status: "open",
      at: at(1),
    });
    expect(t.steps).toEqual([{ name: "Authorised", at: at(1), amount: 8000n }]);
  });

  it("is paid after clearing, showing what cleared rather than what was held", () => {
    const t = only(
      activityOf(
        facts({
          holds: [
            hold({
              id: "7",
              events: [
                { type: "captured", amount: 6500n, effectiveAt: at(49) },
                { type: "released", amount: 1500n, effectiveAt: at(49) },
              ],
            }),
          ],
          entries: [settlement],
        }),
      ),
    );
    expect(t.status).toBe("paid");
    expect(t.headline).toBe(-6500n);
    expect(t.steps.map((s) => [s.name, s.amount])).toEqual([
      ["Authorised", 8000n],
      ["Cleared", 6500n],
    ]);
  });

  it("is reversed after a reversal, authorised then cleared then reversed", () => {
    const t = only(
      activityOf(
        facts({
          holds: [hold({ id: "7" })],
          entries: [reversal, settlement],
        }),
      ),
    );
    expect(t.status).toBe("reversed");
    expect(t.headline).toBe(-6500n);
    expect(t.steps.map((s) => s.name)).toEqual([
      "Authorised",
      "Cleared",
      "Reversed",
    ]);
  });

  it("is cancelled when the hold was released without clearing", () => {
    const t = only(
      activityOf(
        facts({
          holds: [
            hold({
              id: "7",
              events: [
                { type: "released", amount: 3000n, effectiveAt: at(5) },
                { type: "released", amount: 5000n, effectiveAt: at(9) },
                { type: "expired", effectiveAt: at(60) },
              ],
            }),
          ],
        }),
      ),
    );
    expect(t.status).toBe("cancelled");
    expect(t.headline).toBe(-8000n);
    expect(t.steps.at(-1)).toEqual({
      name: "Released",
      at: at(9),
      amount: 8000n,
    });
  });

  it("is expired when it expires by time, with the expiry as the last step", () => {
    const t = only(
      activityOf(facts({ holds: [hold({ id: "7" })], now: at(1 + 24 * 8) })),
    );
    expect(t.status).toBe("expired");
    expect(t.steps.at(-1)).toEqual({
      name: "Expired",
      at: at(1 + 24 * 7),
      amount: 8000n,
    });
  });

  it("uses the expiry event time when the provider expired it", () => {
    const t = only(
      activityOf(
        facts({
          holds: [
            hold({
              id: "7",
              events: [{ type: "expired", effectiveAt: at(20) }],
            }),
          ],
        }),
      ),
    );
    expect(t.steps.at(-1)?.at).toEqual(at(20));
  });

  it("is paid when the hold was captured in full", () => {
    const t = only(
      activityOf(
        facts({
          holds: [
            hold({
              id: "7",
              events: [{ type: "captured", amount: 8000n, effectiveAt: at(3) }],
            }),
          ],
        }),
      ),
    );
    expect(t.status).toBe("paid");
    expect(t.steps).toHaveLength(1);
  });

  it("shows an outbound hold as pending until submitted or returned", () => {
    const pending = only(
      activityOf(
        facts({
          holds: [
            hold({
              id: "7",
              hold: { amount: 100n, placedAt: at(1), source: "ach_out" },
              sourceRef: "tr_1",
              merchant: null,
            }),
          ],
        }),
      ),
    );
    expect(pending).toMatchObject({
      key: "h7",
      status: "open",
      headline: -100n,
      title: "Payment being sent",
    });
    expect(pending.steps).toEqual([]);

    const completed = only(
      activityOf(
        facts({
          holds: [
            hold({
              id: "7",
              hold: { amount: 100n, placedAt: at(1), source: "ach_out" },
              sourceRef: "tr_1",
              merchant: null,
              events: [{ type: "released", amount: 100n, effectiveAt: at(2) }],
            }),
          ],
          entries: [
            entry({
              id: "2",
              kind: "ach_out_submitted",
              direction: "debit",
              amount: 100n,
              effectiveAt: at(2),
              providerTransferId: "tr_1",
            }),
          ],
        }),
      ),
    );
    expect(completed).toMatchObject({
      status: "sent",
      headline: -100n,
      title: "Payment sent",
    });
    expect(completed.steps.map((s) => s.name)).toEqual(["Sent"]);

    const returned = only(
      activityOf(
        facts({
          holds: [
            hold({
              id: "7",
              hold: { amount: 100n, placedAt: at(1), source: "ach_out" },
              sourceRef: "tr_1",
              merchant: null,
              events: [{ type: "released", amount: 100n, effectiveAt: at(2) }],
            }),
          ],
          entries: [
            entry({
              id: "2",
              kind: "ach_out_submitted",
              direction: "debit",
              amount: 100n,
              effectiveAt: at(2),
              providerTransferId: "tr_1",
            }),
            entry({
              id: "3",
              kind: "ach_out_returned",
              amount: 100n,
              effectiveAt: at(3),
              providerTransferId: "tr_1",
            }),
          ],
        }),
      ),
    );
    expect(returned).toMatchObject({
      status: "returned",
      headline: 0n,
      title: "Payment returned",
    });
    expect(returned.steps.map((s) => s.name)).toEqual(["Sent", "Returned"]);
  });
  it("shows steps in time order even when the events arrived out of order", () => {
    const early = entry({
      id: "2",
      kind: "card_settlement",
      direction: "debit",
      amount: 6500n,
      effectiveAt: at(0.5),
      authorizationToken: "auth_1",
    });
    const later = entry({
      id: "3",
      kind: "card_reversal",
      amount: 6500n,
      effectiveAt: at(2),
      authorizationToken: "auth_1",
    });
    const t = only(
      activityOf(
        facts({ holds: [hold({ id: "7" })], entries: [later, early] }),
      ),
    );
    expect(t.steps.map((s) => s.name)).toEqual([
      "Cleared",
      "Authorised",
      "Reversed",
    ]);
  });

  it("is paid once cleared even while the hold is still open, and adds no end step", () => {
    const t = only(
      activityOf(
        facts({
          holds: [
            hold({
              id: "7",
              events: [
                { type: "released", amount: 8000n, effectiveAt: at(60) },
              ],
            }),
          ],
          entries: [settlement],
        }),
      ),
    );
    expect(t.status).toBe("paid");
    expect(t.steps.map((s) => s.name)).toEqual(["Authorised", "Cleared"]);
    const open = only(
      activityOf(facts({ holds: [hold({ id: "7" })], entries: [settlement] })),
    );
    expect(open.status).toBe("paid");
  });

  it("ignores entries that belong to other purchases or to no purchase", () => {
    const list = activityOf(
      facts({
        holds: [hold({ id: "7" })],
        entries: [
          entry({ id: "1" }),
          entry({
            id: "5",
            kind: "card_settlement",
            direction: "debit",
            authorizationToken: "auth_other",
          }),
        ],
        now: at(2),
      }),
    );
    const card = list.find((t) => t.key === "h7");
    expect(card?.steps.map((s) => s.name)).toEqual(["Authorised"]);
    expect(card?.status).toBe("open");
    expect(list).toHaveLength(3);
  });
});

describe("other items", () => {
  const cases: [EntryKind, string, string][] = [
    ["ach_credit_in", "Received", "received"],
    ["ach_pull_settled", "Received", "received"],
    ["ach_pull_returned", "Returned", "returned"],
    ["ach_out_returned", "Returned", "returned"],
    ["ach_out_submitted", "Sent", "sent"],
    ["card_settlement", "Cleared", "paid"],
    ["card_reversal", "Reversed", "reversed"],
    ["correction", "Adjusted", "adjusted"],
  ];
  for (const [kind, step, status] of cases) {
    it(`shows a ${kind} entry as ${status}`, () => {
      const t = only(
        activityOf(facts({ entries: [entry({ id: "4", kind })] })),
      );
      expect(t).toMatchObject({ key: "e4", status, at: at(0) });
      expect(t.steps).toEqual([{ name: step, at: at(0), amount: 50000n }]);
    });
  }

  it("signs the headline by direction and titles it in owner words", () => {
    const list = activityOf(
      facts({
        entries: [
          entry({ id: "1" }),
          entry({
            id: "2",
            kind: "ach_out_submitted",
            direction: "debit",
            amount: 300n,
            effectiveAt: at(2),
          }),
        ],
      }),
    );
    expect(list.map((t) => [t.title, t.headline])).toEqual([
      ["Payment sent", -300n],
      ["Deposit received", 50000n],
    ]);
  });

  it("keeps a clearing whose authorisation is unknown as its own item", () => {
    const t = only(activityOf(facts({ entries: [settlement] })));
    expect(t.key).toBe("e2");
    expect(t.title).toBe("Card purchase at BAKERY");
  });
});

describe("ordering and days", () => {
  it("lists the newest first and breaks ties by the larger id, numerically", () => {
    const list = activityOf(
      facts({
        entries: [
          entry({ id: "9" }),
          entry({ id: "10" }),
          entry({ id: "2", effectiveAt: at(5) }),
        ],
      }),
    );
    expect(list.map((t) => t.key)).toEqual(["e2", "e10", "e9"]);
  });

  it("groups by UTC day, newest day first", () => {
    const list = activityOf(
      facts({
        entries: [
          entry({ id: "1", effectiveAt: at(0) }),
          entry({ id: "2", effectiveAt: at(1) }),
          entry({ id: "3", effectiveAt: at(20) }),
          entry({ id: "4", effectiveAt: at(46) }),
        ],
      }),
    );
    const groups = groupByDay(list);
    expect(groups.map((g) => [g.day, g.items.map((t) => t.key)])).toEqual([
      ["2026-12-03", ["e4"]],
      ["2026-12-02", ["e3"]],
      ["2026-12-01", ["e2", "e1"]],
    ]);
    expect(groupByDay([])).toEqual([]);
  });

  it("names the day in UTC", () => {
    expect(dayOf(new Date("2026-12-01T23:59:59.999Z"))).toBe("2026-12-01");
    expect(dayOf(new Date("2026-12-02T00:00:00.000Z"))).toBe("2026-12-02");
  });

  it("puts every item in exactly one group, in order, whatever the input order", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 200 }), { maxLength: 12 }),
        (hours) => {
          const list = activityOf(
            facts({
              entries: hours.map((h, i) =>
                entry({ id: String(i + 1), effectiveAt: at(h) }),
              ),
            }),
          );
          const groups = groupByDay([...list].reverse());
          expect(groups.flatMap((g) => g.items)).toEqual(list);
          const days = groups.map((g) => g.day);
          expect(days).toEqual([...new Set(days)].sort().reverse());
          for (const g of groups) {
            for (const t of g.items) {
              expect(dayOf(t.at)).toBe(g.day);
            }
          }
        },
      ),
    );
  });

  it("finds a item by key or returns null", () => {
    const list = activityOf(facts({ entries: [entry({ id: "1" })] }));
    expect(findActivityItem(list, "e1")?.title).toBe("Deposit received");
    expect(findActivityItem(list, "e2")).toBeNull();
  });
});
