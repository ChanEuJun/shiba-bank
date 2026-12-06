import { requireRole } from "@/auth/session";
import { latestReconRun, listOpenBreaks } from "@/db/recon";
import {
  Cell,
  EmptyRow,
  formatInstant,
  Mono,
  Table,
} from "../../_components/ops-ui";
import {
  BUTTON_PRIMARY,
  KpiStrip,
  KpiTile,
  Notice,
  PageHeader,
  StatusChip,
  type Tone,
} from "../../_components/ui";
import { replayBreakAction, runReconAction } from "./actions";

const KIND_WORDS: Record<string, { label: string; tone: Tone }> = {
  missing_internally: { label: "Missing in our ledger", tone: "problem" },
  missing_externally: { label: "Missing at provider", tone: "problem" },
  amount_mismatch: { label: "Amount mismatch", tone: "held" },
};

const STATE_WORDS: Record<string, { label: string; tone: Tone }> = {
  open: { label: "Open", tone: "problem" },
  investigating: { label: "Investigating", tone: "held" },
};

function Words({
  map,
  value,
}: {
  map: Record<string, { label: string; tone: Tone }>;
  value: string;
}) {
  const known = map[value];
  return (
    <StatusChip tone={known?.tone ?? "neutral"} data={value}>
      {known?.label ?? value.replaceAll("_", " ")}
    </StatusChip>
  );
}

const RUN_WORDS: Record<string, string> = {
  complete: "Complete",
  partial: "Partial",
  failed: "Failed",
};

const HEAD = [
  "Opened",
  "Kind",
  "Business",
  "Provider ref",
  "Our ref",
  "State",
  "Action",
] as const;

export default async function BreaksQueue({
  searchParams,
}: PageProps<"/ops/breaks">) {
  await requireRole("ops");
  const query = await searchParams;
  const message = typeof query.message === "string" ? query.message : null;
  const error = typeof query.error === "string" ? query.error : null;
  const rows = await listOpenBreaks();
  const run = await latestReconRun();
  const count = (kind: string) =>
    rows.filter((row) => row.kind === kind).length;
  return (
    <>
      <PageHeader
        title="Reconciliation"
        subtitle="Provider records, fetched from Increase, Lithic and the fake provider, compared with what we applied. A break stays open until it is replayed or explained."
        actions={
          <form action={runReconAction}>
            <button type="submit" className={BUTTON_PRIMARY}>
              Run recon now
            </button>
          </form>
        }
      />
      {message !== null || error !== null ? (
        <div className="mb-4 flex flex-col gap-2">
          {message !== null ? (
            <Notice tone="done">{message.replaceAll("_", " ")}</Notice>
          ) : null}
          {error !== null ? (
            <Notice tone="problem">{error.replaceAll("_", " ")}</Notice>
          ) : null}
        </div>
      ) : null}
      {run !== null && run.failedProviders.length > 0 ? (
        <div className="mb-4">
          <Notice tone="problem">
            Last run {RUN_WORDS[run.status] ?? run.status}: could not read{" "}
            {run.failedProviders
              .map((item) => `${item.provider} (${item.reason})`)
              .join(", ")}
            . No breaks were raised for{" "}
            {run.failedProviders.length === 1
              ? "that provider"
              : "those providers"}
            .
          </Notice>
        </div>
      ) : null}
      <KpiStrip>
        <KpiTile
          label="Last run"
          value={run === null ? "Never" : (RUN_WORDS[run.status] ?? run.status)}
          sub={run?.finishedAt ? formatInstant(run.finishedAt) : undefined}
          tone={
            run === null
              ? "neutral"
              : run.status === "complete"
                ? "done"
                : "problem"
          }
        />
        <KpiTile
          label="Unresolved breaks"
          value={rows.length}
          tone={rows.length > 0 ? "problem" : "done"}
        />
        <KpiTile
          label="Missing in our ledger"
          value={count("missing_internally")}
          sub="Replay the provider event"
          tone={count("missing_internally") > 0 ? "problem" : "neutral"}
        />
        <KpiTile
          label="Missing at provider"
          value={count("missing_externally")}
          sub="In our ledger, not at the provider"
          tone={count("missing_externally") > 0 ? "problem" : "neutral"}
        />
        <KpiTile
          label="Amount mismatch"
          value={count("amount_mismatch")}
          sub="No replay; stays open"
          tone={count("amount_mismatch") > 0 ? "held" : "neutral"}
        />
      </KpiStrip>
      <Table caption="Open and investigating breaks" head={HEAD}>
        {rows.length === 0 ? (
          <EmptyRow span={HEAD.length}>
            No open breaks. Every provider record matches an applied entry.
          </EmptyRow>
        ) : (
          rows.map((row) => (
            <tr key={row.id} className="hover:bg-surface-muted">
              <Cell>
                <span className="whitespace-nowrap">
                  {formatInstant(row.createdAt)}
                </span>
              </Cell>
              <Cell>
                <Words map={KIND_WORDS} value={row.kind} />
              </Cell>
              <Cell>
                {row.businessId === null ? (
                  <span className="text-ink-subtle">Unmatched</span>
                ) : (
                  <a
                    className="text-link hover:underline"
                    href={`/ops/timeline/${row.businessId}`}
                  >
                    {row.businessName ?? row.businessId}
                  </a>
                )}
              </Cell>
              <Cell>
                <Mono>{row.providerRef}</Mono>
              </Cell>
              <Cell>
                <Mono>{row.ourRef ?? "none"}</Mono>
              </Cell>
              <Cell>
                <Words map={STATE_WORDS} value={row.state} />
              </Cell>
              <Cell>
                {row.replayEventId !== null && row.businessId !== null ? (
                  <form action={replayBreakAction}>
                    <input
                      type="hidden"
                      name="businessId"
                      value={row.businessId}
                    />
                    <input
                      type="hidden"
                      name="eventId"
                      value={row.replayEventId}
                    />
                    <button
                      type="submit"
                      className="inline-flex h-8 items-center rounded-full bg-surface-inline px-3 text-[13px] font-medium hover:bg-surface-group"
                    >
                      Replay
                    </button>
                  </form>
                ) : (
                  <span className="text-ink-subtle">No replay</span>
                )}
              </Cell>
            </tr>
          ))
        )}
      </Table>
    </>
  );
}
