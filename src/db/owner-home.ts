import type { PoolClient } from "pg";
import type { BalanceBreakdown } from "@/core/balances";
import type { EntryFact, HoldFact, OwnerFacts, PullFact } from "@/core/explain";
import type { HoldEvent } from "@/core/holds";
import type { EntryKind } from "@/core/journal";
import {
  type HoldRow,
  parseDirection,
  parseHoldEvent,
  parseSource,
  readBalance,
} from "./balances";

const ENTRIES_SQL = `
SELECT e.id::text AS id, e.kind, l.direction, l.amount, e.effective_at,
       p.payload->>'authorizationToken' AS authorization_token,
       p.payload->>'providerTransferId' AS provider_transfer_id,
       p.payload->>'merchantDescriptor' AS merchant
FROM journal_entries e
JOIN journal_lines l ON l.entry_id = e.id
JOIN ledger_accounts a ON a.id = l.account_id
LEFT JOIN provider_events p ON p.id = e.source_event_id
WHERE e.business_id = $1
  AND a.kind = 'customer_deposits'
  AND a.business_id = $1
  AND e.effective_at <= $2
ORDER BY e.effective_at, e.id, l.id`;

const HOLDS_SQL = `
SELECT h.id::text AS hold_id, h.source, h.source_ref, h.amount, h.placed_at,
       v.type AS event_type, v.amount AS event_amount, v.effective_at AS event_effective_at,
       (SELECT p.payload->>'merchantDescriptor'
          FROM provider_events p
         WHERE h.source = 'card_auth'
           AND p.business_id = $1
           AND p.payload->>'authorizationToken' = h.source_ref
           AND p.payload->>'merchantDescriptor' IS NOT NULL
         ORDER BY p.id
         LIMIT 1) AS merchant
FROM holds h
LEFT JOIN hold_events v ON v.hold_id = h.id AND v.effective_at <= $2
WHERE h.business_id = $1
  AND h.placed_at <= $2
ORDER BY h.id, v.effective_at, v.id`;

const PULLS_SQL = `
SELECT id::text AS id, amount, settled_at, returned_at
FROM ach_transfers
WHERE business_id = $1
  AND direction = 'funding_pull'
  AND settled_at IS NOT NULL
  AND settled_at <= $2
ORDER BY settled_at, id`;

type EntryRow = {
  id: string;
  kind: string;
  direction: string;
  amount: string;
  effective_at: Date;
  authorization_token: string | null;
  provider_transfer_id: string | null;
  merchant: string | null;
};

type OwnerHoldRow = HoldRow & { source_ref: string; merchant: string | null };

type PullRow = {
  id: string;
  amount: string;
  settled_at: Date;
  returned_at: Date | null;
};

const ENTRY_KINDS: readonly EntryKind[] = [
  "ach_credit_in",
  "ach_pull_settled",
  "ach_pull_returned",
  "ach_out_submitted",
  "ach_out_returned",
  "card_settlement",
  "card_reversal",
  "correction",
];

function parseKind(value: string): EntryKind {
  const kind = ENTRY_KINDS.find((candidate) => candidate === value);
  if (kind === undefined) {
    throw new Error(`unexpected entry kind ${value}`);
  }
  return kind;
}

function groupOwnerHolds(rows: readonly OwnerHoldRow[]): HoldFact[] {
  const byHold = new Map<string, HoldFact & { events: HoldEvent[] }>();
  for (const row of rows) {
    let fact = byHold.get(row.hold_id);
    if (fact === undefined) {
      fact = {
        id: row.hold_id,
        sourceRef: row.source_ref,
        merchant: row.merchant,
        hold: {
          amount: BigInt(row.amount),
          placedAt: row.placed_at,
          source: parseSource(row.source),
        },
        events: [],
      };
      byHold.set(row.hold_id, fact);
    }
    const event = parseHoldEvent(row);
    if (event !== null) {
      fact.events.push(event);
    }
  }
  return [...byHold.values()];
}

export type OwnerDepositAccount = {
  providerRef: string | null;
  routingNumber: string;
  accountNumberLastFour: string;
};

export type OwnerHomeData = {
  balance: BalanceBreakdown;
  facts: OwnerFacts;
  deposit: OwnerDepositAccount | null;
};

const DEPOSIT_SQL = `
SELECT provider_ref, routing_number, account_number_last_four
FROM external_accounts
WHERE business_id = $1
  AND kind = 'funding_account'
ORDER BY id
LIMIT 1`;

type DepositRow = {
  provider_ref: string | null;
  routing_number: string;
  account_number_last_four: string;
};

export async function readOwnerHome(
  c: PoolClient,
  businessId: string,
  now: Date,
): Promise<OwnerHomeData> {
  const balance = await readBalance(c, businessId, now);
  const params = [businessId, now];
  const entryResult = await c.query<EntryRow>(ENTRIES_SQL, params);
  const holdResult = await c.query<OwnerHoldRow>(HOLDS_SQL, params);
  const pullResult = await c.query<PullRow>(PULLS_SQL, params);
  const depositResult = await c.query<DepositRow>(DEPOSIT_SQL, [businessId]);
  const entries: EntryFact[] = entryResult.rows.map((row) => ({
    id: row.id,
    kind: parseKind(row.kind),
    direction: parseDirection(row.direction),
    amount: BigInt(row.amount),
    effectiveAt: row.effective_at,
    authorizationToken: row.authorization_token,
    providerTransferId: row.provider_transfer_id,
    merchant: row.merchant,
  }));
  const pulls: PullFact[] = pullResult.rows.map((row) => ({
    id: row.id,
    amount: BigInt(row.amount),
    settledAt: row.settled_at,
    returnedAt: row.returned_at,
  }));
  const depositRow = depositResult.rows[0];
  return {
    balance,
    facts: { entries, holds: groupOwnerHolds(holdResult.rows), pulls, now },
    deposit:
      depositRow === undefined
        ? null
        : {
            providerRef: depositRow.provider_ref,
            routingNumber: depositRow.routing_number,
            accountNumberLastFour: depositRow.account_number_last_four,
          },
  };
}
