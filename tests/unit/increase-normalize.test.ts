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
      },
    });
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
