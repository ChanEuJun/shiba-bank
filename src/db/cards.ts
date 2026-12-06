import { pool } from "./client";

export type OwnerCard = {
  id: string;
  lastFour: string;
  status: string;
  createdAt: Date;
};

const NUMERIC_ID = /^[0-9]{1,18}$/;

export function isCardId(cardId: string): boolean {
  return NUMERIC_ID.test(cardId);
}

export async function listCardsForBusiness(
  businessId: string,
): Promise<OwnerCard[]> {
  const { rows } = await pool().query<{
    id: string;
    last_four: string;
    status: string;
    created_at: Date;
  }>(
    `SELECT id::text AS id, last_four, status, created_at
     FROM cards
     WHERE business_id = $1
     ORDER BY created_at DESC, id DESC`,
    [businessId],
  );
  return rows.map((row) => ({
    id: row.id,
    lastFour: row.last_four,
    status: row.status,
    createdAt: row.created_at,
  }));
}

export async function cardTokenForBusiness(
  businessId: string,
  cardId: string,
): Promise<string | null> {
  if (!isCardId(cardId)) {
    return null;
  }
  const { rows } = await pool().query<{ provider_token: string }>(
    `SELECT provider_token
     FROM cards
     WHERE id = $1 AND business_id = $2 AND provider = 'lithic'`,
    [cardId, businessId],
  );
  return rows[0]?.provider_token ?? null;
}

export async function persistLithicCard(
  businessId: string,
  card: { lastFour: string; providerToken: string },
): Promise<void> {
  await pool().query(
    `INSERT INTO cards (business_id, provider, provider_token, last_four, status)
     VALUES ($1, 'lithic', $2, $3, 'open')`,
    [businessId, card.providerToken, card.lastFour],
  );
}
