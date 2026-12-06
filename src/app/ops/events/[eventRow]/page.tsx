import { notFound } from "next/navigation";
import { requireRole } from "@/auth/session";
import { loadEventTrail } from "@/db/ops-read";
import { TrailView } from "../../../_components/trail-view";
import { PageHeader } from "../../../_components/ui";

export default async function EventTrailPage({
  params,
}: PageProps<"/ops/events/[eventRow]">) {
  await requireRole("ops");
  const { eventRow } = await params;
  if (!/^[0-9]{1,18}$/.test(eventRow)) {
    notFound();
  }
  const trail = await loadEventTrail(eventRow);
  if (trail === null) {
    notFound();
  }
  return (
    <>
      <PageHeader
        back={{ href: "/ops/events", label: "Event inbox" }}
        title={trail.eventType.replaceAll("_", " ")}
        subtitle={`Trail of one ${trail.provider} event, from receipt to balances`}
      />
      <TrailView trail={trail} />
    </>
  );
}
