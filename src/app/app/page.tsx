import { requireRole } from "@/auth/session";
import { scopedTo } from "@/db/scoped";

export default async function OwnerHome() {
  const session = await requireRole("owner");
  const business = await scopedTo(session).business();
  return (
    <section className="flex flex-col gap-2">
      <h1 className="text-[28px] font-semibold">
        {business?.name ?? "Your business"}
      </h1>
      <p className="text-ink-muted">
        Your balance and activity will appear here.
      </p>
    </section>
  );
}
