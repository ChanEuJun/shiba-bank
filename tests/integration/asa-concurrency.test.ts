import { createHash, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { readBalance } from "@/db/balances";
import { pool, tx } from "@/db/client";
import { lockBusiness } from "@/db/ledger";
import { processEvent } from "@/db/pipeline";
import { applyAsaRequest } from "@/providers/lithic/asa-apply";
import type { AsaRequest } from "@/providers/lithic/asa-parse";

async function scalar(sql: string, params: unknown[] = []): Promise<string> {
  const { rows } = await pool().query(sql, params);
  return String(Object.values(rows[0] ?? {})[0] ?? "");
}

function hashOf(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

afterAll(async () => {
  await pool().end();
});

describe("ASA decide against available", () => {
  it("approves one of two concurrent $300 auths against $500 available", async () => {
    const businessId = await scalar(
      "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id::text",
      [`asa_${randomUUID()}`],
    );
    const cardToken = `lithic_${randomUUID()}`;
    const cardId = await scalar(
      `INSERT INTO cards (business_id, provider, provider_token, last_four, status)
       VALUES ($1, 'lithic', $2, '4242', 'open') RETURNING id::text`,
      [businessId, cardToken],
    );
    const fundedAt = new Date("2026-12-05T09:00:00.000Z");
    await processEvent(
      {
        provider: "fake",
        eventId: `fund_${randomUUID()}`,
        payloadSha256: hashOf(`fund_${businessId}`),
        event: {
          type: "credit_received",
          businessId,
          amount: 50000n,
          occurredAt: fundedAt,
        },
      },
      fundedAt,
    );

    const now = new Date("2026-12-05T10:00:00.000Z");
    function request(token: string): AsaRequest {
      return {
        token,
        cardToken,
        amount: 30000n,
        merchantDescriptor: "CONCURRENT CAFE",
        occurredAt: now,
      };
    }

    const [first, second] = await Promise.all([
      applyAsaRequest({
        request: request(`auth_a_${randomUUID()}`),
        payloadSha256: hashOf(`a_${cardId}`),
        webhookId: null,
        now,
      }),
      applyAsaRequest({
        request: request(`auth_b_${randomUUID()}`),
        payloadSha256: hashOf(`b_${cardId}`),
        webhookId: null,
        now,
      }),
    ]);

    const decisions = [first.decision, second.decision];
    expect(decisions.filter((d) => d.result === "APPROVED")).toHaveLength(1);
    expect(decisions.filter((d) => d.reason === "insufficient")).toHaveLength(
      1,
    );

    const balance = await tx(async (c) => {
      await lockBusiness(c, businessId);
      return readBalance(c, businessId, now);
    });
    expect(balance.recorded).toBe(50000n);
    expect(balance.available).toBe(20000n);
    expect(balance.cardHolds).toBe(30000n);

    const holds = await scalar(
      "SELECT count(*)::text FROM holds WHERE business_id = $1 AND source = 'card_auth'",
      [businessId],
    );
    expect(holds).toBe("1");
  });

  it("declines an unknown card without placing a hold", async () => {
    const now = new Date("2026-12-05T11:00:00.000Z");
    const result = await applyAsaRequest({
      request: {
        token: `auth_${randomUUID()}`,
        cardToken: `missing_${randomUUID()}`,
        amount: 1000n,
        merchantDescriptor: "GHOST",
        occurredAt: now,
      },
      payloadSha256: hashOf("unknown"),
      webhookId: null,
      now,
    });
    expect(result.decision).toEqual({
      result: "DECLINED",
      reason: "unknown_card",
    });
  });
});
