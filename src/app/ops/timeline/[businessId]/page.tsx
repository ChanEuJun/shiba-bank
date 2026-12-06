import { notFound } from "next/navigation";
import { requireRole } from "@/auth/session";
import { formatUsd } from "@/core/money";
import { loadTimeline } from "@/db/ops-read";
import { TimelineTable } from "../../../_components/ops-ui";
import {
  BUTTON_SECONDARY,
  KpiStrip,
  KpiTile,
  PageHeader,
  StatusChip,
} from "../../../_components/ui";

export default async function BusinessTimeline({
  params,
}: PageProps<"/ops/timeline/[businessId]">) {
  await requireRole("ops");
  const { businessId } = await params;
  if (!/^[0-9]{1,18}$/.test(businessId)) {
    notFound();
  }
  const timeline = await loadTimeline(businessId);
  if (timeline === null) {
    notFound();
  }
  const latest = timeline.rows.at(-1)?.balances;
  return (
    <>
      <PageHeader
        back={{ href: "/ops/timeline", label: "All businesses" }}
        title={
          <span className="flex items-center gap-3">
            {timeline.name}
            {timeline.isTest ? (
              <StatusChip tone="neutral">Test</StatusChip>
            ) : (
              <StatusChip tone="arriving">Live sandbox</StatusChip>
            )}
          </span>
        }
        subtitle={`Business ${timeline.businessId} · ${timeline.rows.length} deliveries`}
        actions={
          timeline.isTest ? (
            <a
              className={BUTTON_SECONDARY}
              href={`/ops/scenario/${timeline.businessId}`}
            >
              Open in scenario runner
            </a>
          ) : undefined
        }
      />
      {latest !== undefined ? (
        <KpiStrip>
          <KpiTile
            label="Available balance"
            value={formatUsd(latest.available)}
            sub={latest.overdrawn ? "Overdrawn" : "After the last delivery"}
            tone={latest.overdrawn ? "problem" : "done"}
          />
          <KpiTile
            label="Recorded balance"
            value={formatUsd(latest.recorded)}
            tone="neutral"
          />
          <KpiTile
            label="Card holds"
            value={formatUsd(latest.cardHolds)}
            tone="held"
          />
          <KpiTile
            label="Outbound holds"
            value={formatUsd(latest.outboundHolds)}
            tone="held"
          />
          <KpiTile
            label="Not yet available"
            value={formatUsd(latest.notYetAvailable)}
            tone="arriving"
          />
        </KpiStrip>
      ) : null}
      <TimelineTable
        rows={timeline.rows}
        caption="Every delivery in order, with the balances after it"
      />
    </>
  );
}
