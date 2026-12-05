import { describe, expect, it } from "vitest";
import { resolveIncreaseWebhookPayload } from "@/providers/increase/resolve-webhook";

describe("resolveIncreaseWebhookPayload", () => {
  it("leaves payloads that already carry data alone", async () => {
    const payload = {
      category: "transaction.created",
      created_at: "2026-12-05T12:00:00.000Z",
      data: {
        id: "txn_1",
        account_id: "acct_1",
        amount: 50000,
        source: { category: "inbound_ach_transfer" },
      },
    };
    await expect(resolveIncreaseWebhookPayload(payload)).resolves.toBe(payload);
  });
});
