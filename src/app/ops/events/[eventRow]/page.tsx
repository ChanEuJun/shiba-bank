import { notFound } from "next/navigation";
import { requireRole } from "@/auth/session";
import { loadEventTrail } from "@/db/ops-read";
import { TrailView } from "../../../_components/trail-view";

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
    <section className="flex flex-col gap-4">
      <h1 className="text-[20px] font-semibold">Trail of one event</h1>
      <TrailView trail={trail} />
    </section>
  );
}
