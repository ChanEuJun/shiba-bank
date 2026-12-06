import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { activityOf, findActivityItem, groupByDay } from "@/core/activity";
import { type Explanation, explainBreakdown } from "@/core/explain";
import { pool, tx } from "@/db/client";
import { scopedTo } from "@/db/scoped";
import {
  authorise,
  clear,
  createFundedBusiness,
  moveClock,
  reverse,
} from "@/db/sim";

afterAll(async () => {
  await pool().end();
});

async function load(businessId: string) {
  const home = await scopedTo({ role: "owner", businessId }).home();
  expect(home).not.toBeNull();
  if (home === null) {
    throw new Error("business missing");
  }
  const result = explainBreakdown(home.balance, home.facts);
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(`explanation of ${result.figure} does not add up`);
  }
  return { home, explanations: result.explanations };
}

function partsSum(explanation: Explanation): bigint {
  return explanation.parts.reduce((sum, part) => sum + part.amount, 0n);
}

describe("owner home data", () => {
  it("shows 500, 420, 435, 500 through the scenario and explains each figure", async () => {
    const created = await createFundedBusiness({
      name: `Owner Home ${randomUUID()}`,
      amount: 50000n,
    });
    if (!created.ok) {
      throw new Error(created.reason);
    }
    const businessId = created.businessId;

    const funded = await load(businessId);
    expect(funded.home.balance.available).toBe(50000n);
    expect(funded.home.balance.recorded).toBe(50000n);
    expect(funded.explanations.available.parts.map((p) => p.label)).toEqual([
      "Deposit received",
    ]);

    const authorised = await authorise({ businessId, amount: 8000n });
    if (!authorised.ok || authorised.authorizationToken === undefined) {
      throw new Error("authorise failed");
    }
    const held = await load(businessId);
    expect(held.home.balance.available).toBe(42000n);
    expect(held.home.balance.cardHolds).toBe(8000n);
    expect(held.explanations.available.total).toBe(42000n);
    expect(
      held.explanations.available.parts.map((p) => [p.label, p.amount]),
    ).toEqual([
      ["Deposit received", 50000n],
      ["Card purchase at SHIBA SIM BAKERY", -8000n],
    ]);
    const holdPart = held.explanations.cardHolds.parts[0];
    expect(holdPart).toMatchObject({ kind: "hold", amount: 8000n });
    const placedAt = held.home.facts.holds[0]?.hold.placedAt.getTime() ?? 0;
    expect(
      holdPart?.kind === "hold" ? holdPart.expiresAt?.getTime() : null,
    ).toBe(placedAt + 7 * 86_400_000);
    const pending = activityOf(held.home.facts);
    expect(pending.map((t) => [t.title, t.status])).toEqual([
      ["Card purchase at SHIBA SIM BAKERY", "open"],
      ["Deposit received", "received"],
    ]);

    const advanced = await moveClock({
      businessId,
      seconds: 172_800n,
      direction: "forward",
    });
    expect(advanced.ok).toBe(true);
    const later = await load(businessId);
    expect(later.home.balance.available).toBe(42000n);
    expect(later.home.facts.now.getTime()).toBeGreaterThan(
      held.home.facts.now.getTime() + 172_000_000,
    );

    const token = authorised.authorizationToken;
    const cleared = await clear({
      businessId,
      authorizationToken: token,
      amount: 6500n,
    });
    expect(cleared.ok).toBe(true);
    const settled = await load(businessId);
    expect(settled.home.balance.available).toBe(43500n);
    expect(settled.home.balance.recorded).toBe(43500n);
    expect(settled.home.balance.cardHolds).toBe(0n);
    for (const explanation of Object.values(settled.explanations)) {
      expect(partsSum(explanation)).toBe(
        settled.home.balance[explanation.figure],
      );
    }
    const card = activityOf(settled.home.facts)[0];
    expect(card?.status).toBe("paid");
    expect(card?.steps.map((s) => s.name)).toEqual(["Authorised", "Cleared"]);

    const reversed = await reverse({
      businessId,
      authorizationToken: token,
      amount: 6500n,
    });
    expect(reversed.ok).toBe(true);
    const final = await load(businessId);
    expect(final.home.balance.available).toBe(50000n);
    expect(final.explanations.available.total).toBe(50000n);
    expect(final.explanations.available.parts.map((p) => p.amount)).toEqual([
      50000n,
      -6500n,
      6500n,
    ]);
    const items = activityOf(final.home.facts);
    expect(items.map((t) => [t.title, t.status])).toEqual([
      ["Card purchase at SHIBA SIM BAKERY", "reversed"],
      ["Deposit received", "received"],
    ]);
    expect(items[0]?.steps.map((s) => s.name)).toEqual([
      "Authorised",
      "Cleared",
      "Reversed",
    ]);
    expect(groupByDay(items).length).toBeGreaterThan(0);
  });

  it("reads nothing of another business and returns null for a missing one", async () => {
    const mine = await createFundedBusiness({
      name: `Owner Home A ${randomUUID()}`,
      amount: 1000n,
    });
    const other = await createFundedBusiness({
      name: `Owner Home B ${randomUUID()}`,
      amount: 2000n,
    });
    if (!mine.ok || !other.ok) {
      throw new Error("create failed");
    }
    const theirs = await authorise({
      businessId: other.businessId,
      amount: 700n,
    });
    expect(theirs.ok).toBe(true);
    const theirPull = await addPull(other.businessId, 900n);
    const home = await load(mine.businessId);
    expect(home.home.balance.recorded).toBe(1000n);
    expect(home.home.facts.entries).toHaveLength(1);
    const theirFacts = (await load(other.businessId)).home.facts;
    const theirHold = theirFacts.holds[0];
    expect(theirHold).toBeDefined();
    const mineFacts = home.home.facts;
    expect(mineFacts.holds).toEqual([]);
    expect(mineFacts.pulls).toEqual([]);
    const theirEntryIds = new Set(theirFacts.entries.map((e) => e.id));
    expect(mineFacts.entries.some((e) => theirEntryIds.has(e.id))).toBe(false);
    expect(mineFacts.pulls.some((p) => p.id === theirPull)).toBe(false);
    const items = activityOf(mineFacts);
    expect(items.map((i) => i.key)).toEqual([`e${mineFacts.entries[0]?.id}`]);
    expect(findActivityItem(items, `h${theirHold?.id}`)).toBeNull();
    for (const key of ["zzz", "h", "e", ""]) {
      expect(findActivityItem(items, key)).toBeNull();
    }
    expect(
      await scopedTo({ role: "owner", businessId: "999999999999" }).home(),
    ).toBeNull();
  });

  it("lets a card hold lapse after seven simulated days", async () => {
    const created = await createFundedBusiness({
      name: `Owner Home Expiry ${randomUUID()}`,
      amount: 50000n,
    });
    if (!created.ok) {
      throw new Error(created.reason);
    }
    const businessId = created.businessId;
    const authorised = await authorise({ businessId, amount: 8000n });
    expect(authorised.ok).toBe(true);
    const before = await load(businessId);
    expect(before.home.balance.cardHolds).toBe(8000n);
    const placedAt = before.home.facts.holds[0]?.hold.placedAt.getTime() ?? 0;
    const part = before.explanations.cardHolds.parts[0];
    expect(part?.kind === "hold" ? part.expiresAt?.getTime() : null).toBe(
      placedAt + 7 * 86_400_000,
    );
    const advanced = await moveClock({
      businessId,
      seconds: 8n * 86_400n,
      direction: "forward",
    });
    expect(advanced.ok).toBe(true);
    const after = await load(businessId);
    expect(after.home.balance.cardHolds).toBe(0n);
    expect(after.home.balance.available).toBe(50000n);
    expect(after.explanations.cardHolds.parts).toEqual([]);
    expect(after.home.facts.now.getTime()).toBeGreaterThan(
      before.home.facts.now.getTime() + 7 * 86_400_000,
    );
    const { rows } = await pool().query<{ offset_seconds: string }>(
      "SELECT clock_offset_seconds::text AS offset_seconds FROM businesses WHERE id = $1",
      [businessId],
    );
    expect(rows[0]?.offset_seconds).toBe(String(8n * 86_400n));
    expect(activityOf(after.home.facts)[0]?.status).toBe("expired");
  });

  it("explains a funding pull that is not yet spendable", async () => {
    const created = await createFundedBusiness({
      name: `Owner Home Pull ${randomUUID()}`,
      amount: 1000n,
    });
    if (!created.ok) {
      throw new Error(created.reason);
    }
    await addPull(created.businessId, 900n);
    const { home, explanations } = await load(created.businessId);
    expect(home.balance.notYetAvailable).toBe(900n);
    expect(partsSum(explanations.notYetAvailable)).toBe(900n);
    expect(explanations.notYetAvailable.parts).toHaveLength(1);
    expect(home.balance.available).toBe(1000n);
  });
});

async function addPull(businessId: string, amount: bigint): Promise<string> {
  const account = await pool().query<{ id: string }>(
    "INSERT INTO external_accounts (business_id, kind, name, routing_number, account_number_last_four, status) VALUES ($1, 'funding_account', 'test', '110000000', '0000', 'verified') RETURNING id::text AS id",
    [businessId],
  );
  const settledAt = new Date(Date.now() - 60_000);
  const pull = await pool().query<{ id: string }>(
    "INSERT INTO ach_transfers (business_id, external_account_id, direction, amount, state, settled_at, available_at) VALUES ($1, $2, 'funding_pull', $3, 'settled', $4, $4) RETURNING id::text AS id",
    [businessId, account.rows[0]?.id, amount.toString(), settledAt],
  );
  await tx(async (c) => {
    const entry = await c.query<{ id: string }>(
      "INSERT INTO journal_entries (business_id, kind, simulation_label, effective_at) VALUES ($1, 'ach_pull_settled', $2, $3) RETURNING id::text AS id",
      [businessId, `pull-${randomUUID()}`, settledAt],
    );
    const accounts = await c.query<{ id: string; kind: string }>(
      "SELECT id::text AS id, kind FROM ledger_accounts WHERE kind = 'ach_clearing' OR (kind = 'customer_deposits' AND business_id = $1)",
      [businessId],
    );
    const clearing = accounts.rows.find((r) => r.kind === "ach_clearing")?.id;
    const deposits = accounts.rows.find(
      (r) => r.kind === "customer_deposits",
    )?.id;
    await c.query(
      "INSERT INTO journal_lines (entry_id, account_id, direction, amount) VALUES ($1, $2, 'debit', $4), ($1, $3, 'credit', $4)",
      [entry.rows[0]?.id, clearing, deposits, amount.toString()],
    );
  });
  return pull.rows[0]?.id ?? "";
}
