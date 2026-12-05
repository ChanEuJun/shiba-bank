import { describe, expect, it } from "vitest";
import {
  classify,
  isExpectedTiming,
  type OurAppliedRecord,
  type ProviderListRecord,
} from "@/core/recon";

function provider(
  overrides: Partial<ProviderListRecord> &
    Pick<ProviderListRecord, "providerRef">,
): ProviderListRecord {
  return {
    amountCents: 6500n,
    businessId: "1",
    category: "standard",
    transferSettled: false,
    ...overrides,
  };
}

function ours(
  overrides: Partial<OurAppliedRecord> & Pick<OurAppliedRecord, "providerRef">,
): OurAppliedRecord {
  return {
    ourRef: "entry_1",
    amountCents: 6500n,
    businessId: "1",
    ...overrides,
  };
}

describe("isExpectedTiming", () => {
  it("treats an unsettled ach_transfer_intention as expected timing", () => {
    expect(
      isExpectedTiming(
        provider({
          providerRef: "intention_1",
          category: "ach_transfer_intention",
          transferSettled: false,
        }),
      ),
    ).toBe(true);
  });

  it("stops treating an intention as timing once the transfer has settled", () => {
    expect(
      isExpectedTiming(
        provider({
          providerRef: "intention_1",
          category: "ach_transfer_intention",
          transferSettled: true,
        }),
      ),
    ).toBe(false);
  });
});

describe("classify", () => {
  it("does not raise a break for intention-before-settle", () => {
    expect(
      classify(
        [
          provider({
            providerRef: "intention_1",
            category: "ach_transfer_intention",
            transferSettled: false,
            amountCents: 10_000n,
          }),
        ],
        [],
      ),
    ).toEqual([]);
  });

  it("raises missing_internally after drop when the provider has a record we never applied", () => {
    expect(classify([provider({ providerRef: "evt_dropped" })], [])).toEqual([
      {
        kind: "missing_internally",
        providerRef: "evt_dropped",
        ourRef: null,
        businessId: "1",
        detail: { providerAmount: "6500" },
      },
    ]);
  });

  it("raises amount_mismatch when the same ref was posted at a skewed amount", () => {
    expect(
      classify(
        [provider({ providerRef: "evt_skew", amountCents: 6500n })],
        [ours({ providerRef: "evt_skew", amountCents: 6600n, ourRef: "e2" })],
      ),
    ).toEqual([
      {
        kind: "amount_mismatch",
        providerRef: "evt_skew",
        ourRef: "e2",
        businessId: "1",
        detail: { providerAmount: "6500", ourAmount: "6600" },
      },
    ]);
  });

  it("raises no break when amounts match after replay cleared a prior miss", () => {
    expect(
      classify(
        [provider({ providerRef: "evt_replayed" })],
        [ours({ providerRef: "evt_replayed", ourRef: "e3" })],
      ),
    ).toEqual([]);
  });

  it("raises missing_internally for a settled intention with no internal entry", () => {
    expect(
      classify(
        [
          provider({
            providerRef: "intention_settled",
            category: "ach_transfer_intention",
            transferSettled: true,
            amountCents: 10_000n,
          }),
        ],
        [],
      ),
    ).toEqual([
      {
        kind: "missing_internally",
        providerRef: "intention_settled",
        ourRef: null,
        businessId: "1",
        detail: { providerAmount: "10000" },
      },
    ]);
  });
});
