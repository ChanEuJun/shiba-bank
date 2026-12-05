import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { env } from "@/env";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { pool?: Pool };

export class DatabaseFailure extends Error {
  readonly code: string | undefined;

  constructor(message: string, code: string | undefined) {
    super(message);
    this.code = code;
  }
}

export function sanitizeDatabaseError(error: unknown): DatabaseFailure {
  if (error instanceof Error) {
    const code =
      "code" in error && typeof error.code === "string"
        ? error.code
        : undefined;
    const failure = new DatabaseFailure(error.message, code);
    failure.stack = error.stack;
    return failure;
  }
  return new DatabaseFailure("unknown database error", undefined);
}

export function pool(): Pool {
  if (!globalForDb.pool) {
    globalForDb.pool = new Pool({
      connectionString: env().DATABASE_URL,
      max: 5,
    });
    attachDatabasePool(globalForDb.pool);
  }
  return globalForDb.pool;
}

export function db() {
  return drizzle(pool(), { schema });
}

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  let c: PoolClient;
  try {
    c = await pool().connect();
  } catch (e) {
    throw sanitizeDatabaseError(e);
  }
  let broken = false;
  try {
    await c.query("BEGIN");
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    try {
      await c.query("ROLLBACK");
    } catch {
      broken = true;
    }
    throw sanitizeDatabaseError(e);
  } finally {
    c.release(broken);
  }
}
