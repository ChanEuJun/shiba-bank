import { requireRole } from "@/auth/session";

export default async function OpsHome() {
  await requireRole("ops");
  return (
    <section className="flex flex-col gap-2">
      <h1 className="text-[20px] font-semibold">Ops console</h1>
      <p className="text-ink-muted">
        Timeline, events and the scenario runner will appear here.
      </p>
    </section>
  );
}
