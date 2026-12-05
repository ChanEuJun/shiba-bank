import { randomInt, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";
import { pool, sanitizeDatabaseError, tx } from "@/db/client";
import {
  linkEntries,
  lockBusiness,
  placeHold,
  recordHoldEvent,
  writeEntry,
} from "@/db/ledger";

const NOW = new Date("2026-12-04T12:00:00.000Z");
const MISSING_ID = "9000000000000000000";

async function rows(sql: string, params: unknown[] = []) {
  const result = await pool().query(sql, params);
  return result.rows;
}

async function newBusiness(): Promise<string> {
  const [row] = await rows(
    "INSERT INTO businesses (name, is_test) VALUES ($1, true) RETURNING id::text AS id",
    [`test_${randomUUID()}`],
  );
  return row.id;
}

async function newProviderEvent(): Promise<string> {
  const [row] = await rows(
    `INSERT INTO provider_events (provider, event_id, event_type, payload, payload_sha256)
     VALUES ('test', 'test_' || gen_random_uuid()::text, 't', '{}'::jsonb, 'x') RETURNING id::text AS id`,
  );
  return row.id;
}

async function newHold(businessId: string, amount: bigint): Promise<string> {
  const result = await tx((c) =>
    placeHold(c, {
      businessId,
      source: "card_auth",
      sourceRef: `test_${randomUUID()}`,
      amount,
      placedAt: NOW,
    }),
  );
  if (!result.ok) throw new Error("hold setup failed");
  return result.holdId;
}

async function newEntry(
  businessId: string,
  providerEventId: string,
  amount: bigint,
): Promise<string> {
  const result = await tx(async (c) => {
    await lockBusiness(c, businessId);
    return writeEntry(c, {
      businessId,
      kind: "ach_credit_in",
      amount,
      effectiveAt: NOW,
      origin: { providerEventId },
    });
  });
  if (!result.ok) throw new Error("entry setup failed");
  return result.entryId;
}

async function newProviderEventIn(c: PoolClient): Promise<string> {
  const result = await c.query(
    `INSERT INTO provider_events (provider, event_id, event_type, payload, payload_sha256)
     VALUES ('test', 'test_' || gen_random_uuid()::text, 't', '{}'::jsonb, 'x') RETURNING id::text AS id`,
  );
  return result.rows[0].id;
}

async function failureOf<T>(work: Promise<T>): Promise<Error> {
  try {
    await work;
  } catch (error) {
    if (error instanceof Error) return error;
  }
  throw new Error("expected a failure");
}

describe("ledger writes", { timeout: 120000 }, () => {
  afterAll(() => pool().end());

  describe("lockBusiness", () => {
    it("locks an existing business and reports a missing one", async () => {
      const businessId = await newBusiness();
      const results = await tx(async (c) => [
        await lockBusiness(c, businessId),
        await lockBusiness(c, MISSING_ID),
      ]);
      expect(results).toEqual([
        { ok: true },
        { ok: false, reason: "not_found" },
      ]);
    });

    it("excludes a second lock but not foreign-key inserts that reference the business", async () => {
      const businessId = await newBusiness();
      const holder = await pool().connect();
      const waiter = await pool().connect();
      try {
        await holder.query("BEGIN");
        await lockBusiness(holder, businessId);
        await waiter.query("BEGIN");
        await waiter.query("SET LOCAL lock_timeout = '300ms'");
        const blocked = await failureOf(lockBusiness(waiter, businessId));
        expect(blocked).toMatchObject({ code: "55P03" });
        await waiter.query("ROLLBACK");
        await waiter.query("BEGIN");
        await waiter.query("SET LOCAL lock_timeout = '300ms'");
        await waiter.query(
          "INSERT INTO ledger_accounts (kind, business_id) VALUES ('customer_deposits', $1)",
          [businessId],
        );
        await waiter.query("COMMIT");
      } finally {
        await holder.query("ROLLBACK");
        holder.release();
        waiter.release();
      }
    });
  });

  describe("writeEntry", () => {
    it("writes the entry and its two lines from the core line builder", async () => {
      const businessId = await newBusiness();
      const eventId = await newProviderEvent();
      const result = await tx(async (c) => {
        await lockBusiness(c, businessId);
        return writeEntry(c, {
          businessId,
          kind: "ach_credit_in",
          amount: 500n,
          effectiveAt: NOW,
          origin: { providerEventId: eventId },
        });
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const [entry] = await rows(
        `SELECT business_id::text AS business_id, kind, source_event_id::text AS source_event_id,
                correction_id, simulation_label, effective_at
         FROM journal_entries WHERE id = $1`,
        [result.entryId],
      );
      expect(entry).toEqual({
        business_id: businessId,
        kind: "ach_credit_in",
        source_event_id: eventId,
        correction_id: null,
        simulation_label: null,
        effective_at: NOW,
      });
      const lines = await rows(
        `SELECT a.kind AS account, a.business_id::text AS account_business, l.direction,
                l.amount::text AS amount, l.currency
         FROM journal_lines l JOIN ledger_accounts a ON a.id = l.account_id
         WHERE l.entry_id = $1 ORDER BY l.direction`,
        [result.entryId],
      );
      expect(lines).toEqual([
        {
          account: "customer_deposits",
          account_business: businessId,
          direction: "credit",
          amount: "500",
          currency: "USD",
        },
        {
          account: "ach_clearing",
          account_business: null,
          direction: "debit",
          amount: "500",
          currency: "USD",
        },
      ]);
    });

    it("maps a card settlement to the opposite direction and creates each account once", async () => {
      const businessId = await newBusiness();
      const [first, second] = [
        await newProviderEvent(),
        await newProviderEvent(),
      ];
      const results = await tx(async (c) => {
        await lockBusiness(c, businessId);
        const settlement = await writeEntry(c, {
          businessId,
          kind: "card_settlement",
          amount: 65n,
          effectiveAt: NOW,
          origin: { providerEventId: first },
        });
        const credit = await writeEntry(c, {
          businessId,
          kind: "ach_credit_in",
          amount: 10n,
          effectiveAt: NOW,
          origin: { providerEventId: second },
        });
        return [settlement, credit];
      });
      expect(results.every((result) => result.ok)).toBe(true);
      const lines = await rows(
        `SELECT a.kind AS account, l.direction, l.amount::text AS amount
         FROM journal_lines l
         JOIN ledger_accounts a ON a.id = l.account_id
         JOIN journal_entries e ON e.id = l.entry_id
         WHERE e.business_id = $1 AND e.kind = 'card_settlement' ORDER BY l.direction`,
        [businessId],
      );
      expect(lines).toEqual([
        {
          account: "card_settlement_clearing",
          direction: "credit",
          amount: "65",
        },
        { account: "customer_deposits", direction: "debit", amount: "65" },
      ]);
      const accounts = await rows(
        "SELECT count(*)::int AS n FROM ledger_accounts WHERE kind = 'customer_deposits' AND business_id = $1",
        [businessId],
      );
      expect(accounts[0].n).toBe(1);
      const globals = await rows(
        "SELECT count(*)::int AS n FROM ledger_accounts WHERE kind = 'ach_clearing' AND business_id IS NULL",
      );
      expect(globals[0].n).toBe(1);
    });

    it("writes a correction with its correction id and chosen effect", async () => {
      const businessId = await newBusiness();
      const correctionId = String(randomInt(1, 2 ** 40));
      const result = await tx(async (c) => {
        await lockBusiness(c, businessId);
        return writeEntry(c, {
          businessId,
          kind: "correction",
          correction: { effect: "debit_business" },
          amount: 7n,
          effectiveAt: NOW,
          origin: { correctionId },
        });
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const [entry] = await rows(
        "SELECT kind, correction_id::text AS correction_id, source_event_id FROM journal_entries WHERE id = $1",
        [result.entryId],
      );
      expect(entry).toEqual({
        kind: "correction",
        correction_id: correctionId,
        source_event_id: null,
      });
      const lines = await rows(
        `SELECT a.kind AS account, l.direction FROM journal_lines l
         JOIN ledger_accounts a ON a.id = l.account_id
         WHERE l.entry_id = $1 ORDER BY l.direction`,
        [result.entryId],
      );
      expect(lines).toEqual([
        { account: "ops_adjustments", direction: "credit" },
        { account: "customer_deposits", direction: "debit" },
      ]);
    });

    it("answers duplicate for the same provider event and keeps one entry", async () => {
      const businessId = await newBusiness();
      const eventId = await newProviderEvent();
      const input = {
        businessId,
        kind: "ach_credit_in",
        amount: 500n,
        effectiveAt: NOW,
        origin: { providerEventId: eventId },
      } as const;
      const first = await tx(async (c) => {
        await lockBusiness(c, businessId);
        return writeEntry(c, input);
      });
      const second = await tx(async (c) => {
        await lockBusiness(c, businessId);
        return writeEntry(c, input);
      });
      expect(first.ok).toBe(true);
      expect(second).toEqual({ ok: false, reason: "duplicate" });
      const [count] = await rows(
        "SELECT count(*)::int AS n FROM journal_entries WHERE source_event_id = $1",
        [eventId],
      );
      expect(count.n).toBe(1);
      const [lineCount] = await rows(
        `SELECT count(*)::int AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
         WHERE e.source_event_id = $1`,
        [eventId],
      );
      expect(lineCount.n).toBe(2);
    });

    it("answers duplicate inside one database transaction too", async () => {
      const businessId = await newBusiness();
      const eventId = await newProviderEvent();
      const input = {
        businessId,
        kind: "ach_credit_in",
        amount: 5n,
        effectiveAt: NOW,
        origin: { providerEventId: eventId },
      } as const;
      const results = await tx(async (c) => {
        await lockBusiness(c, businessId);
        return [await writeEntry(c, input), await writeEntry(c, input)];
      });
      expect(results.map((result) => result.ok)).toEqual([true, false]);
    });

    it("refuses a zero amount without writing anything", async () => {
      const businessId = await newBusiness();
      const eventId = await newProviderEvent();
      const result = await tx(async (c) => {
        await lockBusiness(c, businessId);
        return writeEntry(c, {
          businessId,
          kind: "ach_credit_in",
          amount: 0n,
          effectiveAt: NOW,
          origin: { providerEventId: eventId },
        });
      });
      expect(result).toEqual({ ok: false, reason: "not_positive" });
      const [count] = await rows(
        "SELECT count(*)::int AS n FROM journal_entries WHERE business_id = $1",
        [businessId],
      );
      expect(count.n).toBe(0);
    });

    it("answers not_found for a provider event that does not exist", async () => {
      const businessId = await newBusiness();
      const result = await tx(async (c) => {
        await lockBusiness(c, businessId);
        return writeEntry(c, {
          businessId,
          kind: "ach_credit_in",
          amount: 1n,
          effectiveAt: NOW,
          origin: { providerEventId: MISSING_ID },
        });
      });
      expect(result).toEqual({ ok: false, reason: "not_found" });
    });

    it("leaves no entry or lines behind when the surrounding transaction rolls back", async () => {
      const businessId = await newBusiness();
      const eventId = await newProviderEvent();
      await failureOf(
        tx(async (c) => {
          await lockBusiness(c, businessId);
          await writeEntry(c, {
            businessId,
            kind: "ach_credit_in",
            amount: 9n,
            effectiveAt: NOW,
            origin: { providerEventId: eventId },
          });
          throw new Error("abandon");
        }),
      );
      const [count] = await rows(
        "SELECT count(*)::int AS n FROM journal_entries WHERE source_event_id = $1",
        [eventId],
      );
      expect(count.n).toBe(0);
    });

    it("rethrows an unexpected database error without the client and without connection details", async () => {
      const businessId = await newBusiness();
      const failure = await failureOf(
        pool()
          .connect()
          .then(async (c) => {
            try {
              await c.query("BEGIN");
              await lockBusiness(c, businessId);
              await writeEntry(c, {
                businessId,
                kind: "ach_credit_in",
                amount: 1n,
                effectiveAt: new Date(Number.NaN),
                origin: { providerEventId: await newProviderEvent() },
              });
              await c.query("COMMIT");
            } finally {
              await c.query("ROLLBACK").catch(() => undefined);
              c.release();
            }
          }),
      );
      const databaseUrl = process.env.DATABASE_URL;
      if (!databaseUrl) throw new Error("DATABASE_URL is not set");
      const url = new URL(databaseUrl);
      const dump = JSON.stringify(failure, Object.getOwnPropertyNames(failure));
      expect(failure.constructor.name).toBe("DatabaseFailure");
      expect(Object.keys(failure).sort()).toEqual(["code"]);
      expect(dump.includes(url.password)).toBe(false);
      expect(dump.includes(url.hostname)).toBe(false);
      expect("client" in failure).toBe(false);
    });
  });

  describe("placeHold", () => {
    it("inserts the hold with exactly the given fields", async () => {
      const ref = `test_${randomUUID()}`;
      const businessId = await newBusiness();
      const result = await tx((c) =>
        placeHold(c, {
          businessId,
          source: "ach_out",
          sourceRef: ref,
          amount: 80n,
          placedAt: NOW,
        }),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const [hold] = await rows(
        `SELECT business_id::text AS business_id, source, source_ref, amount::text AS amount, placed_at
         FROM holds WHERE id = $1`,
        [result.holdId],
      );
      expect(hold).toEqual({
        business_id: businessId,
        source: "ach_out",
        source_ref: ref,
        amount: "80",
        placed_at: NOW,
      });
    });

    it("answers duplicate for the same source and reference and keeps the transaction usable", async () => {
      const businessId = await newBusiness();
      const input = {
        businessId,
        source: "card_auth",
        sourceRef: `test_${randomUUID()}`,
        amount: 80n,
        placedAt: NOW,
      } as const;
      const results = await tx(async (c) => {
        const first = await placeHold(c, input);
        const second = await placeHold(c, input);
        const third = await placeHold(c, {
          ...input,
          sourceRef: `${input.sourceRef}-b`,
        });
        return [first, second, third];
      });
      expect(results.map((result) => result.ok)).toEqual([true, false, true]);
      expect(results[1]).toEqual({ ok: false, reason: "duplicate" });
      const [count] = await rows(
        "SELECT count(*)::int AS n FROM holds WHERE business_id = $1",
        [businessId],
      );
      expect(count.n).toBe(2);
    });

    it("refuses a non-positive amount and an unknown business", async () => {
      const businessId = await newBusiness();
      const zero = await tx((c) =>
        placeHold(c, {
          businessId,
          source: "card_auth",
          sourceRef: `test_${randomUUID()}`,
          amount: 0n,
          placedAt: NOW,
        }),
      );
      const unknown = await tx((c) =>
        placeHold(c, {
          businessId: MISSING_ID,
          source: "card_auth",
          sourceRef: `test_${randomUUID()}`,
          amount: 5n,
          placedAt: NOW,
        }),
      );
      expect(zero).toEqual({ ok: false, reason: "not_positive" });
      expect(unknown).toEqual({ ok: false, reason: "not_found" });
    });
  });

  describe("recordHoldEvent", () => {
    it("stores captured, released and expired events with the right amounts", async () => {
      const businessId = await newBusiness();
      const eventId = await newProviderEvent();
      const captureHold = await newHold(businessId, 100n);
      const expiryHold = await newHold(businessId, 100n);
      const later = new Date("2026-12-05T00:00:00.000Z");
      const results = await tx(async (c) => {
        await lockBusiness(c, businessId);
        return [
          await recordHoldEvent(c, {
            holdId: captureHold,
            event: { type: "captured", amount: 65n, effectiveAt: NOW },
            sourceEventId: eventId,
          }),
          await recordHoldEvent(c, {
            holdId: captureHold,
            event: { type: "released", amount: 35n, effectiveAt: later },
          }),
          await recordHoldEvent(c, {
            holdId: expiryHold,
            event: { type: "expired", effectiveAt: later },
          }),
        ];
      });
      expect(results.every((result) => result.ok)).toBe(true);
      const events = await rows(
        `SELECT hold_id::text AS hold_id, type, amount::text AS amount, effective_at,
                source_event_id::text AS source_event_id
         FROM hold_events WHERE hold_id = ANY($1) ORDER BY id`,
        [[captureHold, expiryHold]],
      );
      expect(events).toEqual([
        {
          hold_id: captureHold,
          type: "captured",
          amount: "65",
          effective_at: NOW,
          source_event_id: eventId,
        },
        {
          hold_id: captureHold,
          type: "released",
          amount: "35",
          effective_at: later,
          source_event_id: null,
        },
        {
          hold_id: expiryHold,
          type: "expired",
          amount: null,
          effective_at: later,
          source_event_id: null,
        },
      ]);
    });

    it("answers over_allocated when captured plus released would exceed the hold, and allows the exact remainder", async () => {
      const businessId = await newBusiness();
      const holdId = await newHold(businessId, 100n);
      const capture = (amount: bigint) =>
        tx(async (c) => {
          await lockBusiness(c, businessId);
          return recordHoldEvent(c, {
            holdId,
            event: { type: "captured", amount, effectiveAt: NOW },
          });
        });
      const first = await capture(60n);
      const tooMuch = await capture(41n);
      const exact = await capture(40n);
      const none = await capture(1n);
      expect(first.ok).toBe(true);
      expect(tooMuch).toEqual({ ok: false, reason: "over_allocated" });
      expect(exact.ok).toBe(true);
      expect(none).toEqual({ ok: false, reason: "over_allocated" });
    });

    it("answers hold_expired for an event after expiry", async () => {
      const businessId = await newBusiness();
      const holdId = await newHold(businessId, 100n);
      await tx((c) =>
        recordHoldEvent(c, {
          holdId,
          event: { type: "expired", effectiveAt: NOW },
        }),
      );
      const result = await tx((c) =>
        recordHoldEvent(c, {
          holdId,
          event: { type: "released", amount: 1n, effectiveAt: NOW },
        }),
      );
      expect(result).toEqual({ ok: false, reason: "hold_expired" });
    });

    it("answers not_positive and not_found", async () => {
      const businessId = await newBusiness();
      const holdId = await newHold(businessId, 100n);
      const zero = await tx((c) =>
        recordHoldEvent(c, {
          holdId,
          event: { type: "captured", amount: 0n, effectiveAt: NOW },
        }),
      );
      const missing = await tx((c) =>
        recordHoldEvent(c, {
          holdId: MISSING_ID,
          event: { type: "captured", amount: 1n, effectiveAt: NOW },
        }),
      );
      expect(zero).toEqual({ ok: false, reason: "not_positive" });
      expect(missing).toEqual({ ok: false, reason: "not_found" });
    });

    it("lets exactly three of five concurrent captures of 30 succeed against a hold of 100", async () => {
      const businessId = await newBusiness();
      const holdId = await newHold(businessId, 100n);
      const results = await Promise.all(
        [1, 2, 3, 4, 5].map(() =>
          tx(async (c) => {
            await lockBusiness(c, businessId);
            return recordHoldEvent(c, {
              holdId,
              event: { type: "captured", amount: 30n, effectiveAt: NOW },
            });
          }),
        ),
      );
      expect(results.filter((result) => result.ok)).toHaveLength(3);
      expect(
        results.filter(
          (result) => !result.ok && result.reason === "over_allocated",
        ),
      ).toHaveLength(2);
      const [total] = await rows(
        "SELECT sum(amount)::text AS captured FROM hold_events WHERE hold_id = $1 AND type = 'captured'",
        [holdId],
      );
      expect(total.captured).toBe("90");
    });
  });

  describe("idempotency without the business lock", () => {
    it("lets exactly one of two concurrent writers of the same provider event win", async () => {
      const businessId = await newBusiness();
      const eventId = await newProviderEvent();
      const results = await Promise.all(
        [1, 2].map(() =>
          tx((c) =>
            writeEntry(c, {
              businessId,
              kind: "ach_credit_in",
              amount: 5n,
              effectiveAt: NOW,
              origin: { providerEventId: eventId },
            }),
          ),
        ),
      );
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results).toContainEqual({ ok: false, reason: "duplicate" });
      const [count] = await rows(
        "SELECT count(*)::int AS n FROM journal_entries WHERE source_event_id = $1",
        [eventId],
      );
      expect(count.n).toBe(1);
    });

    it("answers duplicate for the same correction id and for a repeated hold event", async () => {
      const businessId = await newBusiness();
      const correctionId = String(randomInt(1, 2 ** 40));
      const correction = {
        businessId,
        kind: "correction",
        correction: { effect: "credit_business" },
        amount: 3n,
        effectiveAt: NOW,
        origin: { correctionId },
      } as const;
      const entries = await tx(async (c) => [
        await writeEntry(c, correction),
        await writeEntry(c, correction),
      ]);
      expect(entries.map((result) => result.ok)).toEqual([true, false]);
      const eventId = await newProviderEvent();
      const holdId = await newHold(businessId, 100n);
      const capture = {
        holdId,
        event: { type: "captured", amount: 10n, effectiveAt: NOW },
        sourceEventId: eventId,
      } as const;
      const events = await tx(async (c) => [
        await recordHoldEvent(c, capture),
        await recordHoldEvent(c, capture),
        await recordHoldEvent(c, { ...capture, sourceEventId: undefined }),
      ]);
      expect(events.map((result) => result.ok)).toEqual([true, false, true]);
      expect(events[1]).toEqual({ ok: false, reason: "duplicate" });
      const [count] = await rows(
        "SELECT count(*)::int AS n FROM hold_events WHERE hold_id = $1",
        [holdId],
      );
      expect(count.n).toBe(2);
    });
  });

  describe("linkEntries", () => {
    it("links two entries of one business with the given fields", async () => {
      const businessId = await newBusiness();
      const [a, b] = [await newProviderEvent(), await newProviderEvent()];
      const original = await newEntry(businessId, a, 100n);
      const reversal = await newEntry(businessId, b, 40n);
      const result = await tx((c) =>
        linkEntries(c, {
          fromEntryId: reversal,
          toEntryId: original,
          kind: "reverses",
          amount: 40n,
          linkedBy: "auto",
        }),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const [link] = await rows(
        `SELECT from_entry_id::text AS from_entry_id, to_entry_id::text AS to_entry_id, kind,
                amount::text AS amount, linked_by, match_rule
         FROM entry_links WHERE id = $1`,
        [result.linkId],
      );
      expect(link).toEqual({
        from_entry_id: reversal,
        to_entry_id: original,
        kind: "reverses",
        amount: "40",
        linked_by: "auto",
        match_rule: null,
      });
    });

    it("answers over_linked past the original amount and allows the exact remainder", async () => {
      const businessId = await newBusiness();
      const [a, b] = [await newProviderEvent(), await newProviderEvent()];
      const original = await newEntry(businessId, a, 100n);
      const other = await newEntry(businessId, b, 100n);
      const link = (amount: bigint) =>
        tx((c) =>
          linkEntries(c, {
            fromEntryId: other,
            toEntryId: original,
            kind: "returns",
            amount,
            linkedBy: "ops",
          }),
        );
      const first = await link(60n);
      const tooMuch = await link(41n);
      const exact = await link(40n);
      expect(first.ok).toBe(true);
      expect(tooMuch).toEqual({ ok: false, reason: "over_linked" });
      expect(exact.ok).toBe(true);
    });

    it("answers crosses_businesses for entries of different businesses", async () => {
      const [one, two] = [await newBusiness(), await newBusiness()];
      const [a, b] = [await newProviderEvent(), await newProviderEvent()];
      const entryOne = await newEntry(one, a, 10n);
      const entryTwo = await newEntry(two, b, 10n);
      const result = await tx((c) =>
        linkEntries(c, {
          fromEntryId: entryOne,
          toEntryId: entryTwo,
          kind: "corrects",
          amount: 10n,
          linkedBy: "ops",
        }),
      );
      expect(result).toEqual({ ok: false, reason: "crosses_businesses" });
    });

    it("answers not_found for a missing target or source entry, never crosses_businesses", async () => {
      const businessId = await newBusiness();
      const entry = await newEntry(businessId, await newProviderEvent(), 10n);
      const link = (fromEntryId: string, toEntryId: string) =>
        tx((c) =>
          linkEntries(c, {
            fromEntryId,
            toEntryId,
            kind: "corrects",
            amount: 1n,
            linkedBy: "ops",
          }),
        );
      expect(await link(entry, MISSING_ID)).toEqual({
        ok: false,
        reason: "not_found",
      });
      expect(await link(MISSING_ID, entry)).toEqual({
        ok: false,
        reason: "not_found",
      });
    });

    it("answers not_positive, same_entry and not_found", async () => {
      const businessId = await newBusiness();
      const a = await newProviderEvent();
      const entry = await newEntry(businessId, a, 10n);
      const base = {
        fromEntryId: entry,
        toEntryId: MISSING_ID,
        kind: "corrects",
        amount: 1n,
        linkedBy: "ops",
      } as const;
      const zero = await tx((c) => linkEntries(c, { ...base, amount: 0n }));
      const same = await tx((c) =>
        linkEntries(c, { ...base, toEntryId: entry }),
      );
      const missing = await tx((c) =>
        linkEntries(c, { ...base, fromEntryId: "9000000000000001" }),
      );
      expect(zero).toEqual({ ok: false, reason: "not_positive" });
      expect(same).toEqual({ ok: false, reason: "same_entry" });
      expect(missing).toEqual({ ok: false, reason: "not_found" });
    });
  });

  describe("hardening", () => {
    it("caps reverses links, caps reverses and returns together, and does not cap corrects", async () => {
      const businessId = await newBusiness();
      const original = await newEntry(
        businessId,
        await newProviderEvent(),
        100n,
      );
      const source = await newEntry(businessId, await newProviderEvent(), 100n);
      const link = (
        kind: "reverses" | "returns" | "corrects",
        amount: bigint,
      ) =>
        tx((c) =>
          linkEntries(c, {
            fromEntryId: source,
            toEntryId: original,
            kind,
            amount,
            linkedBy: "ops",
          }),
        );
      const reversesTooMuch = await link("reverses", 101n);
      const reverses = await link("reverses", 70n);
      const mixedTooMuch = await link("returns", 31n);
      const mixedExact = await link("returns", 30n);
      const corrects = await link("corrects", 500n);
      const correctsAgain = await link("corrects", 500n);
      expect(reversesTooMuch).toEqual({ ok: false, reason: "over_linked" });
      expect(reverses.ok).toBe(true);
      expect(mixedTooMuch).toEqual({ ok: false, reason: "over_linked" });
      expect(mixedExact.ok).toBe(true);
      expect(corrects.ok).toBe(true);
      expect(correctsAgain.ok).toBe(true);
    });

    it("allows one provider event to produce entries of two different kinds", async () => {
      const businessId = await newBusiness();
      const eventId = await newProviderEvent();
      const results = await tx(async (c) => [
        await writeEntry(c, {
          businessId,
          kind: "ach_credit_in",
          amount: 5n,
          effectiveAt: NOW,
          origin: { providerEventId: eventId },
        }),
        await writeEntry(c, {
          businessId,
          kind: "card_settlement",
          amount: 5n,
          effectiveAt: NOW,
          origin: { providerEventId: eventId },
        }),
      ]);
      expect(results.map((result) => result.ok)).toEqual([true, true]);
    });

    it("allows one provider event on the events of two different holds", async () => {
      const businessId = await newBusiness();
      const eventId = await newProviderEvent();
      const holds = [
        await newHold(businessId, 50n),
        await newHold(businessId, 50n),
      ];
      const results = await tx(async (c) => {
        const written = [];
        for (const holdId of holds) {
          written.push(
            await recordHoldEvent(c, {
              holdId,
              event: { type: "captured", amount: 5n, effectiveAt: NOW },
              sourceEventId: eventId,
            }),
          );
        }
        return written;
      });
      expect(results.map((result) => result.ok)).toEqual([true, true]);
    });

    it("leaves the database transaction aborted after each trigger or foreign key failure", async () => {
      const businessId = await newBusiness();
      const other = await newBusiness();
      const holdId = await newHold(businessId, 100n);
      const expiredHold = await newHold(businessId, 100n);
      await tx((c) =>
        recordHoldEvent(c, {
          holdId: expiredHold,
          event: { type: "expired", effectiveAt: NOW },
        }),
      );
      const entry = await newEntry(businessId, await newProviderEvent(), 100n);
      const sibling = await newEntry(businessId, await newProviderEvent(), 10n);
      const foreign = await newEntry(other, await newProviderEvent(), 10n);
      const link = (
        c: PoolClient,
        fromEntryId: string,
        toEntryId: string,
        amount: bigint,
      ) =>
        linkEntries(c, {
          fromEntryId,
          toEntryId,
          kind: "returns",
          amount,
          linkedBy: "ops",
        });
      const cases: [
        string,
        (c: PoolClient) => Promise<{ ok: boolean; reason?: string }>,
      ][] = [
        [
          "over_allocated",
          (c) =>
            recordHoldEvent(c, {
              holdId,
              event: { type: "captured", amount: 101n, effectiveAt: NOW },
            }),
        ],
        [
          "hold_expired",
          (c) =>
            recordHoldEvent(c, {
              holdId: expiredHold,
              event: { type: "released", amount: 1n, effectiveAt: NOW },
            }),
        ],
        ["over_linked", (c) => link(c, sibling, entry, 101n)],
        ["crosses_businesses", (c) => link(c, foreign, entry, 1n)],
        ["not_found", (c) => link(c, sibling, MISSING_ID, 1n)],
      ];
      for (const [reason, run] of cases) {
        const c = await pool().connect();
        try {
          await c.query("BEGIN");
          const result = await run(c);
          expect(result).toEqual({ ok: false, reason });
          const followUp = await failureOf(c.query("SELECT 1"));
          expect(followUp).toMatchObject({ code: "25P02" });
        } finally {
          await c.query("ROLLBACK");
          c.release();
        }
      }
    });

    it("keeps the transaction usable after a duplicate hold event", async () => {
      const businessId = await newBusiness();
      const eventId = await newProviderEvent();
      const holdId = await newHold(businessId, 100n);
      const capture = {
        holdId,
        event: { type: "captured", amount: 10n, effectiveAt: NOW },
        sourceEventId: eventId,
      } as const;
      const results = await tx(async (c) => {
        await recordHoldEvent(c, capture);
        const duplicate = await recordHoldEvent(c, capture);
        const entry = await writeEntry(c, {
          businessId,
          kind: "ach_credit_in",
          amount: 1n,
          effectiveAt: NOW,
          origin: { providerEventId: await newProviderEventIn(c) },
        });
        return [duplicate, entry];
      });
      expect(results[0]).toEqual({ ok: false, reason: "duplicate" });
      expect(results[1]?.ok).toBe(true);
    });

    it("lets exactly one of two parallel links of 60 against an entry of 100 succeed", async () => {
      const businessId = await newBusiness();
      const original = await newEntry(
        businessId,
        await newProviderEvent(),
        100n,
      );
      const source = await newEntry(businessId, await newProviderEvent(), 100n);
      const results = await Promise.all(
        [1, 2].map(() =>
          tx((c) =>
            linkEntries(c, {
              fromEntryId: source,
              toEntryId: original,
              kind: "reverses",
              amount: 60n,
              linkedBy: "ops",
            }),
          ),
        ),
      );
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results).toContainEqual({ ok: false, reason: "over_linked" });
    });
  });

  describe("tx", () => {
    it("destroys the connection when ROLLBACK fails and rethrows the original failure", async () => {
      const release = vi.fn();
      const fake = {
        query: vi.fn(async (sql: string) => {
          if (sql === "ROLLBACK") throw new Error("rollback failed");
          return { rows: [], rowCount: 0 };
        }),
        release,
      };
      const spy = vi
        .spyOn(pool(), "connect")
        .mockResolvedValueOnce(fake as unknown as never);
      const failure = await failureOf(
        tx(async () => {
          throw new Error("work failed");
        }),
      );
      spy.mockRestore();
      expect(failure.message).toBe("work failed");
      expect(release).toHaveBeenCalledExactlyOnceWith(true);
    });

    it("returns a healthy connection to the pool after a clean rollback", async () => {
      const release = vi.fn();
      const fake = {
        query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
        release,
      };
      const spy = vi
        .spyOn(pool(), "connect")
        .mockResolvedValueOnce(fake as unknown as never);
      await failureOf(
        tx(async () => {
          throw new Error("work failed");
        }),
      );
      spy.mockRestore();
      expect(release).toHaveBeenCalledExactlyOnceWith(false);
    });

    it("strips connection parameters and the client from every rethrown error", async () => {
      const leaky = Object.assign(new Error("connect failed"), {
        code: "ECONNREFUSED",
        address: "10.1.2.3",
        port: 5432,
        host: "db.internal",
        client: { connectionParameters: { password: "hunter2" } },
      });
      const failure = await failureOf(
        tx(async () => {
          throw leaky;
        }),
      );
      expect(Object.keys(failure).sort()).toEqual(["code"]);
      expect(JSON.stringify(failure)).not.toMatch(
        /hunter2|10\.1\.2\.3|db\.internal/,
      );
      expect(sanitizeDatabaseError("text").message).toBe(
        "unknown database error",
      );
    });

    it("sanitises a failure to connect", async () => {
      const spy = vi
        .spyOn(pool(), "connect")
        .mockRejectedValueOnce(
          Object.assign(new Error("refused"), { host: "db.internal" }),
        );
      const failure = await failureOf(tx(async () => 1));
      spy.mockRestore();
      expect(Object.keys(failure)).toEqual(["code"]);
    });
  });
});

export type { PoolClient };
