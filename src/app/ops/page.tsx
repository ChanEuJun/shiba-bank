import { requireRole } from "@/auth/session";
import { listBusinesses } from "@/db/ops-read";

export default async function OpsHome() {
  await requireRole("ops");
  const businesses = await listBusinesses();
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-[20px] font-semibold">Ops console</h1>
      <ul className="list-disc pl-6">
        <li>
          <a className="text-link underline" href="/ops/scenario">
            Scenario runner
          </a>{" "}
          to create a test business and run the specified scenario step by step.
        </li>
        <li>
          <a className="text-link underline" href="/ops/events">
            Deliveries
          </a>{" "}
          for every provider event across businesses, newest first.
        </li>
        <li>
          <a className="text-link underline" href="/ops/timeline">
            Account timeline
          </a>{" "}
          for the events of one business with both balances after each.
        </li>
      </ul>
      <h2 className="text-[16px] font-semibold">Businesses</h2>
      <ul className="list-disc pl-6">
        {businesses.map((business) => (
          <li key={business.id}>
            <a
              className="text-link underline"
              href={`/ops/timeline/${business.id}`}
            >
              {business.name}
            </a>
            {business.isTest ? " (test)" : ""}
          </li>
        ))}
      </ul>
    </section>
  );
}
