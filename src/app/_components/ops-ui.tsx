import type { ReactNode } from "react";
import type { BalanceBreakdown } from "@/core/balances";
import { formatUsd } from "@/core/money";
import type { TimelineRow } from "@/core/timeline";
import { StatusChip, type Tone } from "./ui";

export function formatInstant(date: Date): string {
  return `${date.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

const OUTCOMES: Record<string, { label: string; tone: Tone }> = {
  applied: { label: "Applied", tone: "done" },
  accepted: { label: "Applied", tone: "done" },
  parked: { label: "Parked", tone: "held" },
  stale: { label: "Stale · ignored", tone: "neutral" },
  rejected_stale: { label: "Stale timestamp · rejected", tone: "problem" },
  duplicate: { label: "Duplicate · nothing applied", tone: "arriving" },
  conflict: { label: "Conflict · same id, new payload", tone: "problem" },
  dropped_by_fault: { label: "Dropped · simulated fault", tone: "problem" },
  rejected_signature: { label: "Bad signature", tone: "problem" },
  malformed: { label: "Malformed", tone: "problem" },
  ignored_unknown: { label: "Unknown type · ignored", tone: "neutral" },
  declined: { label: "Declined", tone: "neutral" },
};

export const ATTENTION_OUTCOMES: ReadonlySet<string> = new Set([
  "parked",
  "conflict",
  "rejected_signature",
  "malformed",
  "dropped_by_fault",
]);

export function OutcomeBadge({ outcome }: { outcome: string }) {
  const known = OUTCOMES[outcome];
  return (
    <StatusChip tone={known?.tone ?? "problem"} data={outcome}>
      {known?.label ?? outcome.replaceAll("_", " ")}
    </StatusChip>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return (
    <span className="font-mono text-[12px] text-ink-subtle">{children}</span>
  );
}

export function Table({
  caption,
  head,
  children,
  action,
}: {
  caption: string;
  head: readonly string[];
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface shadow-card">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <span className="text-[14px] font-semibold">{caption}</span>
        {action}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[var(--text-body)]">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="bg-surface-muted">
              {head.map((label) => (
                <th
                  key={label}
                  scope="col"
                  className="whitespace-nowrap px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted"
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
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
      className={`border-t border-border-row px-4 py-[var(--row-pad)] align-top ${
        money === true ? "whitespace-nowrap text-right tabular-nums" : ""
      }`}
    >
      {children}
    </td>
  );
}

export function EmptyRow({
  span,
  children,
}: {
  span: number;
  children: ReactNode;
}) {
  return (
    <tr>
      <td
        colSpan={span}
        className="border-t border-border-row px-4 py-6 text-center text-ink-muted"
      >
        {children}
      </td>
    </tr>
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
        <span
          className={
            balances.overdrawn ? "font-semibold text-problem" : "font-semibold"
          }
        >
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
  const head = ["#", "Received", "Event", "Outcome", ...BALANCE_HEAD];
  return (
    <Table caption={caption} head={head}>
      {rows.length === 0 ? (
        <EmptyRow span={head.length}>No events yet.</EmptyRow>
      ) : (
        rows.map((row, index) => (
          <tr key={row.deliveryId} className="hover:bg-surface-muted">
            <Cell>
              <Mono>{index + 1}</Mono>
            </Cell>
            <Cell>
              <span className="whitespace-nowrap">{formatInstant(row.at)}</span>
            </Cell>
            <Cell>
              <a
                className="font-medium text-link hover:underline"
                href={`/ops/events/${row.eventId}`}
              >
                {row.eventType.replaceAll("_", " ")}
              </a>
              <div>
                <Mono>{row.providerEventId}</Mono>
              </div>
            </Cell>
            <Cell>
              <OutcomeBadge outcome={row.outcome} />
            </Cell>
            <BalanceCells balances={row.balances} />
          </tr>
        ))
      )}
    </Table>
  );
}
