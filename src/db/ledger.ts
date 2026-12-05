import type { PoolClient } from "pg";
import type { HoldEvent, HoldSource } from "@/core/holds";
import {
  type CorrectionEffect,
  type EntryKind,
  type LedgerAccountKind,
  linesFor,
} from "@/core/journal";
import type { Cents } from "@/core/money";
import { sanitizeDatabaseError } from "./client";

type Queryable = Pick<PoolClient, "query">;

export type DatabaseReason =
  | "over_allocated"
  | "hold_expired"
  | "over_linked"
  | "crosses_businesses"
  | "duplicate"
  | "not_found";

type Failure<R extends string> = { ok: false; reason: R };

export type EntryOrigin =
  | { providerEventId: string }
  | { correctionId: string };

type EntryBase = {
  businessId: string;
  amount: Cents;
  effectiveAt: Date;
  origin: EntryOrigin;
};

export type WriteEntryInput = EntryBase &
  (
    | { kind: Exclude<EntryKind, "correction"> }
    | { kind: "correction"; correction: { effect: CorrectionEffect } }
  );

export type WriteEntryResult =
  | { ok: true; entryId: string }
  | Failure<"not_positive" | "duplicate" | "not_found">;

export type LockBusinessResult = { ok: true } | Failure<"not_found">;

export type PlaceHoldInput = {
  businessId: string;
  source: HoldSource;
  sourceRef: string;
  amount: Cents;
  placedAt: Date;
};

export type PlaceHoldResult =
  | { ok: true; holdId: string }
  | Failure<"not_positive" | "duplicate" | "not_found">;

export type RecordHoldEventInput = {
  holdId: string;
  event: HoldEvent;
  sourceEventId?: string;
};

export type RecordHoldEventResult =
  | { ok: true; holdEventId: string }
  | Failure<
      | "not_positive"
      | "duplicate"
      | "over_allocated"
      | "hold_expired"
      | "not_found"
    >;

export type LinkKind = "reverses" | "returns" | "corrects";

export type LinkEntriesInput = {
  fromEntryId: string;
  toEntryId: string;
  kind: LinkKind;
  amount: Cents;
  linkedBy: string;
  matchRule?: string;
};

export type LinkEntriesResult =
  | { ok: true; linkId: string }
  | Failure<
      | "not_positive"
      | "same_entry"
      | "over_linked"
      | "crosses_businesses"
      | "not_found"
    >;

const TRIGGER_MESSAGES = [
  ["over-allocated", "over_allocated"],
  ["already expired", "hold_expired"],
  ["over-linked", "over_linked"],
  ["crosses businesses", "crosses_businesses"],
] as const satisfies readonly (readonly [string, DatabaseReason])[];

function classify(error: unknown): DatabaseReason | null {
  if (!(error instanceof Error) || !("code" in error)) {
    return null;
  }
  if (error.code === "23505") {
    return "duplicate";
  }
  if (error.code === "23503") {
    return "not_found";
  }
  if (error.code === "P0001") {
    for (const [fragment, reason] of TRIGGER_MESSAGES) {
      if (error.message.includes(fragment)) {
        return reason;
      }
    }
  }
  return null;
}

function failureFor<R extends DatabaseReason>(
  error: unknown,
  allowed: readonly R[],
): Failure<R> {
  const reason = classify(error);
  const match = allowed.find((candidate) => candidate === reason);
  if (match === undefined) {
    throw sanitizeDatabaseError(error);
  }
  return { ok: false, reason: match };
}

export async function lockBusiness(
  c: Queryable,
  businessId: string,
): Promise<LockBusinessResult> {
  try {
    const { rowCount } = await c.query(
      "SELECT 1 FROM businesses WHERE id = $1 FOR NO KEY UPDATE",
      [businessId],
    );
    return rowCount === 0 ? { ok: false, reason: "not_found" } : { ok: true };
  } catch (error) {
    throw sanitizeDatabaseError(error);
  }
}

const ENSURE_ACCOUNTS_SQL = `
WITH wanted(kind, business_id) AS (SELECT * FROM unnest($1::text[], $2::bigint[])),
created AS (
  INSERT INTO ledger_accounts (kind, business_id)
  SELECT w.kind, w.business_id FROM wanted w
  WHERE NOT EXISTS (
    SELECT 1 FROM ledger_accounts a
    WHERE a.kind = w.kind AND a.business_id IS NOT DISTINCT FROM w.business_id
  )
  ON CONFLICT ON CONSTRAINT ledger_accounts_kind_business DO NOTHING
  RETURNING id, kind
)
SELECT id::text AS id, kind FROM created
UNION ALL
SELECT a.id::text, a.kind FROM ledger_accounts a
JOIN wanted w ON a.kind = w.kind AND a.business_id IS NOT DISTINCT FROM w.business_id
`;

async function ensureAccounts(
  c: Queryable,
  businessId: string,
  kinds: readonly LedgerAccountKind[],
): Promise<Map<LedgerAccountKind, string>> {
  const distinct = [...new Set(kinds)];
  const businesses = distinct.map((kind) =>
    kind === "customer_deposits" ? businessId : null,
  );
  for (let attempt = 0; attempt < 3; attempt++) {
    const { rows } = await c.query(ENSURE_ACCOUNTS_SQL, [distinct, businesses]);
    const found = new Map<LedgerAccountKind, string>();
    for (const row of rows) {
      found.set(row.kind, String(row.id));
    }
    if (distinct.every((kind) => found.has(kind))) {
      return found;
    }
  }
  throw new Error("ledger accounts could not be ensured");
}

const INSERT_ENTRY_SQL = `
INSERT INTO journal_entries (business_id, kind, source_event_id, correction_id, effective_at)
VALUES ($1, $2, $3, $4, $5)
ON CONFLICT DO NOTHING
RETURNING id::text AS id
`;

const INSERT_LINES_SQL = `
INSERT INTO journal_lines (entry_id, account_id, direction, amount)
SELECT $1::bigint, t.account_id, t.direction, t.amount
FROM unnest($2::bigint[], $3::text[], $4::bigint[]) AS t(account_id, direction, amount)
`;

function linesInputFor(input: WriteEntryInput) {
  return input.kind === "correction"
    ? {
        kind: input.kind,
        amount: input.amount,
        effect: input.correction.effect,
      }
    : { kind: input.kind, amount: input.amount };
}

export async function writeEntry(
  c: Queryable,
  input: WriteEntryInput,
): Promise<WriteEntryResult> {
  const built = linesFor(linesInputFor(input));
  if (!built.ok) {
    return { ok: false, reason: "not_positive" };
  }
  try {
    const accounts = await ensureAccounts(
      c,
      input.businessId,
      built.lines.map((line) => line.account),
    );
    const sourceEventId =
      "providerEventId" in input.origin ? input.origin.providerEventId : null;
    const correctionId =
      "correctionId" in input.origin ? input.origin.correctionId : null;
    const inserted = await c.query(INSERT_ENTRY_SQL, [
      input.businessId,
      input.kind,
      sourceEventId,
      correctionId,
      input.effectiveAt,
    ]);
    if (inserted.rowCount === 0) {
      return { ok: false, reason: "duplicate" };
    }
    const entryId = String(inserted.rows[0].id);
    await c.query(INSERT_LINES_SQL, [
      entryId,
      built.lines.map((line) => accounts.get(line.account)),
      built.lines.map((line) => line.direction),
      built.lines.map((line) => line.amount.toString()),
    ]);
    return { ok: true, entryId };
  } catch (error) {
    return failureFor(error, ["not_found"]);
  }
}

export async function placeHold(
  c: Queryable,
  input: PlaceHoldInput,
): Promise<PlaceHoldResult> {
  if (input.amount <= 0n) {
    return { ok: false, reason: "not_positive" };
  }
  try {
    const { rows } = await c.query(
      `INSERT INTO holds (business_id, source, source_ref, amount, placed_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ON CONSTRAINT holds_source_ref DO NOTHING
       RETURNING id::text AS id`,
      [
        input.businessId,
        input.source,
        input.sourceRef,
        input.amount.toString(),
        input.placedAt,
      ],
    );
    if (rows.length === 0) {
      return { ok: false, reason: "duplicate" };
    }
    return { ok: true, holdId: String(rows[0].id) };
  } catch (error) {
    return failureFor(error, ["not_found"]);
  }
}

export async function recordHoldEvent(
  c: Queryable,
  input: RecordHoldEventInput,
): Promise<RecordHoldEventResult> {
  const { event } = input;
  const amount = event.type === "expired" ? null : event.amount;
  if (amount !== null && amount <= 0n) {
    return { ok: false, reason: "not_positive" };
  }
  try {
    const { rows } = await c.query(
      `INSERT INTO hold_events (hold_id, type, amount, effective_at, source_event_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING
       RETURNING id::text AS id`,
      [
        input.holdId,
        event.type,
        amount === null ? null : amount.toString(),
        event.effectiveAt,
        input.sourceEventId ?? null,
      ],
    );
    if (rows.length === 0) {
      return { ok: false, reason: "duplicate" };
    }
    return { ok: true, holdEventId: String(rows[0].id) };
  } catch (error) {
    return failureFor(error, ["over_allocated", "hold_expired", "not_found"]);
  }
}

export async function linkEntries(
  c: Queryable,
  input: LinkEntriesInput,
): Promise<LinkEntriesResult> {
  if (input.amount <= 0n) {
    return { ok: false, reason: "not_positive" };
  }
  if (input.fromEntryId === input.toEntryId) {
    return { ok: false, reason: "same_entry" };
  }
  try {
    const { rows } = await c.query(
      `INSERT INTO entry_links (from_entry_id, to_entry_id, kind, amount, linked_by, match_rule)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id::text AS id`,
      [
        input.fromEntryId,
        input.toEntryId,
        input.kind,
        input.amount.toString(),
        input.linkedBy,
        input.matchRule ?? null,
      ],
    );
    return { ok: true, linkId: String(rows[0].id) };
  } catch (error) {
    return failureFor(error, [
      "over_linked",
      "crosses_businesses",
      "not_found",
    ]);
  }
}
