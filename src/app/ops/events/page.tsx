import { requireRole } from "@/auth/session";
import { loadDeliveries } from "@/db/ops-read";
import {
  Cell,
  formatInstant,
  OutcomeBadge,
  Table,
} from "../../_components/ops-ui";

const LIMIT = 200;

export default async function Deliveries() {
  await requireRole("ops");
  const rows = await loadDeliveries(LIMIT);
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-[20px] font-semibold">Deliveries</h1>
      <p className="text-ink-muted">
        Newest {LIMIT} deliveries across all businesses. Duplicates, conflicts
        and stale events are applied to nothing and are labelled.
      </p>
      <Table
        caption="Provider deliveries, newest first"
        head={[
          "Received",
          "Provider",
          "Channel",
          "Event",
          "Outcome",
          "Business",
        ]}
      >
        {rows.map((row) => (
          <tr key={row.deliveryId ?? `event-${row.eventRow}`}>
            <Cell>{formatInstant(row.at)}</Cell>
            <Cell>{row.provider}</Cell>
            <Cell>{row.channel}</Cell>
            <Cell>
              {row.eventRow === null ? (
                (row.eventId ?? "no event id")
              ) : (
                <a
                  className="text-link underline"
                  href={`/ops/events/${row.eventRow}`}
                >
                  {(row.eventType ?? "event").replaceAll("_", " ")}
                </a>
              )}
              <div className="font-mono text-[12px] text-ink-subtle">
                {row.eventId}
              </div>
            </Cell>
            <Cell>
              <OutcomeBadge outcome={row.outcome} />
            </Cell>
            <Cell>
              {row.businessId === null ? (
                ""
              ) : (
                <a
                  className="text-link underline"
                  href={`/ops/timeline/${row.businessId}`}
                >
                  Business {row.businessId}
                </a>
              )}
            </Cell>
          </tr>
        ))}
      </Table>
    </section>
  );
}
