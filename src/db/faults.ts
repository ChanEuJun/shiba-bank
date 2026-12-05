import type { PoolClient } from "pg";
import { pool, tx } from "./client";

export type FaultKind = "drop_next_webhook" | "skew_next_amount";

export type FaultParams = { skewCents?: string };

export type FaultArmResult =
  | { ok: true; faultId: string }
  | {
      ok: false;
      reason: "business_not_found" | "not_a_test_business" | "invalid_params";
    };

export const SIMULATED_FAULT_LABEL = "SIMULATED FAULT";

async function writeAudit(
  c: PoolClient,
  input: {
    actorUserId: string | null;
    businessId: string;
    action: string;
    detail: Record<string, unknown>;
  },
): Promise<void> {
  await c.query(
    `INSERT INTO audit_log (actor_user_id, business_id, action, label, detail)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      input.actorUserId,
      input.businessId,
      input.action,
      SIMULATED_FAULT_LABEL,
      JSON.stringify(input.detail),
    ],
  );
}

export async function armFault(input: {
  businessId: string;
  kind: FaultKind;
  params?: FaultParams;
  actorUserId: string | null;
}): Promise<FaultArmResult> {
  const params = input.params ?? {};
  if (input.kind === "skew_next_amount") {
    const skew = params.skewCents;
    if (skew === undefined || !/^[1-9][0-9]*$/.test(skew)) {
      return { ok: false, reason: "invalid_params" };
    }
  }
  return tx(async (c) => {
    const { rows } = await c.query<{ is_test: boolean }>(
      "SELECT is_test FROM businesses WHERE id = $1 FOR NO KEY UPDATE",
      [input.businessId],
    );
    const business = rows[0];
    if (business === undefined) {
      return { ok: false, reason: "business_not_found" };
    }
    if (!business.is_test) {
      return { ok: false, reason: "not_a_test_business" };
    }
    await c.query(
      `UPDATE fault_switches SET armed = false, consumed_at = COALESCE(consumed_at, now())
       WHERE business_id = $1 AND kind = $2 AND armed = true`,
      [input.businessId, input.kind],
    );
    const inserted = await c.query<{ id: string }>(
      `INSERT INTO fault_switches (business_id, kind, params, armed)
       VALUES ($1, $2, $3, true) RETURNING id::text AS id`,
      [input.businessId, input.kind, JSON.stringify(params)],
    );
    const faultId = inserted.rows[0]?.id ?? "";
    await writeAudit(c, {
      actorUserId: input.actorUserId,
      businessId: input.businessId,
      action: `arm_${input.kind}`,
      detail: { faultId, kind: input.kind, params },
    });
    return { ok: true, faultId };
  });
}

export async function listArmedFaults(businessId: string): Promise<
  {
    id: string;
    kind: FaultKind;
    params: FaultParams;
    armed: boolean;
  }[]
> {
  const { rows } = await pool().query<{
    id: string;
    kind: FaultKind;
    params: FaultParams;
    armed: boolean;
  }>(
    `SELECT id::text AS id, kind, params, armed
     FROM fault_switches
     WHERE business_id = $1 AND armed = true
     ORDER BY id`,
    [businessId],
  );
  return rows;
}

export async function consumeDropWebhook(
  c: PoolClient,
  businessId: string,
): Promise<boolean> {
  const { rows } = await c.query<{ id: string }>(
    `UPDATE fault_switches
     SET armed = false, consumed_at = now()
     WHERE id = (
       SELECT id FROM fault_switches
       WHERE business_id = $1 AND kind = 'drop_next_webhook' AND armed = true
       ORDER BY id
       LIMIT 1
       FOR NO KEY UPDATE
     )
     RETURNING id::text AS id`,
    [businessId],
  );
  if (rows[0] === undefined) {
    return false;
  }
  await writeAudit(c, {
    actorUserId: null,
    businessId,
    action: "consume_drop_next_webhook",
    detail: { faultId: rows[0].id },
  });
  return true;
}

export async function consumeSkewAmount(
  c: PoolClient,
  businessId: string,
): Promise<bigint | null> {
  const { rows } = await c.query<{ id: string; params: FaultParams }>(
    `UPDATE fault_switches
     SET armed = false, consumed_at = now()
     WHERE id = (
       SELECT id FROM fault_switches
       WHERE business_id = $1 AND kind = 'skew_next_amount' AND armed = true
       ORDER BY id
       LIMIT 1
       FOR NO KEY UPDATE
     )
     RETURNING id::text AS id, params`,
    [businessId],
  );
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  const skew = row.params.skewCents;
  if (skew === undefined || !/^[1-9][0-9]*$/.test(skew)) {
    return null;
  }
  await writeAudit(c, {
    actorUserId: null,
    businessId,
    action: "consume_skew_next_amount",
    detail: { faultId: row.id, skewCents: skew },
  });
  return BigInt(skew);
}

export async function dropWebhookOutsideTx(
  businessId: string,
): Promise<boolean> {
  return tx(async (c) => consumeDropWebhook(c, businessId));
}
