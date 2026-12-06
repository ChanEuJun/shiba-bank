import type { DeliveryLogRow } from "@/db/ops-read";
import {
  Cell,
  EmptyRow,
  formatInstant,
  Mono,
  OutcomeBadge,
} from "../../_components/ops-ui";

export const DELIVERY_HEAD = [
  "Received",
  "Event",
  "Outcome",
  "Business",
  "Channel",
] as const;

export function DeliveryRows({
  rows,
  names,
}: {
  rows: readonly DeliveryLogRow[];
  names: ReadonlyMap<string, string>;
}) {
  if (rows.length === 0) {
    return (
      <EmptyRow span={DELIVERY_HEAD.length}>
        No deliveries match this view.
      </EmptyRow>
    );
  }
  return rows.map((row) => (
    <tr
      key={row.deliveryId ?? `event-${row.eventRow}`}
      className="hover:bg-surface-muted"
    >
      <Cell>
        <span className="whitespace-nowrap">{formatInstant(row.at)}</span>
      </Cell>
      <Cell>
        {row.eventRow === null ? (
          <span className="text-ink-muted">
            {(row.eventType ?? "no event").replaceAll("_", " ")}
          </span>
        ) : (
          <a
            className="font-medium text-link hover:underline"
            href={`/ops/events/${row.eventRow}`}
          >
            {(row.eventType ?? "event").replaceAll("_", " ")}
          </a>
        )}
        <div>
          <Mono>{row.eventId ?? "no event id"}</Mono>
        </div>
      </Cell>
      <Cell>
        <OutcomeBadge outcome={row.outcome} />
      </Cell>
      <Cell>
        {row.businessId === null ? (
          <span className="text-ink-subtle">Unmatched</span>
        ) : (
          <a
            className="text-link hover:underline"
            href={`/ops/timeline/${row.businessId}`}
          >
            {names.get(row.businessId) ?? `Business ${row.businessId}`}
          </a>
        )}
      </Cell>
      <Cell>
        <span className="whitespace-nowrap text-ink-muted">
          {row.provider} · {row.channel}
        </span>
      </Cell>
    </tr>
  ));
}
