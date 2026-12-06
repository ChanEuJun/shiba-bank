import { describe, expect, it } from "vitest";
import { normalizeIncreaseWebhook } from "@/providers/increase/normalize";

const at = "2026-12-05T12:00:00.000Z";

describe("normalizeIncreaseWebhook", () => {
  it("maps an inbound ACH credit transaction.created event", () => {
    const result = normalizeIncreaseWebhook({
      category: "transaction.created",
      created_at: at,
      data: {
        id: "txn_1",
        account_id: "acct_1",
        amount: 50000,
        source: { category: "inbound_ach_transfer" },
      },
    });
    expect(result).toEqual({
      ok: true,
      accountId: "acct_1",
      draft: {
        type: "credit_received",
        amount: 50000n,
        occurredAt: new Date(at),
        providerRecordId: "txn_1",
      },
    });
  });

  it("keys a credit from an envelope by its associated object", () => {
    const result = normalizeIncreaseWebhook({
      category: "transaction.created",
      created_at: at,
      associated_object_id: "txn_2",
      account_id: "acct_1",
      amount: 700,
    });
    expect(result.ok && result.draft).toMatchObject({
      type: "credit_received",
      providerRecordId: "txn_2",
    });
  });

  it("maps a funding-pull settle from ach_transfer.updated with settlement", () => {
    const settledAt = "2026-12-04T10:00:00.000Z";
    const result = normalizeIncreaseWebhook({
      category: "ach_transfer.updated",
      created_at: at,
      data: {
        id: "ach_transfer_pull_1",
        account_id: "acct_1",
        amount: -9000,
        status: "submitted",
        settlement: { settled_at: settledAt },
      },
    });
    expect(result).toEqual({
      ok: true,
      accountId: "acct_1",
      draft: {
        type: "pull_settled",
        providerTransferId: "ach_transfer_pull_1",
        amount: 9000n,
        occurredAt: new Date(settledAt),
      },
    });
  });

  it("maps a funding-pull return", () => {
    const result = normalizeIncreaseWebhook({
      category: "ach_transfer.updated",
      created_at: at,
      data: {
        id: "ach_transfer_pull_2",
        account_id: "acct_1",
        amount: -4000,
        status: "returned",
      },
    });
    expect(result).toEqual({
      ok: true,
      accountId: "acct_1",
      draft: {
        type: "pull_returned",
        providerTransferId: "ach_transfer_pull_2",
        amount: 4000n,
        occurredAt: new Date(at),
      },
    });
  });

  it("maps outbound ACH credits through submit, settle and return", () => {
    expect(
      normalizeIncreaseWebhook({
        category: "ach_transfer.updated",
        created_at: at,
        data: {
          id: "ach_transfer_out",
          account_id: "acct_1",
          amount: 5000,
          status: "submitted",
        },
      }),
    ).toEqual({
      ok: true,
      accountId: "acct_1",
      draft: {
        type: "outbound_submitted",
        providerTransferId: "ach_transfer_out",
        amount: 5000n,
        occurredAt: new Date(at),
      },
    });
    expect(
      normalizeIncreaseWebhook({
        category: "ach_transfer.updated",
        created_at: at,
        data: {
          id: "ach_transfer_out",
          account_id: "acct_1",
          amount: 5000,
          status: "submitted",
          settlement: { settled_at: at },
        },
      }),
    ).toEqual({
      ok: true,
      accountId: "acct_1",
      draft: {
        type: "outbound_settled",
        providerTransferId: "ach_transfer_out",
        amount: 5000n,
        occurredAt: new Date(at),
      },
    });
    expect(
      normalizeIncreaseWebhook({
        category: "ach_transfer.updated",
        created_at: at,
        data: {
          id: "ach_transfer_out",
          account_id: "acct_1",
          amount: 5000,
          status: "returned",
        },
      }),
    ).toEqual({
      ok: true,
      accountId: "acct_1",
      draft: {
        type: "outbound_returned",
        providerTransferId: "ach_transfer_out",
        amount: 5000n,
        occurredAt: new Date(at),
      },
    });
  });

  it("ignores unsettled funding pulls", () => {
    expect(
      normalizeIncreaseWebhook({
        category: "ach_transfer.updated",
        created_at: at,
        data: {
          id: "ach_transfer_pull_pending",
          account_id: "acct_1",
          amount: -1000,
          status: "submitted",
        },
      }),
    ).toEqual({ ok: false, reason: "ignored_unknown" });
  });

  it("ignores non-inbound sources and unknown categories", () => {
    expect(
      normalizeIncreaseWebhook({
        category: "transaction.created",
        created_at: at,
        data: {
          account_id: "acct_1",
          amount: 100,
          source: { category: "card_dispute" },
        },
      }),
    ).toEqual({ ok: false, reason: "ignored_unknown" });
    expect(
      normalizeIncreaseWebhook({
        category: "account.updated",
        created_at: at,
      }),
    ).toEqual({ ok: false, reason: "ignored_unknown" });
  });

  it("rejects inbound-looking payloads that omit amount or account", () => {
    expect(
      normalizeIncreaseWebhook({
        category: "transaction.created",
        created_at: at,
        data: { account_id: "acct_1" },
      }),
    ).toEqual({ ok: false, reason: "malformed" });
  });
});
