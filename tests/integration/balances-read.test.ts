import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { describe, expect, it } from "vitest";
import {
  type BalanceLine,
  balanceBreakdown,
  type FundingPull,
  type HoldWithEvents,
  recordedBalance,
} from "@/core/balances";
import { readBalance } from "@/db/balances";
import { pool } from "@/db/client";

type SeedLine = {
  direction: "debit" | "credit";
  amount: bigint;
  effectiveAt: Date;
};
type SeedHold = {
  source: "card_auth" | "ach_out";
  amount: bigint;
  placedAt: Date;
  events: readonly (
    | { type: "captured" | "released"; amount: bigint; effectiveAt: Date }
    | { type: "expired"; effectiveAt: Date }
  )[];
};
type SeedPull = {
  direction?: "funding_pull" | "outbound_payment";
  amount: bigint;
  settledAt: Date;
  returnedAt: Date | null;
};
type Seed = {
  lines: readonly SeedLine[];
  holds: readonly SeedHold[];
  pulls: readonly SeedPull[];
};

const now = new Date("2026-12-02T12:00:00.000Z");
function hoursFromNow(hours: number): Date {
  return new Date(now.getTime() + hours * 3_600_000);
}

async function scalar(
  c: PoolClient,
  sql: string,
  params: unknown[] = [],
): Promise<string> {
  const { rows } = await c.query(sql, params);
  return String(Object.values(rows[0])[0]);
}

async function inTransaction<T>(
  work: (c: PoolClient) => Promise<T>,
): Promise<T> {
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    const result = await work(c);
    await c.query("COMMIT");
    return result;
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    c.release();
  }
}

async function newBusiness(c: PoolClient): Promise<string> {
  const id = await scalar(
    c,
    "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id",
    [`test_${randomUUID()}`],
  );
  await c.query(
    "INSERT INTO ledger_accounts (kind, business_id) VALUES ('customer_deposits', $1)",
    [id],
  );
  return id;
}

async function clearingAccount(c: PoolClient): Promise<string> {
  await c.query(
    "INSERT INTO ledger_accounts (kind) VALUES ('ach_clearing') ON CONFLICT DO NOTHING",
  );
  return scalar(
    c,
    "SELECT id FROM ledger_accounts WHERE kind = 'ach_clearing' AND business_id IS NULL",
  );
}

async function seedLine(c: PoolClient, businessId: string, line: SeedLine) {
  const deposits = await scalar(
    c,
    "SELECT id FROM ledger_accounts WHERE kind = 'customer_deposits' AND business_id = $1",
    [businessId],
  );
  const clearing = await clearingAccount(c);
  const entryId = await scalar(
    c,
    "INSERT INTO journal_entries (business_id, kind, simulation_label, effective_at) VALUES ($1, 'ach_credit_in', $2, $3) RETURNING id",
    [businessId, `test_${randomUUID()}`, line.effectiveAt],
  );
  const other = line.direction === "credit" ? "debit" : "credit";
  const insert =
    "INSERT INTO journal_lines (entry_id, account_id, direction, amount) VALUES ($1, $2, $3, $4)";
  await c.query(insert, [
    entryId,
    deposits,
    line.direction,
    line.amount.toString(),
  ]);
  await c.query(insert, [entryId, clearing, other, line.amount.toString()]);
}

async function seedHold(c: PoolClient, businessId: string, hold: SeedHold) {
  const holdId = await scalar(
    c,
    "INSERT INTO holds (business_id, source, source_ref, amount, placed_at) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [
      businessId,
      hold.source,
      `test_${randomUUID()}`,
      hold.amount.toString(),
      hold.placedAt,
    ],
  );
  for (const event of hold.events) {
    const amount = event.type === "expired" ? null : event.amount.toString();
    await c.query(
      "INSERT INTO hold_events (hold_id, type, amount, effective_at) VALUES ($1, $2, $3, $4)",
      [holdId, event.type, amount, event.effectiveAt],
    );
  }
}

async function seedPull(
  c: PoolClient,
  businessId: string,
  externalAccountId: string,
  pull: SeedPull,
) {
  await c.query(
    "INSERT INTO ach_transfers (business_id, external_account_id, direction, amount, state, settled_at, available_at, returned_at) VALUES ($1, $2, $7, $3, $4, $5, $5, $6)",
    [
      businessId,
      externalAccountId,
      pull.amount.toString(),
      pull.returnedAt ? "returned" : "settled",
      pull.settledAt,
      pull.returnedAt,
      pull.direction ?? "funding_pull",
    ],
  );
}

async function seedBusiness(c: PoolClient, seed: Seed): Promise<string> {
  const businessId = await newBusiness(c);
  const externalAccountId = await scalar(
    c,
    "INSERT INTO external_accounts (business_id, kind, name, routing_number, account_number_last_four, status) VALUES ($1, 'funding_account', 'test', '110000000', '0000', 'verified') RETURNING id",
    [businessId],
  );
  for (const line of seed.lines) await seedLine(c, businessId, line);
  for (const hold of seed.holds) await seedHold(c, businessId, hold);
  for (const pull of seed.pulls)
    await seedPull(c, businessId, externalAccountId, pull);
  return businessId;
}

function expected(seed: Seed) {
  const lines: BalanceLine[] = seed.lines
    .filter((line) => line.effectiveAt.getTime() <= now.getTime())
    .map(({ direction, amount }) => ({ direction, amount }));
  const holds: HoldWithEvents[] = seed.holds
    .filter((hold) => hold.placedAt.getTime() <= now.getTime())
    .map((hold) => ({
      hold: {
        amount: hold.amount,
        placedAt: hold.placedAt,
        source: hold.source,
      },
      events: hold.events.filter(
        (event) => event.effectiveAt.getTime() <= now.getTime(),
      ),
    }));
  const pulls: FundingPull[] = seed.pulls
    .filter((pull) => (pull.direction ?? "funding_pull") === "funding_pull")
    .map(({ amount, settledAt, returnedAt }) => ({
      amount,
      settledAt,
      returnedAt,
    }));
  return balanceBreakdown({
    recorded: recordedBalance(lines),
    holds,
    pulls,
    now,
  });
}

async function seedAndRead(subject: Seed, ...others: Seed[]) {
  const subjectId = await inTransaction(async (c) => {
    const id = await seedBusiness(c, subject);
    for (const seed of others) await seedBusiness(c, seed);
    return id;
  });
  return inTransaction(async (c) => readBalance(c, subjectId, now));
}

const empty: Seed = { lines: [], holds: [], pulls: [] };
function credit(amount: bigint, effectiveAt = hoursFromNow(-48)): SeedLine {
  return { direction: "credit", amount, effectiveAt };
}

describe("readBalance", () => {
  it("returns zeros for a business with no rows", async () => {
    const balance = await seedAndRead(empty);
    expect(balance).toEqual(expected(empty));
    expect(balance.recorded).toBe(0n);
    expect(balance.overdrawn).toBe(false);
  });

  it("never counts another business's rows", async () => {
    const mine: Seed = { ...empty, lines: [credit(1_000n)] };
    const theirs: Seed = {
      lines: [credit(9_999n)],
      holds: [
        {
          source: "card_auth",
          amount: 500n,
          placedAt: hoursFromNow(-1),
          events: [],
        },
      ],
      pulls: [{ amount: 700n, settledAt: hoursFromNow(-24), returnedAt: null }],
    };
    const balance = await seedAndRead(mine, theirs);
    expect(balance).toEqual(expected(mine));
    expect(balance.recorded).toBe(1_000n);
  });

  it("excludes a line effective after now", async () => {
    const seed: Seed = {
      ...empty,
      lines: [
        credit(1_000n),
        credit(250n, hoursFromNow(1)),
        { direction: "debit", amount: 100n, effectiveAt: hoursFromNow(-1) },
      ],
    };
    const balance = await seedAndRead(seed);
    expect(balance).toEqual(expected(seed));
    expect(balance.recorded).toBe(900n);
  });

  it("counts a hold captured partly before now and partly after as only partly captured", async () => {
    const seed: Seed = {
      ...empty,
      lines: [credit(10_000n)],
      holds: [
        {
          source: "card_auth",
          amount: 1_000n,
          placedAt: hoursFromNow(-30),
          events: [
            { type: "captured", amount: 300n, effectiveAt: hoursFromNow(-2) },
            { type: "captured", amount: 400n, effectiveAt: hoursFromNow(2) },
          ],
        },
      ],
    };
    const balance = await seedAndRead(seed);
    expect(balance).toEqual(expected(seed));
    expect(balance.cardHolds).toBe(700n);
  });

  it("applies the two banking day window and returns to funding pulls", async () => {
    const seed: Seed = {
      ...empty,
      lines: [credit(100_000n)],
      pulls: [
        {
          amount: 1_000n,
          settledAt: new Date("2026-12-01T09:00:00.000Z"),
          returnedAt: null,
        },
        {
          amount: 2_000n,
          settledAt: new Date("2026-11-27T09:00:00.000Z"),
          returnedAt: null,
        },
        {
          amount: 4_000n,
          settledAt: new Date("2026-12-01T09:00:00.000Z"),
          returnedAt: hoursFromNow(-3),
        },
        {
          amount: 8_000n,
          settledAt: new Date("2026-12-01T09:00:00.000Z"),
          returnedAt: hoursFromNow(3),
        },
      ],
    };
    const balance = await seedAndRead(seed);
    expect(balance).toEqual(expected(seed));
    expect(balance.notYetAvailable).toBe(9_000n);
  });

  it("keeps amounts above 2^53 cents exact", async () => {
    const big = 2n ** 53n + 12_345n;
    const seed: Seed = {
      lines: [credit(big), credit(big + 1n)],
      holds: [
        {
          source: "ach_out",
          amount: big,
          placedAt: hoursFromNow(-1),
          events: [],
        },
      ],
      pulls: [
        {
          amount: big + 7n,
          settledAt: new Date("2026-12-01T09:00:00.000Z"),
          returnedAt: null,
        },
      ],
    };
    const balance = await seedAndRead(seed);
    expect(balance).toEqual(expected(seed));
    expect(balance.recorded).toBe(2n * big + 1n);
    expect(balance.outboundHolds).toBe(big);
    expect(balance.notYetAvailable).toBe(big + 7n);
  });
});

describe("readBalance boundaries", () => {
  const settledEarly = new Date("2026-12-01T09:00:00.000Z");

  it("ignores a hold placed after now", async () => {
    const seed: Seed = {
      ...empty,
      lines: [credit(5_000n)],
      holds: [
        {
          source: "card_auth",
          amount: 111n,
          placedAt: hoursFromNow(1),
          events: [],
        },
      ],
    };
    const balance = await seedAndRead(seed);
    expect(balance).toEqual(expected(seed));
    expect(balance.cardHolds).toBe(0n);
  });

  it("counts a hold placed exactly at now", async () => {
    const seed: Seed = {
      ...empty,
      holds: [{ source: "ach_out", amount: 222n, placedAt: now, events: [] }],
    };
    const balance = await seedAndRead(seed);
    expect(balance).toEqual(expected(seed));
    expect(balance.outboundHolds).toBe(222n);
  });

  it("counts a line effective exactly at now", async () => {
    const seed: Seed = { ...empty, lines: [credit(333n, now)] };
    const balance = await seedAndRead(seed);
    expect(balance).toEqual(expected(seed));
    expect(balance.recorded).toBe(333n);
  });

  it("applies a hold event effective exactly at now", async () => {
    const seed: Seed = {
      ...empty,
      holds: [
        {
          source: "card_auth",
          amount: 1_000n,
          placedAt: hoursFromNow(-5),
          events: [{ type: "captured", amount: 444n, effectiveAt: now }],
        },
      ],
    };
    const balance = await seedAndRead(seed);
    expect(balance).toEqual(expected(seed));
    expect(balance.cardHolds).toBe(556n);
  });

  it("counts a pull settled exactly at now as not yet available", async () => {
    const seed: Seed = {
      ...empty,
      pulls: [{ amount: 555n, settledAt: now, returnedAt: null }],
    };
    const balance = await seedAndRead(seed);
    expect(balance).toEqual(expected(seed));
    expect(balance.notYetAvailable).toBe(555n);
  });

  it("excludes a settled outbound payment from not yet available", async () => {
    const seed: Seed = {
      ...empty,
      pulls: [
        {
          amount: 666n,
          settledAt: settledEarly,
          returnedAt: null,
          direction: "outbound_payment",
        },
        { amount: 7n, settledAt: settledEarly, returnedAt: null },
      ],
    };
    const balance = await seedAndRead(seed);
    expect(balance).toEqual(expected(seed));
    expect(balance.notYetAvailable).toBe(7n);
  });

  it("gives the same result when hold events are inserted out of order", async () => {
    const seed: Seed = {
      ...empty,
      holds: [
        {
          source: "card_auth",
          amount: 1_000n,
          placedAt: hoursFromNow(-30),
          events: [
            { type: "captured", amount: 123n, effectiveAt: hoursFromNow(-1) },
            { type: "released", amount: 77n, effectiveAt: hoursFromNow(-10) },
            { type: "captured", amount: 50n, effectiveAt: hoursFromNow(-20) },
          ],
        },
      ],
    };
    const balance = await seedAndRead(seed);
    expect(balance).toEqual(expected(seed));
    expect(balance.cardHolds).toBe(750n);
  });
});

describe("ach_transfers returned_at check", () => {
  async function insertPull(settledAt: Date | null, returnedAt: Date) {
    await inTransaction(async (c) => {
      const businessId = await newBusiness(c);
      const externalAccountId = await scalar(
        c,
        "INSERT INTO external_accounts (business_id, kind, name, routing_number, account_number_last_four, status) VALUES ($1, 'funding_account', 'test', '110000000', '0000', 'verified') RETURNING id",
        [businessId],
      );
      await c.query(
        "INSERT INTO ach_transfers (business_id, external_account_id, direction, amount, state, settled_at, returned_at) VALUES ($1, $2, 'funding_pull', 100, 'returned', $3, $4)",
        [businessId, externalAccountId, settledAt, returnedAt],
      );
    });
  }

  it("accepts a return recorded before the settlement arrives", async () => {
    await expect(insertPull(null, hoursFromNow(-1))).resolves.toBeUndefined();
  });

  it("accepts a return at the same instant as the settlement", async () => {
    const at = hoursFromNow(-1);
    await expect(insertPull(at, at)).resolves.toBeUndefined();
  });

  it("rejects a return earlier than the settlement", async () => {
    await expect(
      insertPull(hoursFromNow(-1), hoursFromNow(-2)),
    ).rejects.toThrow(/ach_transfers_returned_after_settled/);
  });
});
