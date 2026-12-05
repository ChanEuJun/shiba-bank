import type { PoolClient } from "pg";
import { hashPassword } from "@/auth/password";
import { pool, tx } from "./client";

export type DepositInstructions = {
  accountId: string;
  routingNumber: string;
  accountNumberLastFour: string;
  accountNumberId: string;
};

export type OpenBusinessInput = {
  name: string;
  handle: string;
  password: string;
};

export type OpenBusinessResult = {
  businessId: string;
  userId: string;
  isTest: false;
  increase?: DepositInstructions;
  card?: { lastFour: string; providerToken: string };
};

export type OpenBusinessRails = {
  createIncreaseAccount?(
    businessId: string,
    name: string,
  ): Promise<DepositInstructions>;
  issueLithicCard?(
    businessId: string,
  ): Promise<{ lastFour: string; providerToken: string } | null>;
};

export type OpenBusinessFailure = {
  ok: false;
  reason: "handle_taken" | "invalid_input";
};

export type OpenBusinessOutcome =
  | ({ ok: true } & OpenBusinessResult)
  | OpenBusinessFailure;

const SHARED_KINDS = [
  "card_settlement_clearing",
  "ach_clearing",
  "suspense",
  "ops_adjustments",
] as const;

function trimmed(input: OpenBusinessInput): OpenBusinessInput | null {
  const name = input.name.trim();
  const handle = input.handle.trim();
  const password = input.password;
  if (name.length === 0 || handle.length === 0 || password.length === 0) {
    return null;
  }
  return { name, handle, password };
}

async function ensureSharedAccounts(c: PoolClient): Promise<void> {
  for (const kind of SHARED_KINDS) {
    await c.query(
      "INSERT INTO ledger_accounts (kind, business_id) VALUES ($1, NULL) ON CONFLICT DO NOTHING",
      [kind],
    );
  }
}

async function insertOwner(
  c: PoolClient,
  input: { businessId: string; handle: string; password: string },
): Promise<string> {
  const passwordHash = await hashPassword(input.password);
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO users (business_id, role, handle, display_name, password_hash)
     VALUES ($1, 'owner', $2, $2, $3)
     RETURNING id::text AS id`,
    [input.businessId, input.handle, passwordHash],
  );
  return rows[0]?.id ?? "";
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

async function persistIncrease(
  businessId: string,
  deposit: DepositInstructions,
  name: string,
): Promise<void> {
  await pool().query(
    `INSERT INTO external_accounts
       (business_id, kind, name, routing_number, account_number_last_four, provider_ref, status)
     VALUES ($1, 'funding_account', $2, $3, $4, $5, 'active')`,
    [
      businessId,
      name,
      deposit.routingNumber,
      deposit.accountNumberLastFour,
      deposit.accountId,
    ],
  );
}

async function persistCard(
  businessId: string,
  card: { lastFour: string; providerToken: string },
): Promise<void> {
  await pool().query(
    `INSERT INTO cards (business_id, provider, provider_token, last_four, status)
     VALUES ($1, 'lithic', $2, $3, 'open')`,
    [businessId, card.providerToken, card.lastFour],
  );
}

export async function openBusiness(
  raw: OpenBusinessInput,
  rails?: OpenBusinessRails,
): Promise<OpenBusinessOutcome> {
  const input = trimmed(raw);
  if (input === null) {
    return { ok: false, reason: "invalid_input" };
  }

  let created: { businessId: string; userId: string };
  try {
    created = await tx(async (c) => {
      const business = await c.query<{ id: string }>(
        "INSERT INTO businesses (name, is_test) VALUES ($1, false) RETURNING id::text AS id",
        [input.name],
      );
      const businessId = business.rows[0]?.id ?? "";
      await c.query(
        "INSERT INTO ledger_accounts (kind, business_id) VALUES ('customer_deposits', $1)",
        [businessId],
      );
      await ensureSharedAccounts(c);
      const userId = await insertOwner(c, {
        businessId,
        handle: input.handle,
        password: input.password,
      });
      return { businessId, userId };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { ok: false, reason: "handle_taken" };
    }
    throw error;
  }

  const result: OpenBusinessResult = {
    businessId: created.businessId,
    userId: created.userId,
    isTest: false,
  };

  if (rails?.createIncreaseAccount !== undefined) {
    const deposit = await rails.createIncreaseAccount(
      created.businessId,
      input.name,
    );
    await persistIncrease(created.businessId, deposit, input.name);
    result.increase = deposit;
  }

  if (rails?.issueLithicCard !== undefined) {
    const card = await rails.issueLithicCard(created.businessId);
    if (card !== null) {
      await persistCard(created.businessId, card);
      result.card = card;
    }
  }

  return { ok: true, ...result };
}
