import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { fundsAvailableAt } from "@/core/banking-days";
import { readBalance } from "@/db/balances";
import { pool, tx } from "@/db/client";
import { lockBusiness } from "@/db/ledger";
import { applySignedWebhook } from "@/providers/apply-webhook";
import {
  applyFundingPullSettledLocal,
  applyInboundCreditLocal,
  recordLocalFundingPull,
} from "@/providers/increase/simulate";

afterAll(async () => {
  await pool().end();
});

async function openLinkedBusiness(): Promise<{
  businessId: string;
  accountId: string;
  externalAccountId: string;
}> {
  const businessId = (
    await pool().query<{ id: string }>(
      "INSERT INTO businesses (name, is_test) VALUES ($1, false) RETURNING id::text AS id",
      [`avail_${randomUUID()}`],
    )
  ).rows[0]?.id;
  if (businessId === undefined) {
    throw new Error("business missing");
  }
  await pool().query(
    "INSERT INTO ledger_accounts (kind, business_id) VALUES ('customer_deposits', $1)",
    [businessId],
  );
  for (const kind of [
    "card_settlement_clearing",
    "ach_clearing",
    "suspense",
    "ops_adjustments",
  ]) {
    await pool().query(
      "INSERT INTO ledger_accounts (kind, business_id) VALUES ($1, NULL) ON CONFLICT DO NOTHING",
      [kind],
    );
  }
  const accountId = `acct_${randomUUID()}`;
  const externalAccountId = (
    await pool().query<{ id: string }>(
      `INSERT INTO external_accounts
         (business_id, kind, name, routing_number, account_number_last_four, provider_ref, status)
       VALUES ($1, 'funding_account', 'Operating', '021000021', '1234', $2, 'active')
       RETURNING id::text AS id`,
      [businessId, accountId],
    )
  ).rows[0]?.id;
  if (externalAccountId === undefined) {
    throw new Error("external account missing");
  }
  return { businessId, accountId, externalAccountId };
}

async function balanceAt(businessId: string, now: Date) {
  return tx(async (c) => {
    await lockBusiness(c, businessId);
    return readBalance(c, businessId, now);
  });
}

describe("Increase inbound availability", () => {
  it("makes a push credit available at settlement", async () => {
    const { businessId, accountId } = await openLinkedBusiness();
    const at = new Date("2026-12-04T10:00:00.000Z");
    const body = JSON.stringify({
      category: "transaction.created",
      created_at: at.toISOString(),
      data: {
        id: `txn_${randomUUID()}`,
        account_id: accountId,
        amount: 50000,
        source: { category: "inbound_ach_transfer" },
      },
    });
    const result = await applySignedWebhook({
      provider: "increase",
      eventId: `evt_${randomUUID()}`,
      body,
      payload: JSON.parse(body),
      now: at,
    });
    expect(result.outcome).toBe("accepted");
    const balance = await balanceAt(businessId, at);
    expect(balance.recorded).toBe(50000n);
    expect(balance.available).toBe(50000n);
    expect(balance.notYetAvailable).toBe(0n);
  });

  it("holds a funding pull for two banking days after settle", async () => {
    const { businessId, externalAccountId } = await openLinkedBusiness();
    const providerTransferId = `ach_transfer_${randomUUID()}`;
    await recordLocalFundingPull({
      businessId,
      externalAccountId,
      providerTransferId,
      amount: 9000n,
      state: "submitted",
    });
    const settledAt = new Date("2026-12-04T10:00:00.000Z");
    const expectedAvailableAt = fundsAvailableAt(settledAt);
    expect(expectedAvailableAt.toISOString()).toBe("2026-12-08T10:00:00.000Z");

    const outcome = await applyFundingPullSettledLocal({
      businessId,
      providerTransferId,
      amount: 9000n,
      occurredAt: settledAt,
    });
    expect(outcome.status).toBe("applied");

    const row = await pool().query<{
      available_at: Date;
      settled_at: Date;
    }>(
      "SELECT available_at, settled_at FROM ach_transfers WHERE provider_transfer_id = $1",
      [providerTransferId],
    );
    expect(row.rows[0]?.settled_at.toISOString()).toBe(settledAt.toISOString());
    expect(row.rows[0]?.available_at.toISOString()).toBe(
      expectedAvailableAt.toISOString(),
    );

    const sameDay = await balanceAt(businessId, settledAt);
    expect(sameDay.recorded).toBe(9000n);
    expect(sameDay.notYetAvailable).toBe(9000n);
    expect(sameDay.available).toBe(0n);

    const beforeRelease = await balanceAt(
      businessId,
      new Date(expectedAvailableAt.getTime() - 1),
    );
    expect(beforeRelease.notYetAvailable).toBe(9000n);
    expect(beforeRelease.available).toBe(0n);

    const afterRelease = await balanceAt(businessId, expectedAvailableAt);
    expect(afterRelease.notYetAvailable).toBe(0n);
    expect(afterRelease.available).toBe(9000n);
  });

  it("applies a local inbound credit helper the same way", async () => {
    const { businessId } = await openLinkedBusiness();
    const at = new Date("2026-12-07T12:00:00.000Z");
    const outcome = await applyInboundCreditLocal({
      businessId,
      amount: 25000n,
      occurredAt: at,
    });
    expect(outcome.status).toBe("applied");
    const balance = await balanceAt(businessId, at);
    expect(balance.recorded).toBe(25000n);
    expect(balance.available).toBe(25000n);
  });

  it("applies a pull settle webhook when settlement details are present", async () => {
    const { businessId, accountId, externalAccountId } =
      await openLinkedBusiness();
    const providerTransferId = `ach_transfer_${randomUUID()}`;
    await recordLocalFundingPull({
      businessId,
      externalAccountId,
      providerTransferId,
      amount: 4000n,
    });
    const settledAt = new Date("2026-12-07T09:00:00.000Z");
    const body = JSON.stringify({
      category: "ach_transfer.updated",
      created_at: settledAt.toISOString(),
      data: {
        id: providerTransferId,
        account_id: accountId,
        amount: -4000,
        status: "submitted",
        settlement: { settled_at: settledAt.toISOString() },
      },
    });
    const result = await applySignedWebhook({
      provider: "increase",
      eventId: `evt_${randomUUID()}`,
      body,
      payload: JSON.parse(body),
      now: settledAt,
    });
    expect(result.outcome).toBe("accepted");
    const balance = await balanceAt(businessId, settledAt);
    expect(balance.recorded).toBe(4000n);
    expect(balance.notYetAvailable).toBe(4000n);
    expect(fundsAvailableAt(settledAt).toISOString()).toBe(
      "2026-12-09T09:00:00.000Z",
    );
  });
});
