import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { BalanceBreakdown } from "../src/core/balances";
import { formatUsd } from "../src/core/money";
import { pool } from "../src/db/client";
import {
  type EventTrail,
  loadEventTrail,
  loadTimeline,
} from "../src/db/ops-read";

if (!process.env.DATABASE_URL && process.env.DATABASE_URL_UNPOOLED) {
  process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED;
}

const { values } = parseArgs({
  options: {
    since: { type: "string" },
    until: { type: "string" },
    business: { type: "string", multiple: true },
    out: { type: "string", default: "evidence/demo-run" },
    title: { type: "string", default: "Shiba: demo run evidence" },
    app: { type: "string", default: "https://shiba-bank.vercel.app" },
    mark: { type: "boolean", default: false },
  },
});

const MARK_FILE = ".progress/evidence-since";
if (values.mark) {
  mkdirSync(".progress", { recursive: true });
  const marked = new Date().toISOString();
  writeFileSync(MARK_FILE, marked);
  console.log(`evidence window starts at ${marked}`);
  process.exit(0);
}
const sinceText =
  values.since ??
  (existsSync(MARK_FILE) ? readFileSync(MARK_FILE, "utf8").trim() : undefined);
if (sinceText === undefined) {
  throw new Error(
    "usage: export-evidence --mark, then export-evidence [--since <ISO time>] [--until <ISO time>] [--business <id> ...] [--out dir]",
  );
}
const since = new Date(sinceText);
const until =
  values.until === undefined ? new Date("9999-01-01") : new Date(values.until);
if (Number.isNaN(since.getTime()) || Number.isNaN(until.getTime())) {
  throw new Error("--since and --until must be ISO times");
}
const databaseHost = new URL(process.env.DATABASE_URL ?? "").hostname;
console.log(`database host: ${databaseHost.split(".")[0]?.slice(0, 12)}…`);

type Delta = { recorded: bigint; available: bigint };

type Step = {
  at: Date;
  deliveryId: string;
  eventRow: string | null;
  providerEventId: string;
  provider: string;
  channel: string;
  eventType: string;
  amount: bigint | null;
  outcome: string;
  results: string[];
  balances: BalanceBreakdown | null;
  delta: Delta | null;
};

type Group = {
  key: string;
  businessId: string;
  businessName: string;
  isTest: boolean;
  title: string;
  finalResult: string;
  steps: Step[];
};

const EVENT_LABEL: Record<string, string> = {
  card_authorization: "Card authorisation",
  card_clearing: "Card settlement (clearing)",
  card_reversal: "Settled charge reversed",
  card_expiry: "Authorisation expired",
  credit_received: "Inbound ACH credit",
  pull_settled: "Funding pull settled",
  pull_returned: "Funding pull returned",
  outbound_submitted: "Outbound ACH submitted",
  outbound_settled: "Outbound ACH settled",
  outbound_returned: "Outbound ACH returned",
};

const OUTCOME_LABEL: Record<string, string> = {
  applied: "Applied",
  accepted: "Applied",
  duplicate: "Duplicate: ignored, nothing changed",
  parked: "Parked: arrived before its parent",
  stale: "Stale: older than the current state",
  conflict: "Conflict: same ID, different payload, rejected",
  dropped_by_fault: "Dropped by SIMULATED FAULT: never reached the ledger",
  declined: "Declined",
  rejected_signature: "Rejected: bad signature",
};

const PROVIDER_LABEL: Record<string, string> = {
  lithic: "Lithic sandbox",
  increase: "Increase sandbox",
  fake: "Scenario runner",
  test: "Test harness",
};

function isLive(provider: string): boolean {
  return provider === "lithic" || provider === "increase";
}

function usd(cents: bigint): string {
  return formatUsd(cents);
}

function signed(cents: bigint): string {
  return cents === 0n ? "±$0.00" : formatUsd(cents, { signed: true });
}

function stamp(at: Date): string {
  return `${at.toISOString().slice(0, 19).replace("T", " ")}Z`;
}

function payloadField(payload: unknown, name: string): string | null {
  if (typeof payload === "object" && payload !== null && name in payload) {
    const value = (payload as Record<string, unknown>)[name];
    return typeof value === "string" ? value : null;
  }
  return null;
}

function accountLabel(account: string): string {
  return account.replace(/:\d+$/, "");
}

function trailResults(trail: EventTrail): string[] {
  const results: string[] = [];
  if (
    trail.authorisation !== null &&
    trail.eventType === "card_authorization"
  ) {
    const auth = trail.authorisation;
    results.push(
      auth.decision === "approved"
        ? `Our authorisation decision: APPROVED ${usd(auth.amount)} on card •${auth.lastFour} (checked against our available balance)`
        : `Our authorisation decision: DECLINED ${usd(auth.amount)} (${auth.declineReason ?? "no reason"})`,
    );
  }
  for (const hold of trail.holds) {
    if (trail.eventType === "card_authorization") {
      results.push(`Hold placed: ${usd(hold.amount)} (${hold.source})`);
    }
    for (const event of hold.events.filter((e) => e.fromThisEvent)) {
      results.push(
        `Hold ${event.type}${event.amount === null ? "" : `: ${usd(event.amount)}`}`,
      );
    }
  }
  for (const step of trail.transferSteps) {
    results.push(
      `Transfer state: ${step.from ?? "new"} → ${step.to}${step.inferred ? " (inferred)" : ""}`,
    );
  }
  const providerAmount = payloadField(trail.payload, "amount");
  const deposits = trail.entries
    .flatMap((entry) => entry.lines)
    .filter((line) => line.account.startsWith("customer_deposits"));
  if (providerAmount !== null && deposits.length > 0) {
    const booked = deposits.reduce((sum, line) => sum + line.amount, 0n);
    if (booked !== BigInt(providerAmount)) {
      results.push(
        `Booked ${usd(booked)} but the provider says ${usd(BigInt(providerAmount))}: the SIMULATED FAULT skew; recon should flag an amount mismatch`,
      );
    }
  }
  for (const entry of trail.entries) {
    const lines = entry.lines
      .map(
        (line) =>
          `${line.direction === "debit" ? "Dr" : "Cr"} ${accountLabel(line.account)} ${usd(line.amount)}`,
      )
      .join(" / ");
    results.push(`Journal entry #${entry.entryId} ${entry.kind}: ${lines}`);
    for (const link of entry.links) {
      results.push(
        link.direction === "from"
          ? `Entry #${entry.entryId} ${link.kind} entry #${link.entryId} (${usd(link.amount)}); the original is kept`
          : `Entry #${link.entryId} ${link.kind} this entry (${usd(link.amount)})`,
      );
    }
  }
  return results;
}

type BusinessRow = { id: string; name: string; is_test: boolean };

async function businessesInWindow(): Promise<BusinessRow[]> {
  if (values.business !== undefined && values.business.length > 0) {
    const { rows } = await pool().query<BusinessRow>(
      "SELECT id::text AS id, name, is_test FROM businesses WHERE id = ANY($1::bigint[]) ORDER BY id",
      [values.business],
    );
    return rows;
  }
  const { rows } = await pool().query<BusinessRow>(
    `SELECT b.id::text AS id, b.name, b.is_test FROM businesses b
      WHERE EXISTS (SELECT 1 FROM provider_events e WHERE e.business_id = b.id
                      AND e.received_at >= $1 AND e.received_at < $2)
         OR EXISTS (SELECT 1 FROM webhook_deliveries d
                     WHERE d.received_at >= $1 AND d.received_at < $2
                       AND CASE WHEN d.outcome = 'dropped_by_fault' THEN d.detail::jsonb->>'businessId' END = b.id::text)
         OR (b.created_at >= $1 AND b.created_at < $2)
      ORDER BY b.id`,
    [since, until],
  );
  return rows;
}

type DroppedRow = {
  id: string;
  provider: string;
  event_id: string;
  received_at: Date;
  detail: string;
};

function inWindow(at: Date): boolean {
  return at.getTime() >= since.getTime() && at.getTime() < until.getTime();
}

async function groupsFor(business: BusinessRow): Promise<Group[]> {
  const timeline = await loadTimeline(business.id);
  if (timeline === null) {
    return [];
  }
  const trails = new Map<string, EventTrail>();
  const seen = new Set<string>();
  const groups = new Map<string, Group>();
  const groupOf = (key: string): Group => {
    const existing = groups.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const created: Group = {
      key,
      businessId: business.id,
      businessName: business.name,
      isTest: business.is_test,
      title: key,
      finalResult: "",
      steps: [],
    };
    groups.set(key, created);
    return created;
  };
  let previous: BalanceBreakdown | null = null;
  for (const row of timeline.rows) {
    const before = previous;
    previous = row.balances;
    if (!inWindow(row.at)) {
      continue;
    }
    let trail = trails.get(row.eventId);
    if (trail === undefined) {
      const loaded = await loadEventTrail(row.eventId);
      if (loaded === null) {
        continue;
      }
      trail = loaded;
      trails.set(row.eventId, trail);
    }
    const first = !seen.has(row.eventId);
    seen.add(row.eventId);
    const changed = row.outcome === "applied" || row.outcome === "stale";
    const amountText = payloadField(trail.payload, "amount");
    const key = row.parentKey ?? `event:${row.eventId}`;
    const results =
      first && changed
        ? trailResults(trail)
        : row.outcome === "duplicate"
          ? [
              "Stored once behind UNIQUE(provider, event_id); this delivery changed nothing",
            ]
          : row.outcome === "parked" && first
            ? [
                "Waits for its parent event, then its effects are applied with it",
              ]
            : ["No change"];
    groupOf(key).steps.push({
      at: row.at,
      deliveryId: row.deliveryId,
      eventRow: row.eventId,
      providerEventId: row.providerEventId,
      provider: trail.provider,
      channel:
        trail.deliveries.find((d) => d.deliveryId === row.deliveryId)
          ?.channel ?? "pipeline",
      eventType: row.eventType,
      amount: amountText === null ? null : BigInt(amountText),
      outcome: row.outcome,
      results,
      balances: row.balances,
      delta:
        before === null
          ? null
          : {
              recorded: row.balances.recorded - before.recorded,
              available: row.balances.available - before.available,
            },
    });
  }
  const dropped = await pool().query<DroppedRow>(
    `SELECT id::text AS id, provider, event_id, received_at, detail FROM webhook_deliveries
      WHERE outcome = 'dropped_by_fault' AND received_at >= $1 AND received_at < $2
        AND CASE WHEN outcome = 'dropped_by_fault' THEN detail::jsonb->>'businessId' END = $3 ORDER BY id`,
    [since, until, business.id],
  );
  for (const row of dropped.rows) {
    const detail = JSON.parse(row.detail) as {
      event?: { key?: string | null; type?: string; amount?: string };
    };
    const key = detail.event?.key ?? `dropped:${row.event_id}`;
    groupOf(key).steps.push({
      at: row.received_at,
      deliveryId: row.id,
      eventRow: null,
      providerEventId: row.event_id,
      provider: row.provider,
      channel: "webhook",
      eventType: detail.event?.type ?? "unknown",
      amount:
        detail.event?.amount === undefined ? null : BigInt(detail.event.amount),
      outcome: "dropped_by_fault",
      results: [
        "Nothing written: no event row, no hold change, no journal entry. Reconciliation should find it as Missing in our ledger",
      ],
      balances: null,
      delta: null,
    });
  }
  for (const group of groups.values()) {
    group.steps.sort(
      (a, b) =>
        a.at.getTime() - b.at.getTime() ||
        deliveryOrder(a.deliveryId) - deliveryOrder(b.deliveryId),
    );
    await describe(group, trails);
  }
  return [...groups.values()];
}

function deliveryOrder(deliveryId: string): number {
  return /^[0-9]+$/.test(deliveryId)
    ? Number(deliveryId)
    : Number.MAX_SAFE_INTEGER;
}

async function describe(
  group: Group,
  trails: Map<string, EventTrail>,
): Promise<void> {
  const firstStep = group.steps[0];
  const providerName = PROVIDER_LABEL[firstStep?.provider ?? ""] ?? "";
  if (group.key.startsWith("card:")) {
    const token = group.key.slice("card:".length);
    const auth = await pool().query<{
      amount: string;
      state: string;
      decision: string;
      last_four: string;
    }>(
      `SELECT a.amount::text AS amount, a.state, a.decision, c.last_four
         FROM card_authorizations a JOIN cards c ON c.id = a.card_id
        WHERE a.provider_auth_token = $1`,
      [token],
    );
    const row = auth.rows[0];
    const trail = [...trails.values()].find(
      (t) => payloadField(t.payload, "key") === group.key,
    );
    const merchant =
      trail === undefined
        ? null
        : payloadField(trail.payload, "merchantDescriptor");
    const settled = group.steps
      .filter((s) => s.eventType === "card_clearing" && s.outcome === "applied")
      .reduce((sum, s) => sum + (s.amount ?? 0n), 0n);
    const reversed = group.steps
      .filter((s) => s.eventType === "card_reversal" && s.outcome === "applied")
      .reduce((sum, s) => sum + (s.amount ?? 0n), 0n);
    group.title =
      row === undefined
        ? `Card activity ${token}`
        : `Card purchase: ${usd(BigInt(row.amount))} authorised${merchant === null ? "" : ` at ${merchant}`}, card •${row.last_four} (${providerName})`;
    group.finalResult =
      row === undefined
        ? "Authorisation not found"
        : `Authorisation ${row.decision}, now ${row.state}. Settled ${usd(settled)}, reversed ${usd(reversed)}, net charged ${usd(settled - reversed)}`;
    return;
  }
  if (group.key.startsWith("transfer:")) {
    const transferId = group.key.slice("transfer:".length);
    const transfer = await pool().query<{
      direction: string;
      amount: string;
      state: string;
      name: string;
    }>(
      `SELECT x.direction, x.amount::text AS amount, x.state, a.name
         FROM ach_transfers x JOIN external_accounts a ON a.id = x.external_account_id
        WHERE x.provider_transfer_id = $1`,
      [transferId],
    );
    const row = transfer.rows[0];
    group.title =
      row === undefined
        ? `ACH transfer ${transferId}`
        : `${row.direction === "outbound_payment" ? "Outbound ACH payment" : "Funding pull"}: ${usd(BigInt(row.amount))} ${row.direction === "outbound_payment" ? "to" : "from"} ${row.name} (${providerName}, ${transferId})`;
    group.finalResult =
      row === undefined ? "Transfer not found" : `Transfer is now ${row.state}`;
    return;
  }
  const label = EVENT_LABEL[firstStep?.eventType ?? ""] ?? "Event";
  group.title = `${label}${firstStep?.amount == null ? "" : `: ${usd(firstStep.amount)}`} (${providerName})`;
  group.finalResult =
    firstStep?.outcome === "applied"
      ? "Applied once"
      : (OUTCOME_LABEL[firstStep?.outcome ?? ""] ?? "");
}

type DeliveryLog = {
  id: string;
  received_at: Date;
  provider: string;
  channel: string;
  event_id: string | null;
  event_type: string | null;
  outcome: string;
  business_id: string | null;
  detail: string | null;
};

const deliveryLog = await pool().query<DeliveryLog>(
  `SELECT d.id::text AS id, d.received_at, d.provider, d.channel, d.event_id, e.event_type, d.outcome,
          COALESCE(e.business_id::text, CASE WHEN d.outcome = 'dropped_by_fault' THEN d.detail::jsonb->>'businessId' END) AS business_id,
          CASE WHEN d.outcome = 'dropped_by_fault' THEN 'payload kept for replay' ELSE d.detail END AS detail
     FROM webhook_deliveries d
     LEFT JOIN provider_events e ON e.provider = d.provider AND e.event_id = d.event_id
    WHERE d.received_at >= $1 AND d.received_at < $2
    ORDER BY d.received_at, d.id`,
  [since, until],
);

type ReconRun = {
  id: string;
  provider: string;
  started_at: Date;
  status: string;
  counts: unknown;
};
const reconRuns = await pool().query<ReconRun>(
  `SELECT id::text AS id, provider, started_at, status, counts FROM recon_runs
    WHERE started_at >= $1 AND started_at < $2 ORDER BY id`,
  [since, until],
);

type ReconBreak = {
  id: string;
  run_id: string;
  business_id: string | null;
  kind: string;
  provider_ref: string;
  our_ref: string | null;
  state: string;
  resolution: string | null;
  detail: unknown;
  created_at: Date;
  resolved_at: Date | null;
};
const reconBreaks = await pool().query<ReconBreak>(
  `SELECT id::text AS id, run_id::text AS run_id, business_id::text AS business_id, kind, provider_ref,
          our_ref, state, resolution, detail, created_at, resolved_at
     FROM recon_breaks
    WHERE (created_at >= $1 AND created_at < $2) OR (resolved_at >= $1 AND resolved_at < $2)
    ORDER BY id`,
  [since, until],
);

type AuditRow = {
  id: string;
  created_at: Date;
  action: string;
  label: string;
  business_id: string | null;
  detail: unknown;
};
const audit = await pool().query<AuditRow>(
  `SELECT id::text AS id, created_at, action, label, business_id::text AS business_id, detail
     FROM audit_log WHERE created_at >= $1 AND created_at < $2 ORDER BY id`,
  [since, until],
);

type IdempotencyRow = {
  scope: string;
  key: string;
  business_id: string;
  response_status: number;
  created_at: Date;
};
const idempotency = await pool().query<IdempotencyRow>(
  `SELECT scope, key, business_id::text AS business_id, response_status, created_at
     FROM idempotency_keys WHERE created_at >= $1 AND created_at < $2 ORDER BY id`,
  [since, until],
);

const businesses = await businessesInWindow();
const allGroups: Group[] = [];
for (const business of businesses) {
  allGroups.push(...(await groupsFor(business)));
}
allGroups.sort(
  (a, b) => (a.steps[0]?.at.getTime() ?? 0) - (b.steps[0]?.at.getTime() ?? 0),
);

const finalBalances = new Map<string, BalanceBreakdown>();
for (const business of businesses) {
  const timeline = await loadTimeline(business.id);
  const last = timeline?.rows.at(-1);
  if (last !== undefined) {
    finalBalances.set(business.id, last.balances);
  }
}

const RECON_KIND: Record<string, string> = {
  missing_internally: "Missing in our ledger",
  missing_externally: "Missing at the provider",
  amount_mismatch: "Amount mismatch",
};

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function badge(provider: string): string {
  return isLive(provider)
    ? `<span class="badge live">LIVE · ${esc(PROVIDER_LABEL[provider] ?? provider)}</span>`
    : `<span class="badge sim">SIMULATED · ${esc(PROVIDER_LABEL[provider] ?? provider)}</span>`;
}

function outcomeChip(outcome: string): string {
  const tone =
    outcome === "applied" || outcome === "accepted"
      ? "ok"
      : outcome === "duplicate" || outcome === "parked" || outcome === "stale"
        ? "info"
        : "bad";
  return `<span class="chip ${tone}">${esc(OUTCOME_LABEL[outcome] ?? outcome)}</span>`;
}

function deltaText(delta: Delta | null): string {
  if (delta === null) {
    return "";
  }
  return `<div class="delta">Recorded ${esc(signed(delta.recorded))} · Available ${esc(signed(delta.available))}</div>`;
}

function balancesCell(balances: BalanceBreakdown | null): string {
  if (balances === null) {
    return `<span class="muted">unchanged</span>`;
  }
  return `<div><b>${esc(usd(balances.available))}</b> available</div><div class="muted">${esc(usd(balances.recorded))} recorded · holds ${esc(usd(balances.cardHolds + balances.outboundHolds))}${balances.notYetAvailable > 0n ? ` · arriving ${esc(usd(balances.notYetAvailable))}` : ""}</div>`;
}

function renderGroup(group: Group, index: number): string {
  const rows = group.steps
    .map(
      (step, n) => `<tr>
  <td class="num">${n + 1}</td>
  <td class="mono time">${esc(stamp(step.at))}</td>
  <td><div><b>${esc(EVENT_LABEL[step.eventType] ?? step.eventType)}</b>${step.amount === null ? "" : ` ${esc(usd(step.amount))}`}</div><div>${badge(step.provider)} <span class="muted">${esc(step.channel)}</span></div><div class="mono small">${esc(step.providerEventId)}</div></td>
  <td>${outcomeChip(step.outcome)}</td>
  <td><ul>${step.results.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></td>
  <td>${balancesCell(step.balances)}${deltaText(step.delta)}</td>
</tr>`,
    )
    .join("\n");
  return `<section class="group" id="tx-${index + 1}">
  <h3><span class="idx">T${index + 1}</span> ${esc(group.title)}</h3>
  <p class="meta">Business: <b>${esc(group.businessName)}</b> (#${esc(group.businessId)}${group.isTest ? ", test business" : ", live sandbox business"}) · Key <span class="mono">${esc(group.key)}</span></p>
  <p class="final">Result: ${esc(group.finalResult)}</p>
  <table>
    <thead><tr><th>#</th><th>Time (UTC)</th><th>What happened</th><th>Our decision</th><th>What it did</th><th>Balance after</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</section>`;
}

function summaryTable(): string {
  const rows = allGroups
    .map(
      (group, index) => `<tr>
  <td><a href="#tx-${index + 1}">T${index + 1}</a></td>
  <td>${esc(group.businessName)}</td>
  <td>${esc(group.title)}</td>
  <td>${group.steps.map((s) => `<div>${esc(EVENT_LABEL[s.eventType] ?? s.eventType)}${s.amount === null ? "" : ` ${esc(usd(s.amount))}`} → ${outcomeChip(s.outcome)}</div>`).join("")}</td>
  <td>${esc(group.finalResult)}</td>
</tr>`,
    )
    .join("\n");
  return `<table class="summary">
  <thead><tr><th></th><th>Business</th><th>Transaction</th><th>Steps → outcome</th><th>Result</th></tr></thead>
  <tbody>${rows}</tbody>
</table>`;
}

function balancesTable(): string {
  return `<table>
  <thead><tr><th>Business</th><th>Type</th><th>Recorded</th><th>Card holds</th><th>Outbound holds</th><th>Arriving</th><th>Available</th></tr></thead>
  <tbody>${businesses
    .map((business) => {
      const b = finalBalances.get(business.id);
      return `<tr><td>${esc(business.name)} <span class="muted">#${esc(business.id)}</span></td><td>${business.is_test ? "Test (scenario runner)" : "Live sandbox"}</td>${
        b === undefined
          ? `<td colspan="5" class="muted">no activity</td>`
          : `<td>${esc(usd(b.recorded))}</td><td>${esc(usd(b.cardHolds))}</td><td>${esc(usd(b.outboundHolds))}</td><td>${esc(usd(b.notYetAvailable))}</td><td><b>${esc(usd(b.available))}</b></td>`
      }</tr>`;
    })
    .join("\n")}</tbody>
</table>`;
}

function compactJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    typeof v === "bigint" ? v.toString() : v,
  );
}

function reconSection(): string {
  const runs = reconRuns.rows
    .map(
      (run) =>
        `<tr><td class="mono time">${esc(stamp(run.started_at))}</td><td>#${esc(run.id)}</td><td>${esc(run.provider)}</td><td>${esc(run.status)}</td><td class="mono small">${esc(compactJson(run.counts))}</td></tr>`,
    )
    .join("\n");
  const breaks = reconBreaks.rows
    .map(
      (row) =>
        `<tr><td class="mono time">${esc(stamp(row.created_at))}</td><td><b>${esc(RECON_KIND[row.kind] ?? row.kind)}</b></td><td>${esc(row.business_id ?? "")}</td><td class="mono small">${esc(row.provider_ref)}</td><td class="mono small">${esc(row.our_ref ?? "Unmatched")}</td><td>${row.state === "resolved" ? `<span class="chip ok">Resolved: ${esc(row.resolution ?? "")}</span><div class="muted mono small">${esc(row.resolved_at === null ? "" : stamp(row.resolved_at))}</div>` : `<span class="chip bad">${esc(row.state)}</span>`}</td><td class="mono small">${esc(compactJson(row.detail))}</td></tr>`,
    )
    .join("\n");
  return `<h3>Recon runs</h3>
${reconRuns.rows.length === 0 ? `<p class="muted">No recon run in this window.</p>` : `<table><thead><tr><th>Started (UTC)</th><th>Run</th><th>Providers</th><th>Status</th><th>Counts</th></tr></thead><tbody>${runs}</tbody></table>`}
<h3>Breaks found and how they ended</h3>
${reconBreaks.rows.length === 0 ? `<p class="muted">No break opened or resolved in this window.</p>` : `<table><thead><tr><th>Found (UTC)</th><th>Kind</th><th>Business</th><th>Provider record</th><th>Our record</th><th>State</th><th>Detail</th></tr></thead><tbody>${breaks}</tbody></table>`}`;
}

function auditSection(): string {
  if (audit.rows.length === 0 && idempotency.rows.length === 0) {
    return `<p class="muted">No operator action recorded in this window.</p>`;
  }
  const rows = audit.rows
    .map(
      (row) =>
        `<tr><td class="mono time">${esc(stamp(row.created_at))}</td><td><b>${esc(row.action)}</b></td><td>${esc(row.label)}</td><td>${esc(row.business_id ?? "")}</td><td class="mono small">${esc(compactJson(row.detail))}</td></tr>`,
    )
    .join("\n");
  const keys = idempotency.rows
    .map(
      (row) =>
        `<tr><td class="mono time">${esc(stamp(row.created_at))}</td><td><b>idempotency key stored</b></td><td>${esc(row.scope)}</td><td>${esc(row.business_id)}</td><td class="mono small">key ${esc(row.key)} → HTTP ${row.response_status}; a repeat with this key returns this stored response</td></tr>`,
    )
    .join("\n");
  return `<table><thead><tr><th>Time (UTC)</th><th>Action</th><th>Label</th><th>Business</th><th>Detail</th></tr></thead><tbody>${rows}${keys}</tbody></table>`;
}

function rawLog(): string {
  const rows = deliveryLog.rows
    .map(
      (row) =>
        `<tr><td class="mono">${esc(row.id)}</td><td class="mono time">${esc(stamp(row.received_at))}</td><td>${badge(row.provider)}</td><td>${esc(row.channel)}</td><td>${esc(row.event_type === null ? "" : (EVENT_LABEL[row.event_type] ?? row.event_type))}</td><td class="mono small">${esc(row.event_id ?? "")}</td><td>${outcomeChip(row.outcome)}</td><td>${esc(row.business_id ?? "")}</td><td class="mono small">${esc((row.detail ?? "").slice(0, 160))}</td></tr>`,
    )
    .join("\n");
  return `<table class="log"><thead><tr><th>Delivery</th><th>Received (UTC)</th><th>Provider</th><th>Channel</th><th>Event</th><th>Provider event ID</th><th>Outcome</th><th>Business</th><th>Detail</th></tr></thead><tbody>${rows}</tbody></table>`;
}

const stepCount = allGroups.reduce((n, g) => n + g.steps.length, 0);
const liveSteps = allGroups.reduce(
  (n, g) => n + g.steps.filter((s) => isLive(s.provider)).length,
  0,
);
const duplicates = allGroups.reduce(
  (n, g) => n + g.steps.filter((s) => s.outcome === "duplicate").length,
  0,
);
const generatedAt = new Date();

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(values.title)}</title>
<style>
:root { --ink:#1d1b18; --muted:#6b665e; --line:#e6e1d8; --bg:#fbf8f3; --card:#fff; --ok:#1f7a4d; --okbg:#e6f4ec; --bad:#a3322a; --badbg:#fbe9e7; --info:#6a4c00; --infobg:#fdf3d8; --live:#0b5cad; --livebg:#e5f0fb; --sim:#7a3fa0; --simbg:#f3e9fa; }
* { box-sizing:border-box; }
body { margin:0; font:15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; color:var(--ink); background:var(--bg); }
main { max-width:1280px; margin:0 auto; padding:32px 24px 80px; }
h1 { font-size:28px; margin:0 0 4px; } h2 { font-size:21px; margin:40px 0 12px; padding-top:8px; border-top:2px solid var(--line); } h3 { font-size:17px; margin:20px 0 6px; }
p { margin:6px 0; } .muted { color:var(--muted); } .small { font-size:12px; } .mono { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12.5px; word-break:break-all; }
nav a { margin-right:14px; } a { color:var(--live); }
.kpis { display:flex; gap:12px; flex-wrap:wrap; margin:18px 0; } .kpi { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:12px 16px; min-width:150px; } .kpi b { display:block; font-size:22px; }
table { width:100%; border-collapse:collapse; background:var(--card); border:1px solid var(--line); border-radius:10px; overflow:hidden; margin:8px 0 16px; }
th, td { text-align:left; vertical-align:top; padding:8px 10px; border-bottom:1px solid var(--line); } th { background:#f4efe6; font-size:12.5px; text-transform:uppercase; letter-spacing:.03em; color:var(--muted); }
td.num { color:var(--muted); width:28px; } ul { margin:0; padding-left:18px; } li { margin:2px 0; }
.badge, .chip { display:inline-block; font-size:11.5px; font-weight:600; padding:2px 8px; border-radius:999px; white-space:nowrap; }
.badge.live { color:var(--live); background:var(--livebg); } .badge.sim { color:var(--sim); background:var(--simbg); }
.chip.ok { color:var(--ok); background:var(--okbg); } .chip.bad { color:var(--bad); background:var(--badbg); } .chip.info { color:var(--info); background:var(--infobg); }
.group { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px 18px 4px; margin:18px 0; }
.group table { border:none; } .group h3 { margin-top:0; } .idx { display:inline-block; background:var(--ink); color:#fff; border-radius:6px; padding:0 8px; margin-right:6px; font-size:14px; }
.meta { color:var(--muted); font-size:13px; } .final { font-weight:600; } .delta { font-size:12.5px; color:var(--muted); margin-top:4px; }
.time { white-space:nowrap; word-break:normal; } .legend td:first-child { white-space:nowrap; } table.log td { font-size:13px; }
</style>
</head>
<body>
<main>
<h1>${esc(values.title)}</h1>
<p class="muted">Exported from the Shiba ${databaseHost === "localhost" || databaseHost === "127.0.0.1" ? "local rehearsal" : "production"} database at ${esc(stamp(generatedAt))}. Window: ${esc(stamp(since))} → ${values.until === undefined ? esc(stamp(generatedAt)) : esc(stamp(until))}. App: <a href="${esc(values.app)}">${esc(values.app)}</a>. Read-only snapshot; sandbox data only, card numbers masked.</p>
<nav><a href="#summary">Summary</a><a href="#transactions">Transactions</a><a href="#recon">Reconciliation</a><a href="#actions">Operator actions</a><a href="#log">Raw delivery log</a><a href="#legend">How to read this</a><a href="evidence.json">evidence.json</a></nav>
<div class="kpis">
<div class="kpi"><b>${allGroups.length}</b>transactions</div>
<div class="kpi"><b>${stepCount}</b>provider events and deliveries</div>
<div class="kpi"><b>${liveSteps}</b>from the live Lithic / Increase sandboxes</div>
<div class="kpi"><b>${duplicates}</b>duplicates ignored</div>
<div class="kpi"><b>${reconBreaks.rows.length}</b>recon breaks</div>
</div>

<h2 id="summary">Summary: which transaction led to which result</h2>
${summaryTable()}
<h3>Balances at the end of the run</h3>
${balancesTable()}

<h2 id="transactions">Transactions, step by step</h2>
<p class="muted">Each transaction groups every provider event that shares one card authorisation or one ACH transfer. Each row is one delivery: what arrived, what we decided, what we wrote, and the balances right after it.</p>
${allGroups.map(renderGroup).join("\n")}

<h2 id="recon">Reconciliation</h2>
${reconSection()}

<h2 id="actions">Operator actions (audit log)</h2>
${auditSection()}

<h2 id="log">Raw delivery log</h2>
<p class="muted">Every row of <span class="mono">webhook_deliveries</span> in the window, in arrival order, including ASA authorisation requests and rejected deliveries.</p>
${rawLog()}

<h2 id="legend">How to read this</h2>
<table class="legend"><tbody>
<tr><td>${badge("lithic")} ${badge("increase")}</td><td>A real call to the provider sandbox; its effect came back as a signed webhook, an ASA request or the provider's list API.</td></tr>
<tr><td>${badge("fake")}</td><td>The ops scenario runner standing in for the provider on a test business (test clock, fault switches). Labelled SIMULATED in the app too.</td></tr>
<tr><td>${outcomeChip("applied")}</td><td>The event was stored once and its effects (holds, journal entries, transfer state) were written.</td></tr>
<tr><td>${outcomeChip("duplicate")}</td><td>Same provider event ID delivered again. UNIQUE(provider, event_id) means it is logged and ignored.</td></tr>
<tr><td>${outcomeChip("dropped_by_fault")}</td><td>The "Drop next webhook" switch threw this delivery away on purpose, so recon has something to find.</td></tr>
<tr><td>Recorded / Available</td><td>Recorded = sum of journal lines on the business's deposit account. Available = Recorded − card holds − payments in progress − arriving funds.</td></tr>
<tr><td>Dr / Cr</td><td>Debit / credit on our double-entry ledger. A debit to customer_deposits takes money from the business; a credit gives it.</td></tr>
</tbody></table>
</main>
</body>
</html>
`;

const json = {
  generatedAt,
  window: { since, until: values.until === undefined ? null : until },
  businesses: businesses.map((b) => ({
    ...b,
    finalBalances: finalBalances.get(b.id) ?? null,
  })),
  transactions: allGroups,
  recon: { runs: reconRuns.rows, breaks: reconBreaks.rows },
  auditLog: audit.rows,
  idempotencyKeys: idempotency.rows,
  deliveries: deliveryLog.rows,
};

mkdirSync(values.out, { recursive: true });
writeFileSync(join(values.out, "index.html"), html);
writeFileSync(
  join(values.out, "evidence.json"),
  JSON.stringify(
    json,
    (_k, v) => (typeof v === "bigint" ? v.toString() : v),
    2,
  ),
);
console.log(
  `wrote ${values.out}/index.html: ${businesses.length} businesses, ${allGroups.length} transactions, ${stepCount} steps, ${deliveryLog.rows.length} deliveries, ${reconBreaks.rows.length} breaks`,
);
await pool().end();
