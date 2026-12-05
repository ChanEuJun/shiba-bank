import { eq } from "drizzle-orm";
import { db } from "./client";
import { users } from "./schema";

export type StoredUser = {
  id: string;
  role: "owner" | "ops";
  businessId: string | null;
  handle: string;
  displayName: string;
  passwordHash: string;
};

export async function findUserByHandle(
  handle: string,
): Promise<StoredUser | null> {
  const [row] = await db().select().from(users).where(eq(users.handle, handle));
  if (!row) return null;
  if (row.role !== "owner" && row.role !== "ops") return null;
  return {
    id: row.id.toString(),
    role: row.role,
    businessId: row.businessId === null ? null : row.businessId.toString(),
    handle: row.handle,
    displayName: row.displayName,
    passwordHash: row.passwordHash,
  };
}
