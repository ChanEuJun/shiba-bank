import { requireRole } from "@/auth/session";
import { listBusinesses, loadDeliveries } from "@/db/ops-read";
import { listOpenBreaks } from "@/db/recon";
import {
  ATTENTION_OUTCOMES,
  Cell,
  EmptyRow,
  Table,
} from "../_components/ops-ui";
import { KpiStrip, KpiTile, PageHeader, StatusChip } from "../_components/ui";
import { DELIVERY_HEAD, DeliveryRows } from "./_components/delivery-rows";

const WINDOW = 200;

export default async function OpsOverview() {
  await requireRole("ops");
  const [businesses, deliveries, breaks] = await Promise.all([
    listBusinesses(),
    loadDeliveries(WINDOW),
    listOpenBreaks(),
  ]);
  const names = new Map(
    businesses.map((business) => [business.id, business.name]),
  );
  const attention = deliveries.filter((row) =>
    ATTENTION_OUTCOMES.has(row.outcome),
  );
  const duplicates = deliveries.filter((row) => row.outcome === "duplicate");
  const openBreaks = breaks.filter((row) => row.state === "open");
  return (
    <>
      <PageHeader
        title="Overview"
        subtitle={`What needs a person, across the newest ${WINDOW} deliveries and every open break.`}
      />
      <KpiStrip>
        <KpiTile
          label="Open breaks"
          value={openBreaks.length}
          sub={`${breaks.length - openBreaks.length} investigating`}
          tone={openBreaks.length > 0 ? "problem" : "done"}
          href="/ops/breaks"
        />
        <KpiTile
          label="Needs attention"
          value={attention.length}
          sub="Parked, conflicts, malformed, faults, bad signatures"
          tone={attention.length > 0 ? "held" : "done"}
          href="/ops/events?show=attention"
        />
        <KpiTile
          label="Duplicates ignored"
          value={duplicates.length}
          sub="Seen before, nothing applied"
          tone="arriving"
          href="/ops/events?show=duplicates"
        />
        <KpiTile
          label="Deliveries"
          value={deliveries.length}
          sub={`Newest ${WINDOW}`}
          tone="neutral"
          href="/ops/events"
        />
        <KpiTile
          label="Businesses"
          value={businesses.length}
          sub={`${businesses.filter((business) => business.isTest).length} test`}
          tone="neutral"
          href="/ops/timeline"
        />
      </KpiStrip>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
        <Table
          caption="Latest deliveries"
          head={DELIVERY_HEAD}
          action={
            <a
              className="text-[13px] font-medium text-link hover:underline"
              href="/ops/events"
            >
              Open inbox
            </a>
          }
        >
          <DeliveryRows rows={deliveries.slice(0, 12)} names={names} />
        </Table>
        <Table caption="Businesses" head={["Business", "Kind", "Open"]}>
          {businesses.length === 0 ? (
            <EmptyRow span={3}>No businesses yet.</EmptyRow>
          ) : (
            businesses.map((business) => (
              <tr key={business.id} className="hover:bg-surface-muted">
                <Cell>
                  <span className="font-medium">{business.name}</span>
                </Cell>
                <Cell>
                  {business.isTest ? (
                    <StatusChip tone="neutral">Test</StatusChip>
                  ) : (
                    <StatusChip tone="arriving">Live sandbox</StatusChip>
                  )}
                </Cell>
                <Cell>
                  <span className="flex gap-3 whitespace-nowrap">
                    <a
                      className="text-link hover:underline"
                      href={`/ops/timeline/${business.id}`}
                    >
                      Timeline
                    </a>
                    {business.isTest ? (
                      <a
                        className="text-link hover:underline"
                        href={`/ops/scenario/${business.id}`}
                      >
                        Scenario
                      </a>
                    ) : null}
                  </span>
                </Cell>
              </tr>
            ))
          )}
        </Table>
      </div>
    </>
  );
}
