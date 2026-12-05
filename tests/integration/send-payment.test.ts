import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { activityOf } from "@/core/activity";
import type { Cents } from "@/core/money";
import { readBalance } from "@/db/balances";
import { pool, tx } from "@/db/client";
import { lockBusiness } from "@/db/ledger";
import { readOwnerHome } from "@/db/owner-home";
import { sendPayment } from "@/db/send-payment";
import {
  applyInboundCreditLocal,
  applyOutboundLocal,
} from "@/providers/increase/simulate";

const NOW = new Date("2026-12-05T12:00:00.000Z");

async function scalar(sql: string, params: unknown[] = []): Promise<string> {
  const { rows } = await pool().query(sql, params);
  return String(Object.values(rows[0])[0]);
}

async function fundedBusiness(): Promise<string> {
  const businessId = await scalar(
    "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id::text",
    [`pay_${randomUUID()}`],
  );
  await pool().query(
    "INSERT INTO ledger_accounts (kind, business_id) VALUES ('customer_deposits', $1)",
    [businessId],
  );
  await pool().query(
    `INSERT INTO external_accounts
       (business_id, kind, name, routing_number, account_number_last_four, provider_ref, status)
     VALUES ($1, 'funding_account', 'Deposit', '110000000', '4242', $2, 'active')`,
    [businessId, `acct_${randomUUID()}`],
  );
  const credited = await applyInboundCreditLocal({
    businessId,
    amount: 50_000n,
    occurredAt: NOW,
  });
  expect(credited.status).toBe("applied");
  return businessId;
}

function fakeRails(providerId = `ach_transfer_${randomUUID()}`) {
  let calls = 0;
  return {
    providerId,
    calls: () => calls,
    rails: {
      createOutboundCredit: async (input: {
        amountCents: Cents;
        idempotencyKey: string;
      }) => {
        calls += 1;
        expect(input.amountCents).toBeGreaterThan(0n);
        expect(input.idempotencyKey.length).toBeGreaterThan(0);
        return { id: providerId, status: "pending_submission" };
      },
    },
  };
}

afterAll(async () => {
  await pool().end();
});

describe("idempotency_keys", () => {
  it("enforces a unique scope and key pair", async () => {
    const businessId = await fundedBusiness();
    await pool().query(
      `INSERT INTO idempotency_keys
         (scope, key, business_id, request_hash, response_status, response_body)
       VALUES ('owner_send_payment', $1, $2, 'hash_a', 201, '{}'::jsonb)`,
      [`key_${randomUUID()}`, businessId],
    );
    const key = `key_${randomUUID()}`;
    await pool().query(
      `INSERT INTO idempotency_keys
         (scope, key, business_id, request_hash, response_status, response_body)
       VALUES ('owner_send_payment', $1, $2, 'hash_a', 201, '{}'::jsonb)`,
      [key, businessId],
    );
    await expect(
      pool().query(
        `INSERT INTO idempotency_keys
           (scope, key, business_id, request_hash, response_status, response_body)
         VALUES ('owner_send_payment', $1, $2, 'hash_b', 201, '{}'::jsonb)`,
        [key, businessId],
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });
});

describe("sendPayment", () => {
  const request = {
    amountCents: 2_500n,
    payee: {
      name: "Acme Supplies",
      routingNumber: "110000000",
      accountNumber: "987654321",
    },
  };

  it("replays the stored response for the same key and body", async () => {
    const businessId = await fundedBusiness();
    const fake = fakeRails();
    const key = `idem_${randomUUID()}`;
    const first = await sendPayment(
      { businessId, idempotencyKey: key, request, now: NOW },
      fake.rails,
    );
    const second = await sendPayment(
      { businessId, idempotencyKey: key, request, now: NOW },
      fake.rails,
    );
    expect(first.ok).toBe(true);
    expect(second).toEqual({
      ok: true,
      status: 201,
      body: first.ok ? first.body : null,
      replayed: true,
    });
    expect(fake.calls()).toBe(1);
    const transfers = await scalar(
      "SELECT count(*) FROM ach_transfers WHERE business_id = $1",
      [businessId],
    );
    expect(transfers).toBe("1");
    const balance = await tx(async (c) => {
      await lockBusiness(c, businessId);
      return readBalance(c, businessId, NOW);
    });
    expect(balance.outboundHolds).toBe(2_500n);
    expect(balance.recorded).toBe(50_000n);
    expect(balance.available).toBe(47_500n);
  });

  it("rejects the same key with a different body", async () => {
    const businessId = await fundedBusiness();
    const fake = fakeRails();
    const key = `idem_${randomUUID()}`;
    const first = await sendPayment(
      { businessId, idempotencyKey: key, request, now: NOW },
      fake.rails,
    );
    expect(first.ok).toBe(true);
    const conflict = await sendPayment(
      {
        businessId,
        idempotencyKey: key,
        request: { ...request, amountCents: 3_000n },
        now: NOW,
      },
      fake.rails,
    );
    expect(conflict).toEqual({
      ok: false,
      status: 422,
      reason: "key_conflict",
    });
    expect(fake.calls()).toBe(1);
  });

  it("posts the debit once across submit settle and return", async () => {
    const businessId = await fundedBusiness();
    const fake = fakeRails();
    const key = `idem_${randomUUID()}`;
    const created = await sendPayment(
      { businessId, idempotencyKey: key, request, now: NOW },
      fake.rails,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const providerTransferId = created.body.providerTransferId;
    const amount = request.amountCents;

    expect(
      await applyOutboundLocal({
        businessId,
        providerTransferId,
        amount,
        occurredAt: new Date(NOW.getTime() + 1_000),
        type: "outbound_submitted",
      }),
    ).toMatchObject({ status: "applied" });

    let balance = await tx(async (c) => {
      await lockBusiness(c, businessId);
      return readBalance(c, businessId, new Date(NOW.getTime() + 1_000));
    });
    expect([
      balance.recorded,
      balance.outboundHolds,
      balance.available,
    ]).toEqual([47_500n, 0n, 47_500n]);

    expect(
      await applyOutboundLocal({
        businessId,
        providerTransferId,
        amount,
        occurredAt: new Date(NOW.getTime() + 2_000),
        type: "outbound_settled",
      }),
    ).toMatchObject({ status: "applied" });
    balance = await tx(async (c) => {
      await lockBusiness(c, businessId);
      return readBalance(c, businessId, new Date(NOW.getTime() + 2_000));
    });
    expect(balance.recorded).toBe(47_500n);

    expect(
      await applyOutboundLocal({
        businessId,
        providerTransferId,
        amount,
        occurredAt: new Date(NOW.getTime() + 3_000),
        type: "outbound_returned",
      }),
    ).toMatchObject({ status: "applied" });
    balance = await tx(async (c) => {
      await lockBusiness(c, businessId);
      return readBalance(c, businessId, new Date(NOW.getTime() + 3_000));
    });
    expect(balance.recorded).toBe(50_000n);

    const entries = await scalar(
      `SELECT count(*) FROM journal_entries
       WHERE business_id = $1 AND kind IN ('ach_out_submitted','ach_out_returned')`,
      [businessId],
    );
    expect(entries).toBe("2");

    const home = await tx(async (c) => {
      await lockBusiness(c, businessId);
      return readOwnerHome(c, businessId, new Date(NOW.getTime() + 3_000));
    });
    const items = activityOf(home.facts);
    const payment = items.find((item) => item.key.startsWith("h"));
    expect(payment?.status).toBe("returned");
    expect(payment?.steps.map((s) => s.name)).toEqual(["Sent", "Returned"]);
  });

  it("refuses a payment that exceeds available", async () => {
    const businessId = await fundedBusiness();
    const fake = fakeRails();
    const outcome = await sendPayment(
      {
        businessId,
        idempotencyKey: `idem_${randomUUID()}`,
        request: { ...request, amountCents: 60_000n },
        now: NOW,
      },
      fake.rails,
    );
    expect(outcome).toEqual({
      ok: false,
      status: 422,
      reason: "insufficient",
    });
    expect(fake.calls()).toBe(0);
  });
});
