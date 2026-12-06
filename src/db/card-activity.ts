import type { Cents } from "@/core/money";
import { isCardId } from "./cards";
import { pool } from "./client";

export type CardAuthorisationRow = {
  token: string;
  amount: Cents;
  merchant: string | null;
  decision: string;
  state: string;
  createdAt: Date;
};

type Row = {
  token: string;
  amount: string;
  merchant: string | null;
  decision: string;
  state: string;
  created_at: Date;
};

const SELECT_SQL = `
SELECT a.provider_auth_token AS token, a.amount::text AS amount, a.decision, a.state, a.created_at,
       (SELECT p.payload->>'merchantDescriptor'
          FROM provider_events p
         WHERE p.business_id = a.business_id
           AND p.payload->>'authorizationToken' = a.provider_auth_token
           AND p.payload->>'merchantDescriptor' IS NOT NULL
         ORDER BY p.id
         LIMIT 1) AS merchant
FROM card_authorizations a
JOIN cards c ON c.id = a.card_id AND c.business_id = a.business_id
WHERE a.business_id = $1 AND a.card_id = $2`;

function toRow(row: Row): CardAuthorisationRow {
  return {
    token: row.token,
    amount: BigInt(row.amount),
    merchant: row.merchant,
    decision: row.decision,
    state: row.state,
    createdAt: row.created_at,
  };
}

export async function recentAuthorisationsForCard(
  businessId: string,
  cardId: string,
  limit: number,
): Promise<CardAuthorisationRow[]> {
  if (!isCardId(cardId)) {
    return [];
  }
  const bounded = Math.max(0, Math.min(100, Math.trunc(limit)));
  const { rows } = await pool().query<Row>(
    `${SELECT_SQL}
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT $3`,
    [businessId, cardId, bounded],
  );
  return rows.map(toRow);
}

export async function authorisationForCard(
  businessId: string,
  cardId: string,
  token: string,
): Promise<CardAuthorisationRow | null> {
  if (!isCardId(cardId)) {
    return null;
  }
  const { rows } = await pool().query<Row>(
    `${SELECT_SQL} AND a.provider_auth_token = $3`,
    [businessId, cardId, token],
  );
  const row = rows[0];
  return row === undefined ? null : toRow(row);
}
