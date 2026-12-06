import type { NormalisedEvent } from "@/core/events";
import {
  type ClassifiedBreak,
  classify,
  creditKey,
  type OurRecord,
  ourRecordKey,
  type ProviderRecord,
  RECON_PROVIDERS,
  type ReconProvider,
  type RunStatus,
  reconProviderOf,
  runStatus,
  stepOf,
} from "@/core/recon";
import {
  type FetchOutcome,
  fetchIncreaseRecords,
  type IncreaseAccountScope,
  increaseCreditRecordId,
} from "@/providers/increase/recon-records";
import {
  fetchLithicRecords,
  type LithicCardScope,
} from "@/providers/lithic/recon-records";
import { pool, tx } from "./client";
import { decodeEvent } from "./event-codec";
import { loadFakeProviderRecords } from "./fake-provider";

export type ReconSources = {
  increase: (
    accounts: readonly IncreaseAccountScope[],
  ) => Promise<FetchOutcome>;
  lithic: (cards: readonly LithicCardScope[]) => Promise<FetchOutcome>;
  fake: () => Promise<FetchOutcome>;
  increaseCreditRecordId: (eventId: string) => Promise<string | null>;
};

async function fakeOutcome(): Promise<FetchOutcome> {
  try {
    const records = await loadFakeProviderRecords();
    return { ok: true, records, fetched: records.length };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "fake_read_failed",
    };
  }
}

export const LIVE_SOURCES: ReconSources = {
  increase: (accounts) => fetchIncreaseRecords(accounts),
  lithic: (cards) => fetchLithicRecords(cards),
  fake: fakeOutcome,
  increaseCreditRecordId: (eventId) => increaseCreditRecordId(eventId),
};

export type ProviderSummary = {
  status: "ok" | "failed";
  scope: number;
  fetched: number;
  records: number;
  reason?: string;
};

export type ReconRunResult = {
  runId: string;
  status: RunStatus;
  breaks: ClassifiedBreak[];
  counts: {
    providers: Record<ReconProvider, ProviderSummary>;
    ourRecords: number;
    breaksFound: number;
    breaksNew: number;
  };
};

export async function loadReconScope(): Promise<{
  increase: IncreaseAccountScope[];
  lithic: LithicCardScope[];
}> {
  const accounts = await pool().query<{
    account_id: string;
    business_id: string;
  }>(
    `SELECT DISTINCT provider_ref AS account_id, business_id::text AS business_id
       FROM external_accounts
      WHERE kind = 'funding_account' AND provider_ref IS NOT NULL
      ORDER BY 1`,
  );
  const cards = await pool().query<{ card_token: string; business_id: string }>(
    `SELECT provider_token AS card_token, business_id::text AS business_id
       FROM cards
      WHERE provider = 'lithic'
      ORDER BY id`,
  );
  return {
    increase: accounts.rows.map((row) => ({
      accountId: row.account_id,
      businessId: row.business_id,
    })),
    lithic: cards.rows.map((row) => ({
      cardToken: row.card_token,
      businessId: row.business_id,
    })),
  };
}

type AppliedRow = {
  provider: string;
  event_id: string;
  entry_id: string;
  business_id: string | null;
  payload: unknown;
  journal_amount: string;
};

const MONEY_KINDS = `(
  'card_settlement','card_reversal',
  'ach_credit_in','ach_pull_settled','ach_pull_returned',
  'ach_out_submitted','ach_out_returned'
)`;

type LoadedOurRecord = {
  provider: ReconProvider;
  eventId: string;
  event: NormalisedEvent;
  record: Omit<OurRecord, "key"> & { key: string | null };
};

async function loadOurRecords(): Promise<LoadedOurRecord[]> {
  const { rows } = await pool().query<AppliedRow>(
    `SELECT p.provider,
            p.event_id,
            e.id::text AS entry_id,
            p.business_id::text AS business_id,
            p.payload,
            (SELECT COALESCE(sum(l.amount), 0)::text
               FROM journal_lines l
              WHERE l.entry_id = e.id AND l.direction = 'debit') AS journal_amount
       FROM provider_events p
       JOIN journal_entries e ON e.source_event_id = p.id
      WHERE p.status = 'applied'
        AND e.kind IN ${MONEY_KINDS}
      ORDER BY e.id`,
  );
  return rows.flatMap((row) => {
    const provider = reconProviderOf(row.provider);
    const amount = BigInt(row.journal_amount);
    if (provider === null || amount === 0n) {
      return [];
    }
    const event = decodeEvent(row.payload);
    const step = stepOf(event);
    if (step === null) {
      return [];
    }
    const keyed = ourRecordKey(provider, row.event_id, event);
    return [
      {
        provider,
        eventId: row.event_id,
        event,
        record: {
          provider,
          key: keyed?.key ?? null,
          direction: step.direction,
          amountCents: amount,
          businessId: row.business_id,
          entryId: row.entry_id,
        },
      },
    ];
  });
}

async function keyOurRecords(
  loaded: readonly LoadedOurRecord[],
  completed: ReadonlySet<ReconProvider>,
  sources: ReconSources,
): Promise<{ records: OurRecord[]; unkeyed: number }> {
  const records: OurRecord[] = [];
  let unkeyed = 0;
  for (const item of loaded) {
    if (!completed.has(item.provider)) {
      continue;
    }
    if (item.record.key !== null) {
      records.push({ ...item.record, key: item.record.key });
      continue;
    }
    const recordId =
      item.provider === "increase" && item.event.type === "credit_received"
        ? await sources.increaseCreditRecordId(item.eventId)
        : null;
    if (recordId === null) {
      unkeyed += 1;
      continue;
    }
    records.push({ ...item.record, key: creditKey("increase", recordId) });
  }
  return { records, unkeyed };
}

type DroppedRow = { provider: string; event_id: string; detail: string };

function droppedEvent(detail: string): NormalisedEvent | null {
  try {
    const parsed: unknown = JSON.parse(detail);
    if (typeof parsed !== "object" || parsed === null || !("event" in parsed)) {
      return null;
    }
    return decodeEvent(parsed.event);
  } catch {
    return null;
  }
}

export async function droppedDeliveryKeys(): Promise<Map<string, string>> {
  const { rows } = await pool().query<DroppedRow>(
    `SELECT d.provider, d.event_id, d.detail
       FROM webhook_deliveries d
      WHERE d.outcome = 'dropped_by_fault'
        AND d.event_id IS NOT NULL
        AND d.detail IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM provider_events p
           WHERE p.provider = d.provider
             AND p.event_id = d.event_id
             AND p.status = 'applied'
        )
      ORDER BY d.id`,
  );
  const byKey = new Map<string, string>();
  for (const row of rows) {
    const provider = reconProviderOf(row.provider);
    const event = droppedEvent(row.detail);
    if (provider === null || event === null) {
      continue;
    }
    const keyed = ourRecordKey(provider, row.event_id, event);
    if (keyed !== null) {
      byKey.set(keyed.key, row.event_id);
    }
  }
  return byKey;
}

function summary(
  outcome: FetchOutcome,
  scope: number,
): ProviderSummary & { records: number } {
  return outcome.ok
    ? {
        status: "ok",
        scope,
        fetched: outcome.fetched,
        records: outcome.records.length,
      }
    : {
        status: "failed",
        scope,
        fetched: 0,
        records: 0,
        reason: outcome.reason,
      };
}

export async function runRecon(
  sources: ReconSources = LIVE_SOURCES,
): Promise<ReconRunResult> {
  const scope = await loadReconScope();
  const outcomes: Record<ReconProvider, FetchOutcome> = {
    increase: await sources.increase(scope.increase),
    lithic: await sources.lithic(scope.lithic),
    fake: await sources.fake(),
  };
  const scopeSize: Record<ReconProvider, number> = {
    increase: scope.increase.length,
    lithic: scope.lithic.length,
    fake: 1,
  };
  const completed = new Set(
    RECON_PROVIDERS.filter((provider) => outcomes[provider].ok),
  );
  const providerRows: ProviderRecord[] = RECON_PROVIDERS.flatMap((provider) => {
    const outcome = outcomes[provider];
    return outcome.ok ? outcome.records : [];
  });
  const ours = await keyOurRecords(await loadOurRecords(), completed, sources);
  const dropped = await droppedDeliveryKeys();
  const breaks = classify(providerRows, ours.records, completed).map((item) => {
    const droppedEventId =
      item.kind === "missing_internally"
        ? dropped.get(item.providerRef)
        : undefined;
    return droppedEventId === undefined
      ? item
      : { ...item, detail: { ...item.detail, droppedEventId } };
  });
  const status = runStatus(RECON_PROVIDERS, completed);
  const providers = {
    increase: summary(outcomes.increase, scopeSize.increase),
    lithic: summary(outcomes.lithic, scopeSize.lithic),
    fake: summary(outcomes.fake, scopeSize.fake),
  };
  return tx(async (c) => {
    const run = await c.query<{ id: string }>(
      `INSERT INTO recon_runs (provider, status, finished_at, counts)
       VALUES ('all', $1, now(), '{}'::jsonb) RETURNING id::text AS id`,
      [status],
    );
    const runId = run.rows[0]?.id ?? "";
    let breaksNew = 0;
    for (const item of breaks) {
      const inserted = await c.query(
        `INSERT INTO recon_breaks
           (run_id, business_id, kind, provider_ref, our_ref, state, detail)
         VALUES ($1, $2, $3, $4, $5, 'open', $6)
         ON CONFLICT (provider_ref, kind) WHERE state IN ('open', 'investigating')
         DO NOTHING`,
        [
          runId,
          item.businessId,
          item.kind,
          item.providerRef,
          item.ourRef,
          JSON.stringify({ provider: item.provider, ...item.detail }),
        ],
      );
      breaksNew += inserted.rowCount ?? 0;
    }
    const counts = {
      providers,
      ourRecords: ours.records.length,
      unkeyedOurRecords: ours.unkeyed,
      breaksFound: breaks.length,
      breaksNew,
    };
    await c.query(`UPDATE recon_runs SET counts = $2 WHERE id = $1`, [
      runId,
      JSON.stringify(counts),
    ]);
    return {
      runId,
      status,
      breaks,
      counts: {
        providers,
        ourRecords: ours.records.length,
        breaksFound: breaks.length,
        breaksNew,
      },
    };
  });
}

export type LatestRun = {
  id: string;
  status: string;
  finishedAt: Date | null;
  failedProviders: { provider: string; reason: string }[];
};

function failedProvidersOf(
  counts: unknown,
): { provider: string; reason: string }[] {
  if (
    typeof counts !== "object" ||
    counts === null ||
    !("providers" in counts) ||
    typeof counts.providers !== "object" ||
    counts.providers === null
  ) {
    return [];
  }
  return Object.entries(counts.providers).flatMap(([provider, value]) => {
    if (
      typeof value !== "object" ||
      value === null ||
      !("status" in value) ||
      value.status !== "failed"
    ) {
      return [];
    }
    const reason =
      "reason" in value && typeof value.reason === "string"
        ? value.reason
        : "unknown";
    return [{ provider, reason }];
  });
}

export async function latestReconRun(): Promise<LatestRun | null> {
  const { rows } = await pool().query<{
    id: string;
    status: string;
    finished_at: Date | null;
    counts: unknown;
  }>(
    `SELECT id::text AS id, status, finished_at, counts
       FROM recon_runs r
      ORDER BY r.id DESC
      LIMIT 1`,
  );
  const row = rows[0];
  return row === undefined
    ? null
    : {
        id: row.id,
        status: row.status,
        finishedAt: row.finished_at,
        failedProviders: failedProvidersOf(row.counts),
      };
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
  replayEventId: string | null;
};

function replayEventIdOf(
  kind: string,
  providerRef: string,
  detail: unknown,
): string | null {
  if (kind !== "missing_internally") {
    return null;
  }
  if (
    typeof detail === "object" &&
    detail !== null &&
    "droppedEventId" in detail &&
    typeof detail.droppedEventId === "string"
  ) {
    return detail.droppedEventId;
  }
  return providerRef.includes(":") ? null : providerRef;
}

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
    replayEventId: replayEventIdOf(row.kind, row.provider_ref, row.detail),
  }));
}

export async function resolveBreakByReplay(input: {
  providerRefs: readonly string[];
  actorUserId: string | null;
}): Promise<{ ok: true; resolved: number } | { ok: false; reason: string }> {
  return tx(async (c) => {
    const updated = await c.query<{ id: string; provider_ref: string }>(
      `UPDATE recon_breaks
          SET state = 'resolved',
              resolution = 'replayed',
              resolved_at = now()
        WHERE provider_ref = ANY($1::text[])
          AND state IN ('open', 'investigating')
          AND kind = 'missing_internally'
      RETURNING id::text AS id, provider_ref`,
      [input.providerRefs],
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
          providerRefs: updated.rows.map((row) => row.provider_ref),
          resolvedIds: updated.rows.map((row) => row.id),
        }),
      ],
    );
    return { ok: true, resolved: updated.rows.length };
  });
}
