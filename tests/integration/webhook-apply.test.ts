import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { readBalance } from "@/db/balances";
import { pool, tx } from "@/db/client";
import { lockBusiness } from "@/db/ledger";
import { applySignedWebhook } from "@/providers/apply-webhook";

async function scalar(sql: string, params: unknown[] = []): Promise<string> {
  const { rows } = await pool().query(sql, params);
  return String(Object.values(rows[0] ?? {})[0] ?? "");
}

afterAll(async () => {
  await pool().end();
});

describe("applySignedWebhook", () => {
  it("applies a Lithic clearing once and reports duplicate on resend", async () => {
    const businessId = await scalar(
      "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id::text",
      [`wh_${randomUUID()}`],
    );
    const cardToken = `lithic_${randomUUID()}`;
    const cardId = await scalar(
      `INSERT INTO cards (business_id, provider, provider_token, last_four, status)
       VALUES ($1, 'lithic', $2, '4242', 'open') RETURNING id::text`,
      [businessId, cardToken],
    );
    const authToken = `txn_auth_${randomUUID()}`;
    const authEventId = `msg_auth_${randomUUID()}`;
    const clearEventId = `msg_clear_${randomUUID()}`;
    const at = "2026-12-05T10:00:00.000Z";
    const authBody = JSON.stringify({
      token: authToken,
      card_token: cardToken,
      created: at,
      merchant: { descriptor: "CAFE" },
      events: [{ type: "AUTHORIZATION", amount: 8000, created: at }],
    });
    const auth = await applySignedWebhook({
      provider: "lithic",
      eventId: authEventId,
      body: authBody,
      payload: JSON.parse(authBody),
      now: new Date(at),
    });
    expect(auth.outcome).toBe("accepted");
    expect(auth.process?.status).toBe("applied");

    const clearAt = "2026-12-05T12:00:00.000Z";
    const clearBody = JSON.stringify({
      token: authToken,
      card_token: cardToken,
      created: clearAt,
      merchant: { descriptor: "CAFE" },
      events: [
        { type: "AUTHORIZATION", amount: 8000, created: at },
        { type: "CLEARING", amount: 6500, created: clearAt },
      ],
    });
    const first = await applySignedWebhook({
      provider: "lithic",
      eventId: clearEventId,
      body: clearBody,
      payload: JSON.parse(clearBody),
      now: new Date(clearAt),
    });
    const second = await applySignedWebhook({
      provider: "lithic",
      eventId: clearEventId,
      body: clearBody,
      payload: JSON.parse(clearBody),
      now: new Date(clearAt),
    });
    expect(first.process?.status).toBe("applied");
    expect(second).toMatchObject({ outcome: "duplicate" });
    expect(second.process?.status).toBe("duplicate");

    const balance = await tx(async (c) => {
      await lockBusiness(c, businessId);
      return readBalance(c, businessId, new Date(clearAt));
    });
    expect(balance.recorded).toBe(-6500n);

    const status = await scalar(
      "SELECT status FROM provider_events WHERE provider = 'lithic' AND event_id = $1",
      [clearEventId],
    );
    expect(status).toBe("applied");
    expect(
      await scalar(
        "SELECT business_id::text FROM provider_events WHERE event_id = $1",
        [clearEventId],
      ),
    ).toBe(businessId);

    const deliveries = await scalar(
      `SELECT count(*)::text FROM webhook_deliveries
       WHERE provider = 'lithic' AND event_id = $1`,
      [clearEventId],
    );
    expect(Number(deliveries)).toBeGreaterThanOrEqual(2);
    void cardId;
  });

  it("logs a payload-hash conflict without a second money move", async () => {
    const businessId = await scalar(
      "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id::text",
      [`wh_${randomUUID()}`],
    );
    const cardToken = `lithic_${randomUUID()}`;
    await scalar(
      `INSERT INTO cards (business_id, provider, provider_token, last_four, status)
       VALUES ($1, 'lithic', $2, '4242', 'open') RETURNING id::text`,
      [businessId, cardToken],
    );
    const authToken = `txn_conflict_${randomUUID()}`;
    const eventId = `msg_conflict_${randomUUID()}`;
    const at = "2026-12-05T10:00:00.000Z";
    const firstBody = JSON.stringify({
      token: authToken,
      card_token: cardToken,
      created: at,
      merchant: { descriptor: "CAFE" },
      events: [{ type: "AUTHORIZATION", amount: 3000, created: at }],
    });
    await applySignedWebhook({
      provider: "lithic",
      eventId,
      body: firstBody,
      payload: JSON.parse(firstBody),
      now: new Date(at),
    });
    const secondBody = JSON.stringify({
      token: authToken,
      card_token: cardToken,
      created: at,
      merchant: { descriptor: "CAFE" },
      events: [{ type: "AUTHORIZATION", amount: 9000, created: at }],
    });
    const conflict = await applySignedWebhook({
      provider: "lithic",
      eventId,
      body: secondBody,
      payload: JSON.parse(secondBody),
      now: new Date(at),
    });
    expect(conflict.outcome).toBe("conflict");
    expect(
      await scalar("SELECT count(*)::text FROM holds WHERE business_id = $1", [
        businessId,
      ]),
    ).toBe("1");
  });

  it("parks a Lithic return that arrives as its own transaction, even when it matches a cleared purchase", async () => {
    const businessId = await scalar(
      "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id::text",
      [`wh_${randomUUID()}`],
    );
    const cardToken = `lithic_${randomUUID()}`;
    await scalar(
      `INSERT INTO cards (business_id, provider, provider_token, last_four, status)
       VALUES ($1, 'lithic', $2, '4242', 'open') RETURNING id::text`,
      [businessId, cardToken],
    );
    const authToken = `txn_auth_${randomUUID()}`;
    const at = "2026-12-05T10:00:00.000Z";
    const clearAt = "2026-12-05T12:00:00.000Z";
    const returnAt = "2026-12-05T14:00:00.000Z";
    const deliver = async (eventId: string, body: string, now: string) =>
      applySignedWebhook({
        provider: "lithic",
        eventId,
        body,
        payload: JSON.parse(body),
        now: new Date(now),
      });
    await deliver(
      `msg_auth_${randomUUID()}`,
      JSON.stringify({
        token: authToken,
        card_token: cardToken,
        created: at,
        merchant: { descriptor: "CAFE" },
        events: [{ type: "AUTHORIZATION", amount: 4000, created: at }],
      }),
      at,
    );
    await deliver(
      `msg_clear_${randomUUID()}`,
      JSON.stringify({
        token: authToken,
        card_token: cardToken,
        created: clearAt,
        merchant: { descriptor: "CAFE" },
        events: [
          { type: "AUTHORIZATION", amount: 4000, created: at },
          { type: "CLEARING", amount: 4000, created: clearAt },
        ],
      }),
      clearAt,
    );
    const refund = await deliver(
      `msg_return_${randomUUID()}`,
      JSON.stringify({
        token: `txn_return_${randomUUID()}`,
        card_token: cardToken,
        created: returnAt,
        merchant: { descriptor: "CAFE" },
        events: [{ type: "RETURN", amount: -4000, created: returnAt }],
      }),
      returnAt,
    );
    expect(refund.process?.status).toBe("parked");
    const balance = await tx(async (c) => {
      await lockBusiness(c, businessId);
      return readBalance(c, businessId, new Date(returnAt));
    });
    expect(balance.recorded).toBe(-4000n);
  });

  it("logs unmapped_business when no card row matches", async () => {
    const at = "2026-12-05T10:00:00.000Z";
    const eventId = `msg_unmapped_${randomUUID()}`;
    const body = JSON.stringify({
      token: `txn_none_${randomUUID()}`,
      card_token: `missing_${randomUUID()}`,
      created: at,
      events: [{ type: "AUTHORIZATION", amount: 1000, created: at }],
    });
    const result = await applySignedWebhook({
      provider: "lithic",
      eventId,
      body,
      payload: JSON.parse(body),
      now: new Date(at),
    });
    expect(result).toMatchObject({
      outcome: "unmapped_business",
      httpStatus: 200,
    });
    expect(
      await scalar(
        "SELECT count(*)::text FROM provider_events WHERE event_id = $1",
        [eventId],
      ),
    ).toBe("0");
    expect(
      await scalar(
        `SELECT outcome FROM webhook_deliveries
         WHERE event_id = $1 ORDER BY id DESC LIMIT 1`,
        [eventId],
      ),
    ).toBe("unmapped_business");
  });

  it("applies an Increase inbound credit when the account is linked", async () => {
    const businessId = await scalar(
      "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id::text",
      [`wh_${randomUUID()}`],
    );
    const accountId = `acct_${randomUUID()}`;
    await scalar(
      `INSERT INTO external_accounts
         (business_id, kind, name, routing_number, account_number_last_four, provider_ref, status)
       VALUES ($1, 'funding_account', 'Operating', '021000021', '1234', $2, 'active')
       RETURNING id::text`,
      [businessId, accountId],
    );
    const at = "2026-12-05T11:00:00.000Z";
    const eventId = `evt_in_${randomUUID()}`;
    const body = JSON.stringify({
      category: "transaction.created",
      created_at: at,
      data: {
        id: `txn_in_${randomUUID()}`,
        account_id: accountId,
        amount: 50000,
        source: { category: "inbound_ach_transfer" },
      },
    });
    const result = await applySignedWebhook({
      provider: "increase",
      eventId,
      body,
      payload: JSON.parse(body),
      now: new Date(at),
    });
    expect(result.outcome).toBe("accepted");
    const balance = await tx(async (c) => {
      await lockBusiness(c, businessId);
      return readBalance(c, businessId, new Date(at));
    });
    expect(balance.recorded).toBe(50000n);
    expect(balance.available).toBe(50000n);
  });
});
