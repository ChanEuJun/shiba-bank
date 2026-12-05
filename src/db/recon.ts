import {
  type ClassifiedBreak,
  classify,
  type OurAppliedRecord,
  type ProviderListRecord,
} from "@/core/recon";
import { pool, tx } from "./client";
import { decodeEvent } from "./event-codec";

export type ReconRunResult = {
  runId: string;
  breaks: ClassifiedBreak[];
  counts: {
    providerRecords: number;
    ourRecords: number;
    openBreaks: number;
  };
};

type AppliedRow = {
  event_id: string;
  entry_id: string;
  business_id: string | null;
  payload: unknown;
  journal_amount: string | null;
};

type DroppedRow = {
  event_id: string;
  detail: string | null;
};

function amountFromPayload(payload: unknown): bigint | null {
  try {
    const event = decodeEvent(payload);
    return "amount" in event ? event.amount : null;
  } catch {
    return null;
  }
}

function parseDroppedDetail(detail: string | null): {
  amountCents: bigint;
  businessId: string | null;
} | null {
  if (detail === null || detail.length === 0) {
    return null;
  }
  try {
    const parsed = JSON.parse(detail) as {
      amountCents?: string;
      businessId?: string;
    };
    if (
      typeof parsed.amountCents !== "string" ||
      !/^[0-9]+$/.test(parsed.amountCents)
    ) {
      return null;
    }
    return {
      amountCents: BigInt(parsed.amountCents),
      businessId:
        typeof parsed.businessId === "string" ? parsed.businessId : null,
    };
  } catch {
    return null;
  }
}

const MONEY_KINDS = `(
  'card_settlement','card_reversal',
  'ach_credit_in','ach_pull_settled','ach_pull_returned',
  'ach_out_submitted','ach_out_returned'
)`;

export async function loadOurAppliedRecords(): Promise<OurAppliedRecord[]> {
  const { rows } = await pool().query<AppliedRow>(
    `SELECT p.event_id,
            e.id::text AS entry_id,
            p.business_id::text AS business_id,
            p.payload,
            (SELECT COALESCE(sum(l.amount), 0)::text
               FROM journal_lines l
              WHERE l.entry_id = e.id AND l.direction = 'debit') AS journal_amount
       FROM provider_events p
       JOIN journal_entries e ON e.source_event_id = p.id
      WHERE p.status = 'applied'
        AND e.kind IN ${MONEY_KINDS}`,
  );
  return rows.flatMap((row) => {
    const journal =
      row.journal_amount === null ? null : BigInt(row.journal_amount);
    if (journal === null || journal === 0n) {
      return [];
    }
    return [
      {
        providerRef: row.event_id,
        ourRef: row.entry_id,
        amountCents: journal,
        businessId: row.business_id,
      },
    ];
  });
}

export async function loadProviderRecordsFromDb(): Promise<
  ProviderListRecord[]
> {
  const applied = await pool().query<AppliedRow>(
    `SELECT p.event_id,
            e.id::text AS entry_id,
            p.business_id::text AS business_id,
            p.payload,
            NULL::text AS journal_amount
       FROM provider_events p
       JOIN journal_entries e ON e.source_event_id = p.id
      WHERE p.status = 'applied'
        AND e.kind IN ${MONEY_KINDS}`,
  );
  const fromApplied: ProviderListRecord[] = applied.rows.flatMap((row) => {
    const amount = amountFromPayload(row.payload);
    if (amount === null) {
      return [];
    }
    return [
      {
        providerRef: row.event_id,
        amountCents: amount,
        businessId: row.business_id,
        category: "standard" as const,
        transferSettled: true,
      },
    ];
  });

  const dropped = await pool().query<DroppedRow>(
    `SELECT d.event_id, d.detail
       FROM webhook_deliveries d
      WHERE d.outcome = 'dropped_by_fault'
        AND d.event_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM provider_events p
           WHERE p.event_id = d.event_id AND p.status = 'applied'
        )`,
  );
  const fromDropped: ProviderListRecord[] = dropped.rows.flatMap((row) => {
    const parsed = parseDroppedDetail(row.detail);
    if (parsed === null) {
      return [];
    }
    return [
      {
        providerRef: row.event_id,
        amountCents: parsed.amountCents,
        businessId: parsed.businessId,
        category: "standard" as const,
        transferSettled: true,
      },
    ];
  });

  const byRef = new Map<string, ProviderListRecord>();
  for (const row of fromDropped) {
    byRef.set(row.providerRef, row);
  }
  for (const row of fromApplied) {
    byRef.set(row.providerRef, row);
  }
  return [...byRef.values()];
}

export async function runRecon(provider = "all"): Promise<ReconRunResult> {
  const providerRows = await loadProviderRecordsFromDb();
  const ourRows = await loadOurAppliedRecords();
  const breaks = classify(providerRows, ourRows);
  return tx(async (c) => {
    const run = await c.query<{ id: string }>(
      `INSERT INTO recon_runs (provider, counts)
       VALUES ($1, $2) RETURNING id::text AS id`,
      [
        provider,
        JSON.stringify({
          providerRecords: providerRows.length,
          ourRecords: ourRows.length,
          openBreaks: breaks.length,
        }),
      ],
    );
    const runId = run.rows[0]?.id ?? "";
    for (const item of breaks) {
      await c.query(
        `INSERT INTO recon_breaks
           (run_id, business_id, kind, provider_ref, our_ref, state, detail)
         VALUES ($1, $2, $3, $4, $5, 'open', $6)`,
        [
          runId,
          item.businessId,
          item.kind,
          item.providerRef,
          item.ourRef,
          JSON.stringify(item.detail),
        ],
      );
    }
    await c.query(
      `UPDATE recon_runs SET finished_at = now(), counts = $2 WHERE id = $1`,
      [
        runId,
        JSON.stringify({
          providerRecords: providerRows.length,
          ourRecords: ourRows.length,
          openBreaks: breaks.length,
        }),
      ],
    );
    return {
      runId,
      breaks,
      counts: {
        providerRecords: providerRows.length,
        ourRecords: ourRows.length,
        openBreaks: breaks.length,
      },
    };
  });
}

export type BreakListRow = {
  id: string;
  runId: string;
  businessId: string | null;
  businessName: string | null;
  kind: string;
  providerRef: string;
  ourRef: string | null;
  state: string;
  resolution: string | null;
  detail: unknown;
  createdAt: Date;
  resolvedAt: Date | null;
};

export async function listOpenBreaks(): Promise<BreakListRow[]> {
  const { rows } = await pool().query<{
    id: string;
    run_id: string;
    business_id: string | null;
    business_name: string | null;
    kind: string;
    provider_ref: string;
    our_ref: string | null;
    state: string;
    resolution: string | null;
    detail: unknown;
    created_at: Date;
    resolved_at: Date | null;
  }>(
    `SELECT b.id::text AS id,
            b.run_id::text AS run_id,
            b.business_id::text AS business_id,
            biz.name AS business_name,
            b.kind,
            b.provider_ref,
            b.our_ref,
            b.state,
            b.resolution,
            b.detail,
            b.created_at,
            b.resolved_at
       FROM recon_breaks b
       LEFT JOIN businesses biz ON biz.id = b.business_id
      WHERE b.state IN ('open', 'investigating')
      ORDER BY b.id DESC`,
  );
  return rows.map((row) => ({
    id: row.id,
    runId: row.run_id,
    businessId: row.business_id,
    businessName: row.business_name,
    kind: row.kind,
    providerRef: row.provider_ref,
    ourRef: row.our_ref,
    state: row.state,
    resolution: row.resolution,
    detail: row.detail,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  }));
}

export async function resolveBreakByReplay(input: {
  providerRef: string;
  actorUserId: string | null;
}): Promise<{ ok: true; resolved: number } | { ok: false; reason: string }> {
  return tx(async (c) => {
    const updated = await c.query<{ id: string }>(
      `UPDATE recon_breaks
          SET state = 'resolved',
              resolution = 'replayed',
              resolved_at = now()
        WHERE provider_ref = $1
          AND state IN ('open', 'investigating')
          AND kind = 'missing_internally'
      RETURNING id::text AS id`,
      [input.providerRef],
    );
    if (updated.rowCount === 0) {
      return { ok: false, reason: "break_not_found" };
    }
    await c.query(
      `INSERT INTO audit_log (actor_user_id, business_id, action, label, detail)
       VALUES ($1, NULL, 'resolve_break_replayed', 'ops', $2)`,
      [
        input.actorUserId,
        JSON.stringify({
          providerRef: input.providerRef,
          resolvedIds: updated.rows.map((row) => row.id),
        }),
      ],
    );
    return { ok: true, resolved: updated.rows.length };
  });
}
