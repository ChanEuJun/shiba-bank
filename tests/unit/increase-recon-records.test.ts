import { describe, expect, it } from "vitest";
import {
  classify,
  creditKey,
  RECON_PROVIDERS,
  transferKey,
} from "@/core/recon";
import {
  fetchIncreaseRecords,
  increaseCreditRecordId,
} from "@/providers/increase/recon-records";
import returnedCredit from "../fixtures/recon/increase-returned-credit.json";
import transfers from "../fixtures/recon/increase-transfers.json";
import transferRecords from "../fixtures/recon/increase-transfers-records.json";

const RETURNED_ACCOUNT = "sandbox_account_59m80tlx9xea9oyr5213";
const TRANSFER_ACCOUNT = "sandbox_account_jezcp1";

function routes(table: Record<string, unknown>): {
  get: (path: string) => Promise<unknown>;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    get: async (path) => {
      calls.push(path);
      const hit = Object.entries(table).find(([prefix]) =>
        path.startsWith(prefix),
      );
      if (hit === undefined) {
        throw new Error(`Increase GET ${path} failed with 404`);
      }
      return hit[1];
    },
  };
}

const empty = { data: [], next_cursor: null };

describe("fetchIncreaseRecords on recorded sandbox payloads", () => {
  it("turns the returned $500 inbound credit into an outbound record", async () => {
    const { get } = routes({
      [`/ach_transfers?account_id=${RETURNED_ACCOUNT}`]: empty,
      [`/transactions?account_id=${RETURNED_ACCOUNT}`]: returnedCredit,
    });
    const outcome = await fetchIncreaseRecords(
      [{ accountId: RETURNED_ACCOUNT, businessId: "7" }],
      get,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(
      outcome.records.map((row) => [row.key, row.direction, row.amountCents]),
    ).toEqual([
      [
        creditKey("increase", "sandbox_transaction_hvd7aqzz6wxeupwlbg4v"),
        "out",
        50_000n,
      ],
      [
        creditKey("increase", "sandbox_transaction_pc0irlvxuyoufa7vav7a"),
        "in",
        50_000n,
      ],
    ]);
    const breaks = classify(
      outcome.records,
      [
        {
          provider: "increase",
          key: creditKey(
            "increase",
            "sandbox_transaction_pc0irlvxuyoufa7vav7a",
          ),
          direction: "in",
          amountCents: 50_000n,
          businessId: "7",
          entryId: "e1",
        },
      ],
      new Set(RECON_PROVIDERS),
    );
    expect(breaks.map((item) => [item.kind, item.detail.provider])).toEqual([
      ["missing_internally", { direction: "out", amount: "50000" }],
    ]);
  });

  it("keys transfer intentions and returns by transfer id with their direction", async () => {
    const account = transferRecords.data[0]?.account_id ?? "";
    expect(account.startsWith(TRANSFER_ACCOUNT)).toBe(true);
    const { get } = routes({
      [`/ach_transfers?account_id=${account}`]: transfers,
      [`/transactions?account_id=${account}`]: transferRecords,
    });
    const outcome = await fetchIncreaseRecords(
      [{ accountId: account, businessId: "8" }],
      get,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const pull = "sandbox_ach_transfer_od8bbar09l7yf8gkpm8u";
    const payment = "sandbox_ach_transfer_hgbnkxr7vsl87fwz8ucw";
    const byKey = new Map(outcome.records.map((row) => [row.key, row]));
    expect(byKey.get(transferKey("increase", pull, "intention"))).toMatchObject(
      {
        direction: "in",
        amountCents: 4000n,
        category: "ach_transfer_intention",
        transfer: { direction: "funding_pull", settled: true },
      },
    );
    expect(byKey.get(transferKey("increase", pull, "return"))).toMatchObject({
      direction: "out",
      amountCents: 4000n,
      category: "ach_transfer_return",
    });
    expect(
      byKey.get(transferKey("increase", payment, "intention")),
    ).toMatchObject({
      direction: "out",
      amountCents: 5000n,
      transfer: { direction: "outbound_payment", settled: true },
    });
    expect(byKey.get(transferKey("increase", payment, "return"))).toMatchObject(
      { direction: "in", amountCents: 5000n },
    );
    expect(outcome.records).toHaveLength(7);
  });

  it("follows next_cursor until the last page", async () => {
    const [first, second] = returnedCredit.data;
    const calls: string[] = [];
    const outcome = await fetchIncreaseRecords(
      [{ accountId: RETURNED_ACCOUNT, businessId: "7" }],
      async (path) => {
        calls.push(path);
        if (path.startsWith("/ach_transfers")) return empty;
        return path.includes("cursor=c2")
          ? { data: [second], next_cursor: null }
          : { data: [first], next_cursor: "c2" };
      },
    );
    expect(outcome.ok && outcome.records.length).toBe(2);
    expect(calls.filter((path) => path.startsWith("/transactions"))).toEqual([
      `/transactions?account_id=${RETURNED_ACCOUNT}&limit=100`,
      `/transactions?account_id=${RETURNED_ACCOUNT}&limit=100&cursor=c2`,
    ]);
  });

  it("fails the provider, rather than returning a partial list, when a call fails", async () => {
    const outcome = await fetchIncreaseRecords(
      [{ accountId: RETURNED_ACCOUNT, businessId: "7" }],
      async (path) => {
        if (path.startsWith("/ach_transfers")) return empty;
        if (path.includes("cursor=")) {
          throw new Error("Increase GET failed with 500");
        }
        return { data: [returnedCredit.data[0]], next_cursor: "c2" };
      },
    );
    expect(outcome).toEqual({
      ok: false,
      reason: "Increase GET failed with 500",
    });
  });

  it("fails on a malformed page", async () => {
    const outcome = await fetchIncreaseRecords(
      [{ accountId: RETURNED_ACCOUNT, businessId: "7" }],
      async () => ({ unexpected: true }),
    );
    expect(outcome.ok).toBe(false);
  });

  it("makes no call when we hold no Increase accounts", async () => {
    const { get, calls } = routes({});
    expect(await fetchIncreaseRecords([], get)).toEqual({
      ok: true,
      records: [],
      fetched: 0,
    });
    expect(calls).toEqual([]);
  });
});

describe("increaseCreditRecordId", () => {
  it("reads the associated object of a legacy event", async () => {
    expect(
      await increaseCreditRecordId("evt_1", async () => ({
        associated_object_id: "sandbox_transaction_1",
      })),
    ).toBe("sandbox_transaction_1");
  });

  it("returns null when the lookup fails", async () => {
    expect(
      await increaseCreditRecordId("evt_1", async () => {
        throw new Error("boom");
      }),
    ).toBeNull();
  });
});
