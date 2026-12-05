import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { pool } from "@/db/client";

async function scalar(sql: string, params: unknown[] = []): Promise<string> {
  const { rows } = await pool().query(sql, params);
  return String(Object.values(rows[0])[0]);
}

async function newBusiness(offsetSeconds = 0): Promise<string> {
  return scalar(
    "INSERT INTO businesses (name, is_test, clock_offset_seconds) VALUES ($1, true, $2) RETURNING id",
    [`test_${randomUUID()}`, offsetSeconds],
  );
}

async function createDepositsAccount(businessId: string): Promise<string> {
  return scalar(
    "INSERT INTO ledger_accounts (kind, business_id) VALUES ('customer_deposits', $1) RETURNING id",
    [businessId],
  );
}

async function depositsAccount(businessId: string): Promise<string> {
  await pool().query(
    "INSERT INTO ledger_accounts (kind, business_id) VALUES ('customer_deposits', $1) ON CONFLICT DO NOTHING",
    [businessId],
  );
  return scalar(
    "SELECT id FROM ledger_accounts WHERE kind = 'customer_deposits' AND business_id = $1",
    [businessId],
  );
}

async function clearingAccount(): Promise<string> {
  await pool().query(
    "INSERT INTO ledger_accounts (kind) VALUES ('ach_clearing') ON CONFLICT DO NOTHING",
  );
  return scalar(
    "SELECT id FROM ledger_accounts WHERE kind = 'ach_clearing' AND business_id IS NULL",
  );
}

async function insertEntry(
  db: Pick<PoolClient, "query">,
  businessId: string,
): Promise<string> {
  const { rows } = await db.query(
    "INSERT INTO journal_entries (business_id, kind, simulation_label, effective_at) VALUES ($1, 'ach_pull_settled', $2, now()) RETURNING id",
    [businessId, `test_${randomUUID()}`],
  );
  return String(rows[0].id);
}

async function insertLine(
  db: Pick<PoolClient, "query">,
  entryId: string,
  accountId: string,
  direction: "debit" | "credit",
  amount: number,
) {
  await db.query(
    "INSERT INTO journal_lines (entry_id, account_id, direction, amount) VALUES ($1, $2, $3, $4)",
    [entryId, accountId, direction, amount],
  );
}

async function inTransaction(
  work: (db: PoolClient) => Promise<void>,
): Promise<void> {
  const db = await pool().connect();
  try {
    await db.query("BEGIN");
    await work(db);
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

async function postedEntry(
  amount: number,
  existingBusinessId?: string,
): Promise<{
  businessId: string;
  entryId: string;
}> {
  const businessId = existingBusinessId ?? (await newBusiness());
  const deposits = await depositsAccount(businessId);
  const clearing = await clearingAccount();
  let entryId = "";
  await inTransaction(async (db) => {
    entryId = await insertEntry(db, businessId);
    await insertLine(db, entryId, clearing, "debit", amount);
    await insertLine(db, entryId, deposits, "credit", amount);
  });
  return { businessId, entryId };
}

async function newHold(businessId: string, amount: number): Promise<string> {
  return scalar(
    "INSERT INTO holds (business_id, source, source_ref, amount, placed_at) VALUES ($1, 'card_auth', $2, $3, now()) RETURNING id",
    [businessId, `test_${randomUUID()}`, amount],
  );
}

function holdEvent(holdId: string, type: string, amount: number | null) {
  return pool().query(
    "INSERT INTO hold_events (hold_id, type, amount, effective_at) VALUES ($1, $2, $3, now())",
    [holdId, type, amount],
  );
}

async function newProviderEvent(): Promise<string> {
  return scalar(
    "INSERT INTO provider_events (provider, event_id, event_type, payload, payload_sha256) VALUES ('test', $1, 't', '{\"a\":1}', 'x') RETURNING id",
    [`test_${randomUUID()}`],
  );
}

function errorSummary(error: unknown): string {
  if (error instanceof Error) {
    const code = "code" in error ? String(error.code) : "";
    return `${error.message} ${code}`;
  }
  return "unknown error";
}

async function waitUntilBlocked(pid: number): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const { rowCount } = await pool().query(
      "SELECT 1 FROM pg_stat_activity WHERE pid = $1 AND wait_event_type = 'Lock'",
      [pid],
    );
    if (rowCount) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("second client never blocked on a lock");
}

async function raceInserts(sql: string, params: unknown[]): Promise<string> {
  const a = await pool().connect();
  const b = await pool().connect();
  let broken = false;
  try {
    await a.query("BEGIN");
    await b.query("BEGIN");
    const { rows } = await b.query("SELECT pg_backend_pid() AS pid");
    await a.query(sql, params);
    const outcome = b.query(sql, params).then(
      () => "ok",
      (error: Error) => error.message,
    );
    await waitUntilBlocked(Number(rows[0].pid));
    await a.query("COMMIT");
    return await outcome;
  } catch (error) {
    broken = true;
    throw error;
  } finally {
    await a.query("ROLLBACK").catch(() => {
      broken = true;
    });
    await b.query("ROLLBACK").catch(() => {
      broken = true;
    });
    a.release(broken);
    b.release(broken);
  }
}

const APPEND_ONLY_TABLES = [
  "journal_entries",
  "journal_lines",
  "holds",
  "hold_events",
  "entry_links",
  "ach_transfer_events",
  "provider_events",
  "webhook_deliveries",
];

describe("ledger schema", { timeout: 60000 }, () => {
  afterAll(() => pool().end());

  it("commits a balanced two-line entry", async () => {
    const { entryId } = await postedEntry(500);
    const lines = await scalar(
      "SELECT count(*) FROM journal_lines WHERE entry_id = $1",
      [entryId],
    );
    expect(lines).toBe("2");
  });

  it("rejects an unbalanced entry at commit", async () => {
    const businessId = await newBusiness();
    const deposits = await depositsAccount(businessId);
    const clearing = await clearingAccount();
    await expect(
      inTransaction(async (db) => {
        const entryId = await insertEntry(db, businessId);
        await insertLine(db, entryId, clearing, "debit", 500);
        await insertLine(db, entryId, deposits, "credit", 400);
      }),
    ).rejects.toThrow(/unbalanced entry/);
  });

  it("rejects an entry with no lines at commit", async () => {
    const businessId = await newBusiness();
    await expect(
      inTransaction(async (db) => {
        await insertEntry(db, businessId);
      }),
    ).rejects.toThrow(/fewer than 2 lines/);
  });

  it("rejects an entry with a single line at commit", async () => {
    const businessId = await newBusiness();
    const deposits = await depositsAccount(businessId);
    await expect(
      inTransaction(async (db) => {
        const entryId = await insertEntry(db, businessId);
        await insertLine(db, entryId, deposits, "credit", 100);
      }),
    ).rejects.toThrow(/fewer than 2 lines/);
  });

  it("refuses UPDATE and DELETE on every append-only table", async () => {
    const { businessId, entryId } = await postedEntry(300);
    const holdId = await newHold(businessId, 100);
    await holdEvent(holdId, "released", 10);
    const { entryId: otherEntryId } = await postedEntry(300, businessId);
    await pool().query(
      "INSERT INTO entry_links (from_entry_id, to_entry_id, kind, amount, linked_by) VALUES ($1, $2, 'reverses', 1, 'auto')",
      [otherEntryId, entryId],
    );
    const externalAccountId = await scalar(
      "INSERT INTO external_accounts (business_id, kind, name, routing_number, account_number_last_four, status) VALUES ($1, 'payee', 'p', '110000000', '1234', 'active') RETURNING id",
      [businessId],
    );
    const transferId = await scalar(
      "INSERT INTO ach_transfers (business_id, external_account_id, direction, amount, state) VALUES ($1, $2, 'outbound_payment', 100, 'created') RETURNING id",
      [businessId, externalAccountId],
    );
    await pool().query(
      "INSERT INTO ach_transfer_events (transfer_id, from_state, to_state, inferred) VALUES ($1, 'created', 'submitted', false)",
      [transferId],
    );
    const tables = [
      "journal_entries",
      "journal_lines",
      "holds",
      "hold_events",
      "entry_links",
      "ach_transfer_events",
    ];
    for (const table of tables) {
      await expect(
        pool().query(
          `UPDATE ${table} SET id = id WHERE id = (SELECT min(id) FROM ${table})`,
        ),
      ).rejects.toThrow(/append-only/);
      await expect(
        pool().query(
          `DELETE FROM ${table} WHERE id = (SELECT min(id) FROM ${table})`,
        ),
      ).rejects.toThrow(/append-only/);
    }
  });

  it("lets an event become stale from received or parked and never leave stale", async () => {
    const move = (id: string, status: string) =>
      pool().query("UPDATE provider_events SET status = $2 WHERE id = $1", [
        id,
        status,
      ]);
    const fromReceived = await newProviderEvent();
    await move(fromReceived, "stale");
    for (const next of ["applied", "parked", "received"]) {
      await expect(move(fromReceived, next)).rejects.toThrow(
        /status cannot move/,
      );
    }
    const fromParked = await newProviderEvent();
    await move(fromParked, "parked");
    await move(fromParked, "stale");
    const applied = await newProviderEvent();
    await move(applied, "applied");
    await expect(move(applied, "stale")).rejects.toThrow(/status cannot move/);
  });

  it("allows only forward provider event status moves", async () => {
    const move = (id: string, status: string) =>
      pool().query("UPDATE provider_events SET status = $2 WHERE id = $1", [
        id,
        status,
      ]);
    const applied = await newProviderEvent();
    await move(applied, "applied");
    await expect(move(applied, "parked")).rejects.toThrow(/status cannot move/);
    await expect(move(applied, "received")).rejects.toThrow(
      /status cannot move/,
    );

    const parked = await newProviderEvent();
    await move(parked, "parked");
    await move(parked, "applied");

    const received = await newProviderEvent();
    await expect(move(received, "bogus")).rejects.toThrow();
  });

  it("allows setting business_id once and rejects payload edits and deletes", async () => {
    const id = await newProviderEvent();
    const businessId = await newBusiness();
    await pool().query(
      "UPDATE provider_events SET business_id = $2 WHERE id = $1",
      [id, businessId],
    );
    await expect(
      pool().query(
        "UPDATE provider_events SET business_id = $2 WHERE id = $1",
        [id, await newBusiness()],
      ),
    ).rejects.toThrow(/already set/);
    await expect(
      pool().query(
        "UPDATE provider_events SET payload = '{\"a\":2}' WHERE id = $1",
        [id],
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      pool().query(
        "UPDATE provider_events SET status = 'applied', payload_sha256 = 'y' WHERE id = $1",
        [id],
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      pool().query("DELETE FROM provider_events WHERE id = $1", [id]),
    ).rejects.toThrow(/append-only/);
  });

  it("rejects capturing or releasing more than the hold amount", async () => {
    const holdId = await newHold(await newBusiness(), 100);
    await holdEvent(holdId, "captured", 60);
    await expect(holdEvent(holdId, "released", 50)).rejects.toThrow(
      /over-allocated/,
    );
    await holdEvent(holdId, "released", 40);
    await expect(holdEvent(holdId, "captured", 1)).rejects.toThrow(
      /over-allocated/,
    );
  });

  it("rejects hold events after expiry", async () => {
    const holdId = await newHold(await newBusiness(), 100);
    await holdEvent(holdId, "expired", null);
    await expect(holdEvent(holdId, "captured", 10)).rejects.toThrow(
      /already expired/,
    );
  });

  it("requires an amount on captured and none on expired", async () => {
    const holdId = await newHold(await newBusiness(), 100);
    await expect(holdEvent(holdId, "captured", null)).rejects.toThrow();
    await expect(holdEvent(holdId, "expired", 5)).rejects.toThrow();
    await expect(holdEvent(holdId, "released", 0)).rejects.toThrow();
  });

  it("rejects entry links that exceed the linked entry amount", async () => {
    const { businessId, entryId } = await postedEntry(1000);
    const { entryId: fromId } = await postedEntry(1000, businessId);
    const link = (amount: number) =>
      pool().query(
        "INSERT INTO entry_links (from_entry_id, to_entry_id, kind, amount, linked_by) VALUES ($1, $2, 'returns', $3, 'auto')",
        [fromId, entryId, amount],
      );
    await link(600);
    await expect(link(401)).rejects.toThrow(/over-linked/);
    await link(400);
    await expect(
      pool().query(
        "INSERT INTO entry_links (from_entry_id, to_entry_id, kind, amount, linked_by) VALUES ($1, $1, 'returns', 1, 'auto')",
        [fromId],
      ),
    ).rejects.toThrow();
  });

  it("requires exactly one origin on an entry", async () => {
    const businessId = await newBusiness();
    await expect(
      pool().query(
        "INSERT INTO journal_entries (business_id, kind, effective_at) VALUES ($1, 'correction', now())",
        [businessId],
      ),
    ).rejects.toThrow(/one_origin/);
    await expect(
      pool().query(
        "INSERT INTO journal_entries (business_id, kind, correction_id, simulation_label, effective_at) VALUES ($1, 'correction', 1, 'x', now())",
        [businessId],
      ),
    ).rejects.toThrow(/one_origin/);
  });

  it("applies the business clock offset in account_now", async () => {
    const businessId = await newBusiness(3600);
    const seconds = await scalar(
      "SELECT extract(epoch FROM account_now($1) - now())",
      [businessId],
    );
    expect(Math.round(Number(seconds))).toBe(3600);
    const plain = await scalar(
      "SELECT extract(epoch FROM account_now($1) - now())",
      [await newBusiness()],
    );
    expect(Math.round(Number(plain))).toBe(0);
  });

  it("keeps ledger accounts unique and tied to a business only for customer_deposits", async () => {
    const businessId = await newBusiness();
    await createDepositsAccount(businessId);
    await expect(createDepositsAccount(businessId)).rejects.toThrow(
      /ledger_accounts_kind_business/,
    );
    await expect(
      pool().query(
        "INSERT INTO ledger_accounts (kind) VALUES ('customer_deposits')",
      ),
    ).rejects.toThrow(/ledger_accounts_business_check/);
    await expect(
      pool().query(
        "INSERT INTO ledger_accounts (kind, business_id) VALUES ('suspense', $1)",
        [businessId],
      ),
    ).rejects.toThrow(/ledger_accounts_business_check/);
    await clearingAccount();
    await expect(
      pool().query(
        "INSERT INTO ledger_accounts (kind) VALUES ('ach_clearing')",
      ),
    ).rejects.toThrow(/ledger_accounts_kind_business/);
  });

  it("rejects an entry whose credits exceed its debits", async () => {
    const businessId = await newBusiness();
    const deposits = await depositsAccount(businessId);
    const clearing = await clearingAccount();
    await expect(
      inTransaction(async (db) => {
        const entryId = await insertEntry(db, businessId);
        await insertLine(db, entryId, clearing, "debit", 400);
        await insertLine(db, entryId, deposits, "credit", 500);
      }),
    ).rejects.toThrow(/unbalanced entry/);
  });

  it("commits a balanced three-line entry", async () => {
    const businessId = await newBusiness();
    const deposits = await depositsAccount(businessId);
    const clearing = await clearingAccount();
    await inTransaction(async (db) => {
      const entryId = await insertEntry(db, businessId);
      await insertLine(db, entryId, deposits, "debit", 500);
      await insertLine(db, entryId, clearing, "credit", 300);
      await insertLine(db, entryId, clearing, "credit", 200);
    });
  });

  it("rejects lines added to an entry committed earlier", async () => {
    const { businessId, entryId } = await postedEntry(500);
    const deposits = await depositsAccount(businessId);
    const clearing = await clearingAccount();
    await expect(
      inTransaction(async (db) => {
        await insertLine(db, entryId, clearing, "debit", 100);
        await insertLine(db, entryId, deposits, "credit", 100);
      }),
    ).rejects.toThrow(/is not new/);
    await expect(
      inTransaction(async (db) => {
        await insertLine(db, entryId, deposits, "credit", 100);
      }),
    ).rejects.toThrow(/is not new/);
  });

  it("rejects a customer_deposits line from another business", async () => {
    const businessId = await newBusiness();
    const otherDeposits = await depositsAccount(await newBusiness());
    const clearing = await clearingAccount();
    await expect(
      inTransaction(async (db) => {
        const entryId = await insertEntry(db, businessId);
        await insertLine(db, entryId, clearing, "debit", 100);
        await insertLine(db, entryId, otherDeposits, "credit", 100);
      }),
    ).rejects.toThrow(/belongs to another business/);
  });

  it.each([
    ["id", "id + 1000000"],
    ["provider", "'other'"],
    ["event_id", "'other'"],
    ["event_type", "'other'"],
    ["payload", "'{\"b\":2}'::jsonb"],
    ["payload_sha256", "'other'"],
    ["occurred_at", "now()"],
    ["received_at", "now() + interval '1 day'"],
  ])("rejects an edit of provider_events.%s", async (column, value) => {
    const id = await newProviderEvent();
    await expect(
      pool().query(
        `UPDATE provider_events SET ${column} = ${value} WHERE id = $1`,
        [id],
      ),
    ).rejects.toThrow(/append-only/);
  });

  it("rejects clearing provider_events business_id and parked back to received", async () => {
    const id = await newProviderEvent();
    await pool().query(
      "UPDATE provider_events SET business_id = $2 WHERE id = $1",
      [id, await newBusiness()],
    );
    await expect(
      pool().query(
        "UPDATE provider_events SET business_id = NULL WHERE id = $1",
        [id],
      ),
    ).rejects.toThrow(/already set/);
    await pool().query(
      "UPDATE provider_events SET status = 'parked' WHERE id = $1",
      [id],
    );
    await expect(
      pool().query(
        "UPDATE provider_events SET status = 'received' WHERE id = $1",
        [id],
      ),
    ).rejects.toThrow(/status cannot move/);
  });

  it("rejects released or expired after expiry and counts per hold", async () => {
    const businessId = await newBusiness();
    const expired = await newHold(businessId, 100);
    await holdEvent(expired, "expired", null);
    await expect(holdEvent(expired, "released", 10)).rejects.toThrow(
      /already expired/,
    );
    await expect(holdEvent(expired, "expired", null)).rejects.toThrow(
      /already expired/,
    );
    const other = await newHold(businessId, 100);
    await holdEvent(other, "captured", 100);
  });

  it("serialises concurrent captures of the same hold", async () => {
    const holdId = await newHold(await newBusiness(), 100);
    const outcome = await raceInserts(
      "INSERT INTO hold_events (hold_id, type, amount, effective_at) VALUES ($1, 'captured', 60, now())",
      [holdId],
    );
    expect(outcome).toMatch(/over-allocated/);
  });

  it("serialises concurrent links to the same entry", async () => {
    const { businessId, entryId } = await postedEntry(1000);
    const { entryId: fromId } = await postedEntry(1000, businessId);
    const outcome = await raceInserts(
      "INSERT INTO entry_links (from_entry_id, to_entry_id, kind, amount, linked_by) VALUES ($1, $2, 'returns', 600, 'auto')",
      [fromId, entryId],
    );
    expect(outcome).toMatch(/over-linked/);
  });

  it("counts reverses links towards the cap with returns links", async () => {
    const { businessId, entryId } = await postedEntry(1000);
    const { entryId: fromId } = await postedEntry(1000, businessId);
    const link = (kind: string, amount: number) =>
      pool().query(
        "INSERT INTO entry_links (from_entry_id, to_entry_id, kind, amount, linked_by) VALUES ($1, $2, $3, $4, 'auto')",
        [fromId, entryId, kind, amount],
      );
    await link("reverses", 600);
    await expect(link("returns", 401)).rejects.toThrow(/over-linked/);
    await link("returns", 400);
  });

  it("rejects TRUNCATE on every append-only table", async () => {
    const db = await pool().connect();
    try {
      for (const table of APPEND_ONLY_TABLES) {
        await db.query("BEGIN");
        await expect(db.query(`TRUNCATE ${table} CASCADE`)).rejects.toThrow(
          /append-only/,
        );
        await db.query("ROLLBACK");
      }
    } finally {
      db.release();
    }
  });

  it("rejects rows that break the state and amount constraints", async () => {
    const businessId = await newBusiness();
    const externalAccountId = await scalar(
      "INSERT INTO external_accounts (business_id, kind, name, routing_number, account_number_last_four, status) VALUES ($1, 'payee', 'p', '110000000', '1234', 'active') RETURNING id",
      [businessId],
    );
    const cardId = await scalar(
      "INSERT INTO cards (business_id, provider, provider_token, last_four, status) VALUES ($1, 'test', $2, '4242', 'active') RETURNING id",
      [businessId, `test_${randomUUID()}`],
    );
    const transferId = await scalar(
      "INSERT INTO ach_transfers (business_id, external_account_id, direction, amount, state) VALUES ($1, $2, 'outbound_payment', 100, 'created') RETURNING id",
      [businessId, externalAccountId],
    );
    const transfer = (
      direction: string,
      state: string,
      settled: string,
      available: string,
    ) =>
      pool().query(
        `INSERT INTO ach_transfers (business_id, external_account_id, direction, amount, state, settled_at, available_at) VALUES ($1, $2, $3, 100, $4, ${settled}, ${available})`,
        [businessId, externalAccountId, direction, state],
      );
    const authorization = (
      decision: string,
      reason: string | null,
      state: string,
    ) =>
      pool().query(
        "INSERT INTO card_authorizations (business_id, card_id, provider_auth_token, amount, decision, decline_reason, state) VALUES ($1, $2, $3, 100, $4, $5, $6)",
        [businessId, cardId, `test_${randomUUID()}`, decision, reason, state],
      );
    const transferEvent = (from: string | null, to: string) =>
      pool().query(
        "INSERT INTO ach_transfer_events (transfer_id, from_state, to_state, inferred) VALUES ($1, $2, $3, false)",
        [transferId, from, to],
      );
    const bad: [string, () => Promise<unknown>, RegExp][] = [
      [
        "available before settled",
        () =>
          transfer(
            "funding_pull",
            "settled",
            "now()",
            "now() - interval '1 day'",
          ),
        /available_after_settled/,
      ],
      [
        "bogus transfer state",
        () => transfer("funding_pull", "bogus", "null", "null"),
        /ach_transfers_state_check/,
      ],
      [
        "bad transfer direction",
        () => transfer("sideways", "created", "null", "null"),
        /ach_transfers_direction_check/,
      ],
      [
        "bogus authorisation state",
        () => authorization("approved", null, "bogus"),
        /card_authorizations_state_check/,
      ],
      [
        "declined without reason",
        () => authorization("declined", null, "declined"),
        /decline_reason/,
      ],
      [
        "approved with reason",
        () => authorization("approved", "x", "approved"),
        /decline_reason/,
      ],
      [
        "first event not created",
        () => transferEvent(null, "submitted"),
        /creation/,
      ],
      [
        "bogus event state",
        () => transferEvent("created", "bogus"),
        /to_check/,
      ],
    ];
    for (const [, run, pattern] of bad) {
      await expect(run()).rejects.toThrow(pattern);
    }
    await transferEvent(null, "created");
    await transfer(
      "funding_pull",
      "settled",
      "now()",
      "now() + interval '1 day'",
    );
    await authorization("declined", "insufficient_funds", "declined");
    await authorization("approved", null, "approved");
  });

  it("indexes the lookup columns", async () => {
    const { rows } = await pool().query(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1)",
      [
        [
          "holds_business",
          "entry_links_from",
          "ach_transfers_business_state",
          "cards_business",
        ],
      ],
    );
    expect(rows.map((row) => row.indexname).sort()).toEqual([
      "ach_transfers_business_state",
      "cards_business",
      "entry_links_from",
      "holds_business",
    ]);
  });

  it("does not leak the connection string in connection errors", async () => {
    const bad = new Pool({
      connectionString: "postgres://user:hunter2secret@127.0.0.1:1/db",
      connectionTimeoutMillis: 2000,
    });
    try {
      const error = await bad.query("SELECT 1").then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(error).not.toBeNull();
      const shown = errorSummary(error);
      expect(shown.includes("hunter2secret")).toBe(false);
      expect(shown.includes("postgres://")).toBe(false);
    } finally {
      await bad.end();
    }
  });

  it("rejects links across businesses and does not cap corrections", async () => {
    const { entryId } = await postedEntry(1000);
    const { entryId: foreignId } = await postedEntry(1000);
    await expect(
      pool().query(
        "INSERT INTO entry_links (from_entry_id, to_entry_id, kind, amount, linked_by) VALUES ($1, $2, 'returns', 1, 'auto')",
        [foreignId, entryId],
      ),
    ).rejects.toThrow(/crosses businesses/);
    const businessId = await scalar(
      "SELECT business_id FROM journal_entries WHERE id = $1",
      [entryId],
    );
    const { entryId: fromId } = await postedEntry(1000, businessId);
    await pool().query(
      "INSERT INTO entry_links (from_entry_id, to_entry_id, kind, amount, linked_by) VALUES ($1, $2, 'corrects', 5000, 'ops')",
      [fromId, entryId],
    );
  });

  it("covers every append-only table with enabled BEFORE UPDATE, DELETE and TRUNCATE triggers", async () => {
    const { rows } = await pool().query(
      "SELECT c.relname AS table_name, t.tgtype, t.tgenabled, t.tgfoid::regproc::text AS fn FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.relname = ANY($1)",
      [APPEND_ONLY_TABLES],
    );
    const before = 2;
    const bits = { DELETE: 8, UPDATE: 16, TRUNCATE: 32 };
    for (const table of APPEND_ONLY_TABLES) {
      for (const [operation, bit] of Object.entries(bits)) {
        const covering = rows.filter(
          (row) =>
            row.table_name === table &&
            (Number(row.tgtype) & bit) !== 0 &&
            (Number(row.tgtype) & before) !== 0 &&
            row.tgenabled === "O",
        );
        expect(covering.length, `${table} ${operation}`).toBeGreaterThan(0);
        const expected =
          table === "provider_events" && operation !== "TRUNCATE"
            ? "guard_provider_events"
            : "reject_mutation";
        expect(
          covering.map((row) => row.fn),
          `${table} ${operation}`,
        ).toContain(expected);
      }
    }
  });
});
