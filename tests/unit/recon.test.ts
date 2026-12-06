import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { NormalisedEvent } from "@/core/events";
import {
  cardKey,
  classify,
  creditKey,
  isExpectedTiming,
  type OurRecord,
  ourRecordKey,
  type ProviderRecord,
  RECON_PROVIDERS,
  type ReconProvider,
  reconProviderOf,
  runStatus,
  stepOf,
  transferKey,
} from "@/core/recon";

const ALL = new Set<ReconProvider>(RECON_PROVIDERS);

function theirs(
  overrides: Partial<ProviderRecord> & Pick<ProviderRecord, "key">,
): ProviderRecord {
  return {
    provider: "fake",
    direction: "out",
    amountCents: 6500n,
    businessId: "1",
    ref: "ref_1",
    category: "standard",
    transfer: null,
    ...overrides,
  };
}

function ours(
  overrides: Partial<OurRecord> & Pick<OurRecord, "key">,
): OurRecord {
  return {
    provider: "fake",
    direction: "out",
    amountCents: 6500n,
    businessId: "1",
    entryId: "entry_1",
    ...overrides,
  };
}

const at = new Date("2026-12-06T12:00:00Z");

describe("isExpectedTiming", () => {
  it("treats an unsettled funding pull intention as expected timing", () => {
    expect(
      isExpectedTiming(
        theirs({
          key: "k",
          category: "ach_transfer_intention",
          transfer: { direction: "funding_pull", settled: false },
        }),
      ),
    ).toBe(true);
  });

  it("stops treating the intention as timing once the pull settles", () => {
    expect(
      isExpectedTiming(
        theirs({
          key: "k",
          category: "ach_transfer_intention",
          transfer: { direction: "funding_pull", settled: true },
        }),
      ),
    ).toBe(false);
  });

  it("never treats an outbound payment intention as timing", () => {
    expect(
      isExpectedTiming(
        theirs({
          key: "k",
          category: "ach_transfer_intention",
          transfer: { direction: "outbound_payment", settled: false },
        }),
      ),
    ).toBe(false);
  });

  it("never treats a standard record as timing", () => {
    expect(
      isExpectedTiming(
        theirs({
          key: "k",
          transfer: { direction: "funding_pull", settled: false },
        }),
      ),
    ).toBe(false);
  });
});

describe("classify", () => {
  it("skips a funding pull intention before settlement", () => {
    expect(
      classify(
        [
          theirs({
            key: "increase:ach:t1:intention",
            provider: "increase",
            direction: "in",
            category: "ach_transfer_intention",
            transfer: { direction: "funding_pull", settled: false },
          }),
        ],
        [],
        ALL,
      ),
    ).toEqual([]);
  });

  it("raises missing_internally for a dropped record", () => {
    expect(classify([theirs({ key: "k1", ref: "evt" })], [], ALL)).toEqual([
      {
        kind: "missing_internally",
        provider: "fake",
        providerRef: "k1",
        ourRef: null,
        businessId: "1",
        detail: {
          provider: { direction: "out", amount: "6500" },
          providerRefs: ["evt"],
        },
      },
    ]);
  });

  it("raises missing_internally, outbound, for a returned inbound credit", () => {
    const breaks = classify(
      [
        theirs({
          key: creditKey("increase", "txn_in"),
          provider: "increase",
          direction: "in",
          amountCents: 50_000n,
        }),
        theirs({
          key: creditKey("increase", "txn_return"),
          provider: "increase",
          direction: "out",
          amountCents: 50_000n,
        }),
      ],
      [
        ours({
          key: creditKey("increase", "txn_in"),
          provider: "increase",
          direction: "in",
          amountCents: 50_000n,
        }),
      ],
      ALL,
    );
    expect(breaks).toHaveLength(1);
    expect(breaks[0]?.kind).toBe("missing_internally");
    expect(breaks[0]?.detail.provider).toEqual({
      direction: "out",
      amount: "50000",
    });
  });

  it("raises amount_mismatch for a skewed amount", () => {
    expect(
      classify(
        [theirs({ key: "k2", amountCents: 6500n })],
        [ours({ key: "k2", amountCents: 6600n, entryId: "e2" })],
        ALL,
      ),
    ).toEqual([
      {
        kind: "amount_mismatch",
        provider: "fake",
        providerRef: "k2",
        ourRef: "e2",
        businessId: "1",
        detail: {
          provider: { direction: "out", amount: "6500" },
          ours: { direction: "out", amount: "6600" },
          providerRefs: ["ref_1"],
          entryIds: ["e2"],
        },
      },
    ]);
  });

  it("raises amount_mismatch when the amount matches but direction does not", () => {
    const breaks = classify(
      [theirs({ key: "k3", direction: "in" })],
      [ours({ key: "k3", direction: "out" })],
      ALL,
    );
    expect(breaks.map((item) => item.kind)).toEqual(["amount_mismatch"]);
  });

  it("raises missing_externally for an entry the provider does not have", () => {
    expect(
      classify([], [ours({ key: "k4", entryId: "e4" })], ALL).map(
        (item) => [item.kind, item.providerRef, item.ourRef] as const,
      ),
    ).toEqual([["missing_externally", "k4", "e4"]]);
    expect(classify([], [ours({ key: "k4", entryId: "e4" })], ALL)[0]).toEqual({
      kind: "missing_externally",
      provider: "fake",
      providerRef: "k4",
      ourRef: "e4",
      businessId: "1",
      detail: { ours: { direction: "out", amount: "6500" }, entryIds: ["e4"] },
    });
  });

  it("raises nothing for a provider whose list fetch did not complete", () => {
    expect(
      classify(
        [theirs({ key: "a", provider: "lithic" })],
        [ours({ key: "b", provider: "lithic" })],
        new Set<ReconProvider>(["increase", "fake"]),
      ),
    ).toEqual([]);
  });

  it("sums several provider events that share a key", () => {
    expect(
      classify(
        [
          theirs({ key: "k5", amountCents: 4000n, ref: "c1" }),
          theirs({ key: "k5", amountCents: 2500n, ref: "c2" }),
        ],
        [ours({ key: "k5", amountCents: 6500n })],
        ALL,
      ),
    ).toEqual([]);
  });

  it("keeps every shared-key ref and the first known business", () => {
    const [found] = classify(
      [
        theirs({ key: "k6", amountCents: 4000n, ref: "c1", businessId: null }),
        theirs({ key: "k6", amountCents: 2500n, ref: "c2", businessId: "9" }),
      ],
      [],
      ALL,
    );
    expect(found?.businessId).toBe("9");
    expect(found?.detail.providerRefs).toEqual(["c1", "c2"]);
    expect(found?.detail.provider).toEqual({
      direction: "out",
      amount: "6500",
    });
  });

  it("takes the business from our side when the provider row has none", () => {
    const [found] = classify(
      [theirs({ key: "k7", businessId: null, amountCents: 100n })],
      [ours({ key: "k7", businessId: "4" })],
      ALL,
    );
    expect(found?.kind).toBe("amount_mismatch");
    expect(found?.businessId).toBe("4");
  });

  it("shows a provider net of zero as zero in", () => {
    const [found] = classify(
      [
        theirs({ key: "k8", direction: "in", amountCents: 100n, ref: "a" }),
        theirs({ key: "k8", direction: "out", amountCents: 100n, ref: "b" }),
      ],
      [ours({ key: "k8", direction: "in", amountCents: 100n })],
      ALL,
    );
    expect(found?.detail.provider).toEqual({ direction: "in", amount: "0" });
  });

  it("skips a key only when every record on it is expected timing", () => {
    const unsettled = {
      provider: "increase" as const,
      direction: "in" as const,
      category: "ach_transfer_intention" as const,
      transfer: { direction: "funding_pull" as const, settled: false },
    };
    expect(
      classify(
        [
          theirs({ ...unsettled, key: "k9", ref: "a" }),
          theirs({ ...unsettled, key: "k9", ref: "b" }),
        ],
        [],
        ALL,
      ),
    ).toEqual([]);
    expect(
      classify(
        [
          theirs({ ...unsettled, key: "k10", ref: "a" }),
          theirs({ key: "k10", provider: "increase", ref: "b" }),
        ],
        [],
        ALL,
      ).map((item) => item.kind),
    ).toEqual(["missing_internally"]);
  });
});

describe("stepOf and keys", () => {
  const base = { businessId: "1", occurredAt: at };
  const card = {
    ...base,
    authorizationToken: "auth_1",
    cardId: "c1",
    merchantDescriptor: "M",
    amount: 100n,
  };

  it("gives each money event its step and direction", () => {
    expect(stepOf({ ...card, type: "card_clearing" })).toEqual({
      step: "clearing",
      direction: "out",
    });
    expect(stepOf({ ...card, type: "card_reversal" })).toEqual({
      step: "return",
      direction: "in",
    });
    expect(stepOf({ ...base, type: "credit_received", amount: 100n })).toEqual({
      step: "credit",
      direction: "in",
    });
  });

  it("spells keys as provider, kind, id and step", () => {
    expect(cardKey("lithic", "tok", "clearing")).toBe(
      "lithic:card:tok:clearing",
    );
    expect(transferKey("increase", "t1", "return")).toBe(
      "increase:ach:t1:return",
    );
    expect(creditKey("increase", "txn_1")).toBe("increase:credit:txn_1");
  });
});

const providerArb = fc.constantFrom<ReconProvider>(...RECON_PROVIDERS);
const directionArb = fc.constantFrom<"in" | "out">("in", "out");
const keyArb = fc.constantFrom("k1", "k2", "k3", "k4", "k5");
const centsArb = fc.bigInt({ min: 1n, max: 1_000_000n });

const theirsArb = fc.record({
  provider: providerArb,
  key: keyArb,
  direction: directionArb,
  amountCents: centsArb,
  businessId: fc.constantFrom("1", "2", null),
  ref: fc.string({ minLength: 1, maxLength: 4 }),
  category: fc.constant<"standard">("standard"),
  transfer: fc.constant(null),
});

const oursArb = fc.record({
  provider: providerArb,
  key: keyArb,
  direction: directionArb,
  amountCents: centsArb,
  businessId: fc.constantFrom("1", "2", null),
  entryId: fc.string({ minLength: 1, maxLength: 4 }),
});

function scoped<T extends { provider: ReconProvider; key: string }>(
  rows: readonly T[],
): T[] {
  return rows.map((row) => ({ ...row, key: `${row.provider}:${row.key}` }));
}

describe("classify properties", () => {
  it("raises nothing when our side mirrors the provider", () => {
    fc.assert(
      fc.property(fc.array(theirsArb, { maxLength: 12 }), (rows) => {
        const provider = scoped(rows);
        const mirrored = provider.map((row) => ({
          provider: row.provider,
          key: row.key,
          direction: row.direction,
          amountCents: row.amountCents,
          businessId: row.businessId,
          entryId: row.ref,
        }));
        expect(classify(provider, mirrored, ALL)).toEqual([]);
      }),
    );
  });

  it("raises at most one break per key, never two for the same key", () => {
    fc.assert(
      fc.property(
        fc.array(theirsArb, { maxLength: 12 }),
        fc.array(oursArb, { maxLength: 12 }),
        (a, b) => {
          const refs = classify(scoped(a), scoped(b), ALL).map(
            (item) => item.providerRef,
          );
          expect(new Set(refs).size).toBe(refs.length);
        },
      ),
    );
  });

  it("raises a break for a key exactly when the signed net differs", () => {
    fc.assert(
      fc.property(
        fc.array(theirsArb, { maxLength: 12 }),
        fc.array(oursArb, { maxLength: 12 }),
        (a, b) => {
          const provider = scoped(a);
          const mine = scoped(b);
          const net = (
            rows: readonly {
              key: string;
              direction: string;
              amountCents: bigint;
            }[],
            key: string,
          ) =>
            rows
              .filter((row) => row.key === key)
              .reduce(
                (sum, row) =>
                  sum +
                  (row.direction === "in" ? row.amountCents : -row.amountCents),
                0n,
              );
          const keys = new Set([...provider, ...mine].map((row) => row.key));
          const broken = new Set(
            classify(provider, mine, ALL).map((item) => item.providerRef),
          );
          for (const key of keys) {
            const theirsHas = provider.some((row) => row.key === key);
            const oursHas = mine.some((row) => row.key === key);
            const differs =
              theirsHas !== oursHas || net(provider, key) !== net(mine, key);
            expect(broken.has(key)).toBe(differs);
          }
        },
      ),
    );
  });

  it("raises nothing from a provider whose fetch failed", () => {
    fc.assert(
      fc.property(
        fc.array(theirsArb, { maxLength: 12 }),
        fc.array(oursArb, { maxLength: 12 }),
        fc.subarray([...RECON_PROVIDERS]),
        (a, b, done) => {
          const completed = new Set(done);
          for (const item of classify(scoped(a), scoped(b), completed)) {
            expect(completed.has(item.provider)).toBe(true);
          }
        },
      ),
    );
  });

  it("keeps every break amount positive with a direction", () => {
    fc.assert(
      fc.property(
        fc.array(theirsArb, { maxLength: 12 }),
        fc.array(oursArb, { maxLength: 12 }),
        (a, b) => {
          for (const item of classify(scoped(a), scoped(b), ALL)) {
            for (const side of [item.detail.provider, item.detail.ours]) {
              if (side !== undefined) {
                expect(BigInt(side.amount) >= 0n).toBe(true);
              }
            }
          }
        },
      ),
    );
  });
});

describe("ourRecordKey", () => {
  const base = { businessId: "1", occurredAt: at };
  const card = {
    ...base,
    authorizationToken: "auth_1",
    cardId: "c1",
    merchantDescriptor: "M",
    amount: 100n,
  };

  it("keys a card clearing and a card return by authorisation token", () => {
    expect(
      ourRecordKey("lithic", "evt", { ...card, type: "card_clearing" }),
    ).toEqual({
      key: cardKey("lithic", "auth_1", "clearing"),
      direction: "out",
    });
    expect(
      ourRecordKey("lithic", "evt", { ...card, type: "card_reversal" }),
    ).toEqual({ key: cardKey("lithic", "auth_1", "return"), direction: "in" });
  });

  it("never keys an authorisation, an expiry or a settled outbound", () => {
    const events: NormalisedEvent[] = [
      { ...card, type: "card_authorization" },
      {
        ...base,
        type: "card_expiry",
        authorizationToken: "auth_1",
      },
      {
        ...base,
        type: "outbound_settled",
        providerTransferId: "t1",
        amount: 100n,
      },
    ];
    for (const event of events) {
      expect(ourRecordKey("lithic", "evt", event)).toBeNull();
      expect(stepOf(event)).toBeNull();
    }
  });

  it("keys a fake credit by event id and a real credit by its record id", () => {
    const credit: NormalisedEvent = {
      ...base,
      type: "credit_received",
      amount: 100n,
    };
    expect(ourRecordKey("fake", "evt_9", credit)?.key).toBe(
      creditKey("fake", "evt_9"),
    );
    expect(ourRecordKey("increase", "evt_9", credit)).toBeNull();
    expect(
      ourRecordKey("increase", "evt_9", {
        ...credit,
        providerRecordId: "txn_1",
      })?.key,
    ).toBe(creditKey("increase", "txn_1"));
  });

  it("keys transfers by intention or return with the money direction", () => {
    const transfer = { ...base, providerTransferId: "t1", amount: 100n };
    expect(
      ourRecordKey("increase", "e", { ...transfer, type: "pull_settled" }),
    ).toEqual({
      key: transferKey("increase", "t1", "intention"),
      direction: "in",
    });
    expect(
      ourRecordKey("increase", "e", {
        ...transfer,
        type: "outbound_submitted",
      }),
    ).toEqual({
      key: transferKey("increase", "t1", "intention"),
      direction: "out",
    });
    expect(
      ourRecordKey("increase", "e", { ...transfer, type: "pull_returned" }),
    ).toEqual({
      key: transferKey("increase", "t1", "return"),
      direction: "out",
    });
    expect(
      ourRecordKey("increase", "e", { ...transfer, type: "outbound_returned" }),
    ).toEqual({
      key: transferKey("increase", "t1", "return"),
      direction: "in",
    });
  });
});

describe("runStatus and reconProviderOf", () => {
  it("reports complete, partial and failed", () => {
    expect(runStatus(RECON_PROVIDERS, ALL)).toBe("complete");
    expect(runStatus(RECON_PROVIDERS, new Set(["fake"]))).toBe("partial");
    expect(runStatus(RECON_PROVIDERS, new Set())).toBe("failed");
  });

  it("accepts only known providers", () => {
    expect(reconProviderOf("lithic")).toBe("lithic");
    expect(reconProviderOf("test")).toBeNull();
  });
});
