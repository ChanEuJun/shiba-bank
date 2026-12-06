import { requireRole } from "@/auth/session";
import {
  type DeliveryLogRow,
  listBusinesses,
  loadDeliveries,
} from "@/db/ops-read";
import { ATTENTION_OUTCOMES, Table } from "../../_components/ops-ui";
import {
  FilterPills,
  KpiStrip,
  KpiTile,
  PageHeader,
} from "../../_components/ui";
import { DELIVERY_HEAD, DeliveryRows } from "../_components/delivery-rows";

const LIMIT = 200;

const VIEWS = {
  all: { label: "All", keep: (_row: DeliveryLogRow) => true },
  attention: {
    label: "Needs attention",
    keep: (row: DeliveryLogRow) => ATTENTION_OUTCOMES.has(row.outcome),
  },
  duplicates: {
    label: "Duplicates",
    keep: (row: DeliveryLogRow) => row.outcome === "duplicate",
  },
  applied: {
    label: "Applied",
    keep: (row: DeliveryLogRow) =>
      row.outcome === "applied" || row.outcome === "accepted",
  },
} as const;

type View = keyof typeof VIEWS;

function isView(value: unknown): value is View {
  return typeof value === "string" && Object.hasOwn(VIEWS, value);
}

export default async function EventInbox({
  searchParams,
}: PageProps<"/ops/events">) {
  await requireRole("ops");
  const { show } = await searchParams;
  const view: View = isView(show) ? show : "all";
  const [rows, businesses] = await Promise.all([
    loadDeliveries(LIMIT),
    listBusinesses(),
  ]);
  const names = new Map(
    businesses.map((business) => [business.id, business.name]),
  );
  const counts = Object.fromEntries(
    Object.entries(VIEWS).map(([key, spec]) => [
      key,
      rows.filter(spec.keep).length,
    ]),
  ) as Record<View, number>;
  const shown = rows.filter(VIEWS[view].keep);
  return (
    <>
      <PageHeader
        title="Event inbox"
        subtitle={`Newest ${LIMIT} provider deliveries across all businesses. Duplicates, conflicts and stale events change nothing and say so.`}
      />
      <KpiStrip>
        <KpiTile
          label="Deliveries"
          value={counts.all}
          tone="neutral"
          href="/ops/events"
        />
        <KpiTile
          label="Needs attention"
          value={counts.attention}
          tone={counts.attention > 0 ? "held" : "done"}
          href="/ops/events?show=attention"
        />
        <KpiTile
          label="Duplicates ignored"
          value={counts.duplicates}
          tone="arriving"
          href="/ops/events?show=duplicates"
        />
        <KpiTile
          label="Applied"
          value={counts.applied}
          tone="done"
          href="/ops/events?show=applied"
        />
      </KpiStrip>
      <div className="mb-3">
        <FilterPills
          current={view}
          options={(Object.keys(VIEWS) as View[]).map((key) => ({
            key,
            label: VIEWS[key].label,
            count: counts[key],
            href: key === "all" ? "/ops/events" : `/ops/events?show=${key}`,
          }))}
        />
      </div>
      <Table
        caption={`${VIEWS[view].label} · newest first`}
        head={DELIVERY_HEAD}
      >
        <DeliveryRows rows={shown} names={names} />
      </Table>
    </>
  );
}
