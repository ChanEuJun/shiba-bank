import { and, eq } from "drizzle-orm";
import { readBalance } from "./balances";
import { db, pool } from "./client";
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
    async balance(now: Date) {
      const c = await pool().connect();
      try {
        return await readBalance(c, session.businessId, now);
      } finally {
        c.release();
      }
    },
  };
}
