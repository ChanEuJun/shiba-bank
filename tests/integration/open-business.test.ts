import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { verifyPassword } from "@/auth/password";
import { pool } from "@/db/client";
import { openBusiness } from "@/db/open-business";

afterAll(async () => {
  await pool().end();
});

describe("openBusiness", () => {
  it("creates one business and one owner with is_test false", async () => {
    const handle = `owner-${randomUUID()}`;
    const password = `pw-${randomUUID()}`;
    const result = await openBusiness({
      name: `Cafe ${randomUUID()}`,
      handle,
      password,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.reason);
    }
    expect(result.isTest).toBe(false);

    const business = await pool().query<{
      is_test: boolean;
      name: string;
    }>("SELECT is_test, name FROM businesses WHERE id = $1", [
      result.businessId,
    ]);
    expect(business.rows[0]?.is_test).toBe(false);

    const users = await pool().query<{
      id: string;
      role: string;
      business_id: string;
      password_hash: string;
    }>(
      "SELECT id::text AS id, role, business_id::text AS business_id, password_hash FROM users WHERE handle = $1",
      [handle],
    );
    expect(users.rows).toHaveLength(1);
    expect(users.rows[0]).toMatchObject({
      id: result.userId,
      role: "owner",
      business_id: result.businessId,
    });
    expect(
      await verifyPassword(password, users.rows[0]?.password_hash ?? ""),
    ).toBe(true);

    const deposits = await pool().query(
      "SELECT id FROM ledger_accounts WHERE kind = 'customer_deposits' AND business_id = $1",
      [result.businessId],
    );
    expect(deposits.rows).toHaveLength(1);

    const ops = await pool().query(
      "SELECT id FROM users WHERE business_id = $1 AND role = 'ops'",
      [result.businessId],
    );
    expect(ops.rows).toHaveLength(0);
  });

  it("rejects a duplicate handle and never grants ops", async () => {
    const handle = `dup-${randomUUID()}`;
    const first = await openBusiness({
      name: "First",
      handle,
      password: "secret-one",
    });
    expect(first.ok).toBe(true);

    const second = await openBusiness({
      name: "Second",
      handle,
      password: "secret-two",
    });
    expect(second).toEqual({ ok: false, reason: "handle_taken" });

    const roles = await pool().query<{ role: string }>(
      "SELECT role FROM users WHERE handle = $1",
      [handle],
    );
    expect(roles.rows.map((row) => row.role)).toEqual(["owner"]);
  });

  it("persists Increase deposit instructions and optional card via rails", async () => {
    const handle = `rails-${randomUUID()}`;
    const accountId = `acct_${randomUUID()}`;
    const result = await openBusiness(
      {
        name: `Rails ${randomUUID()}`,
        handle,
        password: "secret",
      },
      {
        async createIncreaseAccount() {
          return {
            accountId,
            routingNumber: "021000021",
            accountNumberLastFour: "4321",
            accountNumberId: `acn_${randomUUID()}`,
          };
        },
        async issueLithicCard() {
          return { lastFour: "4242", providerToken: `card_${randomUUID()}` };
        },
      },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.reason);
    }
    expect(result.increase?.accountId).toBe(accountId);
    expect(result.card?.lastFour).toBe("4242");

    const external = await pool().query<{
      kind: string;
      provider_ref: string;
      routing_number: string;
      account_number_last_four: string;
    }>(
      `SELECT kind, provider_ref, routing_number, account_number_last_four
       FROM external_accounts WHERE business_id = $1`,
      [result.businessId],
    );
    expect(external.rows).toEqual([
      {
        kind: "funding_account",
        provider_ref: accountId,
        routing_number: "021000021",
        account_number_last_four: "4321",
      },
    ]);

    const cards = await pool().query<{ last_four: string; provider: string }>(
      "SELECT last_four, provider FROM cards WHERE business_id = $1",
      [result.businessId],
    );
    expect(cards.rows).toEqual([{ last_four: "4242", provider: "lithic" }]);
  });

  it("rejects blank input", async () => {
    expect(
      await openBusiness({ name: "  ", handle: "x", password: "y" }),
    ).toEqual({ ok: false, reason: "invalid_input" });
  });
});
