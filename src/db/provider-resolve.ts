import { pool } from "./client";

export async function businessIdForLithicCard(
  cardToken: string,
): Promise<{ businessId: string; cardId: string } | null> {
  const { rows } = await pool().query<{
    business_id: string;
    card_id: string;
  }>(
    `SELECT business_id::text AS business_id, id::text AS card_id
     FROM cards
     WHERE provider = 'lithic' AND provider_token = $1
     LIMIT 1`,
    [cardToken],
  );
  const row = rows[0];
  if (row === undefined) return null;
  return { businessId: row.business_id, cardId: row.card_id };
}

export async function businessIdForIncreaseAccount(
  accountId: string,
): Promise<string | null> {
  const { rows } = await pool().query<{ business_id: string }>(
    `SELECT business_id::text AS business_id
     FROM external_accounts
     WHERE provider_ref = $1
     LIMIT 1`,
    [accountId],
  );
  return rows[0]?.business_id ?? null;
}
