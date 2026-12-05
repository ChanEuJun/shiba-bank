import { notFound } from "next/navigation";
import { requireRole } from "@/auth/session";
import { loadTimeline } from "@/db/ops-read";
import { TimelineTable } from "../../../_components/ops-ui";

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
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-[20px] font-semibold">
        Account timeline: {timeline.name}
      </h1>
      {timeline.isTest ? (
        <p>
          <a
            className="text-link underline"
            href={`/ops/scenario/${timeline.businessId}`}
          >
            Open in the scenario runner
          </a>
        </p>
      ) : null}
      <TimelineTable
        rows={timeline.rows}
        caption="Every delivery in order, with the balances after it"
      />
    </section>
  );
}
