import { and, eq } from "drizzle-orm";
import { simulatedNow } from "@/core/clock";
import { readBalance } from "./balances";
import {
  authorisationForCard,
  type CardAuthorisationRow,
  recentAuthorisationsForCard,
} from "./card-activity";
import {
  cardTokenForBusiness,
  listCardsForBusiness,
  type OwnerCard,
  persistLithicCard,
} from "./cards";
import { db, pool } from "./client";
import { type OwnerHomeData, readOwnerHome } from "./owner-home";
import { businesses, ledgerAccounts } from "./schema";

export type OwnerScope = ReturnType<typeof scopedTo>;

export function scopedTo(session: { role: "owner"; businessId: string }) {
  const businessId = BigInt(session.businessId);
  return {
    async business() {
      const [row] = await db()
        .select()
        .from(businesses)
        .where(eq(businesses.id, businessId));
      return row ?? null;
    },
    ledgerAccounts() {
      return db()
        .select()
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.businessId, businessId));
    },
    async ledgerAccount(accountId: bigint) {
      const [row] = await db()
        .select()
        .from(ledgerAccounts)
        .where(
          and(
            eq(ledgerAccounts.id, accountId),
            eq(ledgerAccounts.businessId, businessId),
          ),
        );
      return row ?? null;
    },
    cards(): Promise<OwnerCard[]> {
      return listCardsForBusiness(session.businessId);
    },
    cardToken(cardId: string): Promise<string | null> {
      return cardTokenForBusiness(session.businessId, cardId);
    },
    addLithicCard(card: {
      lastFour: string;
      providerToken: string;
    }): Promise<void> {
      return persistLithicCard(session.businessId, card);
    },
    cardAuthorisations(
      cardId: string,
      limit: number,
    ): Promise<CardAuthorisationRow[]> {
      return recentAuthorisationsForCard(session.businessId, cardId, limit);
    },
    cardAuthorisation(
      cardId: string,
      token: string,
    ): Promise<CardAuthorisationRow | null> {
      return authorisationForCard(session.businessId, cardId, token);
    },
    async balance(now: Date) {
      const c = await pool().connect();
      try {
        return await readBalance(c, session.businessId, now);
      } finally {
        c.release();
      }
    },
    async home(): Promise<(OwnerHomeData & { name: string }) | null> {
      const c = await pool().connect();
      try {
        await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const { rows } = await c.query<{
          name: string;
          offset_seconds: string;
        }>(
          "SELECT name, clock_offset_seconds::text AS offset_seconds FROM businesses WHERE id = $1",
          [session.businessId],
        );
        const row = rows[0];
        if (row === undefined) {
          await c.query("ROLLBACK");
          return null;
        }
        const now = simulatedNow(new Date(), BigInt(row.offset_seconds));
        const data = await readOwnerHome(c, session.businessId, now);
        await c.query("COMMIT");
        return { ...data, name: row.name };
      } catch (error) {
        await c.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        c.release();
      }
    },
  };
}
