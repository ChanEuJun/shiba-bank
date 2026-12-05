import type { PoolClient } from "pg";
import { effectsOnCreate } from "@/core/ach-transfer";
import type { Cents } from "@/core/money";
import {
  IDEMPOTENCY_SCOPE,
  lastFour,
  requestHashOf,
  type SendPaymentRequest,
  type SendPaymentSuccess,
} from "@/core/send-payment";
import { readBalance } from "./balances";
import { tx } from "./client";
import { lockBusiness, placeHold } from "./ledger";

export type CreateOutboundCredit = (input: {
  accountId: string;
  amountCents: Cents;
  routingNumber: string;
  accountNumber: string;
  individualName: string;
  idempotencyKey: string;
}) => Promise<{ id: string; status: string }>;

export type SendPaymentRails = {
  createOutboundCredit: CreateOutboundCredit;
};

export type SendPaymentOutcome =
  | { ok: true; status: number; body: SendPaymentSuccess; replayed: boolean }
  | {
      ok: false;
      status: number;
      reason:
        | "missing_key"
        | "key_conflict"
        | "insufficient"
        | "no_deposit_account"
        | "business_not_found"
        | "hold_failed"
        | "provider_failed";
      detail?: string;
    };

type IdempotencyRow = {
  request_hash: string;
  response_status: number;
  response_body: SendPaymentSuccess;
};

type DepositRow = { provider_ref: string };

type Ready = {
  kind: "ready";
  accountId: string;
  requestHash: string;
};

type Claim =
  | Ready
  | { kind: "replay"; status: number; body: SendPaymentSuccess }
  | Extract<SendPaymentOutcome, { ok: false }>;

async function loadIdempotency(
  c: PoolClient,
  key: string,
): Promise<IdempotencyRow | null> {
  const { rows } = await c.query<IdempotencyRow>(
    `SELECT request_hash, response_status, response_body
     FROM idempotency_keys
     WHERE scope = $1 AND key = $2`,
    [IDEMPOTENCY_SCOPE, key],
  );
  return rows[0] ?? null;
}

async function storeIdempotency(
  c: PoolClient,
  input: {
    key: string;
    businessId: string;
    requestHash: string;
    status: number;
    body: SendPaymentSuccess;
  },
): Promise<"stored" | "conflict"> {
  try {
    await c.query(
      `INSERT INTO idempotency_keys
         (scope, key, business_id, request_hash, response_status, response_body)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        IDEMPOTENCY_SCOPE,
        input.key,
        input.businessId,
        input.requestHash,
        input.status,
        JSON.stringify(input.body),
      ],
    );
    return "stored";
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      return "conflict";
    }
    throw error;
  }
}

async function depositAccountId(
  c: PoolClient,
  businessId: string,
): Promise<string | null> {
  const { rows } = await c.query<DepositRow>(
    `SELECT provider_ref
     FROM external_accounts
     WHERE business_id = $1
       AND kind = 'funding_account'
       AND provider_ref IS NOT NULL
     ORDER BY id
     LIMIT 1`,
    [businessId],
  );
  return rows[0]?.provider_ref ?? null;
}

async function insertPayee(
  c: PoolClient,
  businessId: string,
  payee: SendPaymentRequest["payee"],
): Promise<string> {
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO external_accounts
       (business_id, kind, name, routing_number, account_number_last_four, status)
     VALUES ($1, 'payee', $2, $3, $4, 'active')
     RETURNING id::text AS id`,
    [
      businessId,
      payee.name,
      payee.routingNumber,
      lastFour(payee.accountNumber),
    ],
  );
  const id = rows[0]?.id;
  if (id === undefined) {
    throw new Error("payee insert returned no id");
  }
  return id;
}

async function claimSend(input: {
  businessId: string;
  key: string;
  request: SendPaymentRequest;
  hash: string;
  now: Date;
}): Promise<Claim> {
  return tx(async (c) => {
    const locked = await lockBusiness(c, input.businessId);
    if (!locked.ok) {
      return { ok: false, status: 404, reason: "business_not_found" };
    }

    const existing = await loadIdempotency(c, input.key);
    if (existing !== null) {
      if (existing.request_hash !== input.hash) {
        return { ok: false, status: 422, reason: "key_conflict" };
      }
      return {
        kind: "replay",
        status: existing.response_status,
        body: existing.response_body,
      };
    }

    const accountId = await depositAccountId(c, input.businessId);
    if (accountId === null) {
      return { ok: false, status: 422, reason: "no_deposit_account" };
    }

    const balance = await readBalance(c, input.businessId, input.now);
    if (input.request.amountCents > balance.available) {
      return { ok: false, status: 422, reason: "insufficient" };
    }

    return { kind: "ready", accountId, requestHash: input.hash };
  });
}

async function persistSend(input: {
  businessId: string;
  key: string;
  request: SendPaymentRequest;
  hash: string;
  now: Date;
  providerId: string;
}): Promise<SendPaymentOutcome> {
  return tx(async (c) => {
    const locked = await lockBusiness(c, input.businessId);
    if (!locked.ok) {
      return { ok: false, status: 404, reason: "business_not_found" };
    }

    const existing = await loadIdempotency(c, input.key);
    if (existing !== null) {
      if (existing.request_hash !== input.hash) {
        return { ok: false, status: 422, reason: "key_conflict" };
      }
      return {
        ok: true,
        status: existing.response_status,
        body: existing.response_body,
        replayed: true,
      };
    }

    const balance = await readBalance(c, input.businessId, input.now);
    if (input.request.amountCents > balance.available) {
      return { ok: false, status: 422, reason: "insufficient" };
    }

    const createEffects = effectsOnCreate("outbound_payment");
    if (!createEffects.some((effect) => effect.type === "place_hold")) {
      throw new Error("outbound create must place a hold");
    }

    const payeeId = await insertPayee(c, input.businessId, input.request.payee);
    const held = await placeHold(c, {
      businessId: input.businessId,
      source: "ach_out",
      sourceRef: input.providerId,
      amount: input.request.amountCents,
      placedAt: input.now,
    });
    if (!held.ok) {
      throw new Error(`hold_failed:${held.reason}`);
    }

    const { rows: transferRows } = await c.query<{ id: string }>(
      `INSERT INTO ach_transfers
         (business_id, external_account_id, direction, amount, state, provider_transfer_id, hold_id)
       VALUES ($1, $2, 'outbound_payment', $3, 'created', $4, $5)
       RETURNING id::text AS id`,
      [
        input.businessId,
        payeeId,
        input.request.amountCents.toString(),
        input.providerId,
        held.holdId,
      ],
    );
    const transferId = transferRows[0]?.id;
    if (transferId === undefined) {
      throw new Error("transfer insert returned no id");
    }

    await c.query(
      `INSERT INTO ach_transfer_events (transfer_id, from_state, to_state, inferred, source_event_id)
       VALUES ($1, NULL, 'created', false, NULL)`,
      [transferId],
    );

    const body: SendPaymentSuccess = {
      transferId,
      providerTransferId: input.providerId,
      amountCents: input.request.amountCents.toString(),
      payeeName: input.request.payee.name,
      state: "created",
    };

    const stored = await storeIdempotency(c, {
      key: input.key,
      businessId: input.businessId,
      requestHash: input.hash,
      status: 201,
      body,
    });
    if (stored === "conflict") {
      const raced = await loadIdempotency(c, input.key);
      if (raced === null) {
        throw new Error("idempotency conflict without row");
      }
      if (raced.request_hash !== input.hash) {
        return { ok: false, status: 422, reason: "key_conflict" };
      }
      return {
        ok: true,
        status: raced.response_status,
        body: raced.response_body,
        replayed: true,
      };
    }

    return { ok: true, status: 201, body, replayed: false };
  });
}

export async function sendPayment(
  input: {
    businessId: string;
    idempotencyKey: string;
    request: SendPaymentRequest;
    now: Date;
  },
  rails: SendPaymentRails,
): Promise<SendPaymentOutcome> {
  const key = input.idempotencyKey.trim();
  if (key.length === 0) {
    return { ok: false, status: 400, reason: "missing_key" };
  }
  const hash = requestHashOf(input.request);

  const claim = await claimSend({
    businessId: input.businessId,
    key,
    request: input.request,
    hash,
    now: input.now,
  });
  if ("ok" in claim) {
    return claim;
  }
  if (claim.kind === "replay") {
    return {
      ok: true,
      status: claim.status,
      body: claim.body,
      replayed: true,
    };
  }

  let provider: { id: string; status: string };
  try {
    provider = await rails.createOutboundCredit({
      accountId: claim.accountId,
      amountCents: input.request.amountCents,
      routingNumber: input.request.payee.routingNumber,
      accountNumber: input.request.payee.accountNumber,
      individualName: input.request.payee.name,
      idempotencyKey: key,
    });
  } catch (error) {
    return {
      ok: false,
      status: 502,
      reason: "provider_failed",
      detail: error instanceof Error ? error.message : "provider_failed",
    };
  }

  try {
    return await persistSend({
      businessId: input.businessId,
      key,
      request: input.request,
      hash,
      now: input.now,
      providerId: provider.id,
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("hold_failed:")) {
      return { ok: false, status: 409, reason: "hold_failed" };
    }
    throw error;
  }
}
