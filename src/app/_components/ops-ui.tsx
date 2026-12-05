import type { ReactNode } from "react";
import type { BalanceBreakdown } from "@/core/balances";
import { formatUsd } from "@/core/money";
import type { TimelineRow } from "@/core/timeline";

export function formatInstant(date: Date): string {
  return `${date.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

const OUTCOME_LABEL: Record<string, string> = {
  applied: "Applied",
  accepted: "Applied",
  parked: "Parked",
  stale: "Stale (ignored)",
  duplicate: "Duplicate (nothing applied)",
  conflict: "Conflict (same id, different payload)",
  dropped_by_fault: "Dropped (SIMULATED FAULT)",
};

const OUTCOME_CLASS: Record<string, string> = {
  applied: "bg-surface-group text-ink",
  accepted: "bg-surface-group text-ink",
  parked: "bg-surface-inline text-emphasis",
  stale: "bg-surface-inline text-ink-muted",
  duplicate: "border border-border-strong bg-surface text-ink",
  conflict: "bg-problem text-white",
  dropped_by_fault: "bg-problem text-white",
};

export function OutcomeBadge({ outcome }: { outcome: string }) {
  const label = OUTCOME_LABEL[outcome] ?? outcome.replaceAll("_", " ");
  const style = OUTCOME_CLASS[outcome] ?? "border border-problem text-problem";
  return (
    <span
      data-outcome={outcome}
      className={`inline-block rounded px-2 py-0.5 text-[13px] font-medium ${style}`}
    >
      {label}
    </span>
  );
}

export function Table({
  caption,
  head,
  children,
}: {
  caption: string;
  head: readonly string[];
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-[14px]">
        <caption className="pb-2 text-left text-[16px] font-semibold">
          {caption}
        </caption>
        <thead>
          <tr className="border-b border-border-strong text-ink-muted">
            {head.map((label) => (
              <th key={label} scope="col" className="px-2 py-1 font-medium">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Cell({
  children,
  money,
}: {
  children: ReactNode;
  money?: boolean;
}) {
  return (
    <td
      className={`border-b border-border-row px-2 py-1 align-top ${money === true ? "text-right" : ""}`}
    >
      {children}
    </td>
  );
}

export function BalanceCells({ balances }: { balances: BalanceBreakdown }) {
  return (
    <>
      <Cell money>{formatUsd(balances.recorded)}</Cell>
      <Cell money>{formatUsd(balances.cardHolds)}</Cell>
      <Cell money>{formatUsd(balances.outboundHolds)}</Cell>
      <Cell money>{formatUsd(balances.notYetAvailable)}</Cell>
      <Cell money>
        <span className={balances.overdrawn ? "text-problem" : ""}>
          {formatUsd(balances.available)}
          {balances.overdrawn ? " (overdrawn)" : ""}
        </span>
      </Cell>
    </>
  );
}

export const BALANCE_HEAD = [
  "Recorded",
  "Card holds",
  "Outbound holds",
  "Not yet available",
  "Available",
] as const;

export function TimelineTable({
  rows,
  caption,
}: {
  rows: readonly TimelineRow[];
  caption: string;
}) {
  if (rows.length === 0) {
    return <p className="text-ink-muted">No events yet.</p>;
  }
  return (
    <Table
      caption={caption}
      head={["#", "Received", "Event", "Outcome", ...BALANCE_HEAD]}
    >
      {rows.map((row, index) => (
        <tr key={row.deliveryId}>
          <Cell>{index + 1}</Cell>
          <Cell>{formatInstant(row.at)}</Cell>
          <Cell>
            <a
              className="text-link underline"
              href={`/ops/events/${row.eventId}`}
            >
              {row.eventType.replaceAll("_", " ")}
            </a>
            <div className="font-mono text-[12px] text-ink-subtle">
              {row.providerEventId}
            </div>
          </Cell>
          <Cell>
            <OutcomeBadge outcome={row.outcome} />
          </Cell>
          <BalanceCells balances={row.balances} />
        </tr>
      ))}
    </Table>
  );
}
