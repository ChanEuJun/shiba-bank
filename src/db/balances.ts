import type { PoolClient } from "pg";
import {
  type BalanceBreakdown,
  type BalanceLine,
  balanceBreakdown,
  type FundingPull,
  type HoldWithEvents,
  recordedBalance,
} from "@/core/balances";
import type { HoldEvent, HoldSource } from "@/core/holds";
import type { Direction } from "@/core/journal";

const LINES_SQL = `
SELECT l.direction, l.amount
FROM journal_lines l
JOIN journal_entries e ON e.id = l.entry_id
JOIN ledger_accounts a ON a.id = l.account_id
WHERE e.business_id = $1
  AND a.kind = 'customer_deposits'
  AND a.business_id = $1
  AND e.effective_at <= $2`;

const HOLDS_SQL = `
SELECT h.id AS hold_id, h.source, h.amount, h.placed_at,
       v.type AS event_type, v.amount AS event_amount, v.effective_at AS event_effective_at
FROM holds h
LEFT JOIN hold_events v ON v.hold_id = h.id AND v.effective_at <= $2
WHERE h.business_id = $1
  AND h.placed_at <= $2
ORDER BY h.id, v.effective_at, v.id`;

const PULLS_SQL = `
SELECT amount, settled_at, returned_at
FROM ach_transfers
WHERE business_id = $1
  AND direction = 'funding_pull'
  AND settled_at IS NOT NULL
  AND settled_at <= $2`;

type LineRow = { direction: string; amount: string };

export type HoldRow = {
  hold_id: string;
  source: string;
  amount: string;
  placed_at: Date;
  event_type: string | null;
  event_amount: string | null;
  event_effective_at: Date | null;
};

type PullRow = { amount: string; settled_at: Date; returned_at: Date | null };

export function parseDirection(value: string): Direction {
  if (value === "debit" || value === "credit") {
    return value;
  }
  throw new Error(`unexpected direction ${value}`);
}

export function parseSource(value: string): HoldSource {
  if (value === "card_auth" || value === "ach_out") {
    return value;
  }
  throw new Error(`unexpected hold source ${value}`);
}

export function parseHoldEvent(row: HoldRow): HoldEvent | null {
  if (row.event_type === null || row.event_effective_at === null) {
    return null;
  }
  const effectiveAt = row.event_effective_at;
  if (row.event_type === "expired") {
    return { type: "expired", effectiveAt };
  }
  if (row.event_amount === null) {
    throw new Error(`hold event without amount on hold ${row.hold_id}`);
  }
  const amount = BigInt(row.event_amount);
  if (row.event_type === "captured") {
    return { type: "captured", amount, effectiveAt };
  }
  if (row.event_type === "released") {
    return { type: "released", amount, effectiveAt };
  }
  throw new Error(`unexpected hold event type ${row.event_type}`);
}

function groupHolds(rows: readonly HoldRow[]): HoldWithEvents[] {
  const byHold = new Map<
    string,
    { hold: HoldWithEvents["hold"]; events: HoldEvent[] }
  >();
  for (const row of rows) {
    let entry = byHold.get(row.hold_id);
    if (!entry) {
      entry = {
        hold: {
          amount: BigInt(row.amount),
          placedAt: row.placed_at,
          source: parseSource(row.source),
        },
        events: [],
      };
      byHold.set(row.hold_id, entry);
    }
    const event = parseHoldEvent(row);
    if (event) {
      entry.events.push(event);
    }
  }
  return [...byHold.values()];
}

export async function readBalance(
  c: PoolClient,
  businessId: string,
  now: Date,
): Promise<BalanceBreakdown> {
  const params = [businessId, now];
  const lineResult = await c.query<LineRow>(LINES_SQL, params);
  const holdResult = await c.query<HoldRow>(HOLDS_SQL, params);
  const pullResult = await c.query<PullRow>(PULLS_SQL, params);
  const lines: BalanceLine[] = lineResult.rows.map((row) => ({
    direction: parseDirection(row.direction),
    amount: BigInt(row.amount),
  }));
  const pulls: FundingPull[] = pullResult.rows.map((row) => ({
    amount: BigInt(row.amount),
    settledAt: row.settled_at,
    returnedAt: row.returned_at,
  }));
  return balanceBreakdown({
    recorded: recordedBalance(lines),
    holds: groupHolds(holdResult.rows),
    pulls,
    now,
  });
}
