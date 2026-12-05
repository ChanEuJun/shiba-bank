import { requireRole } from "@/auth/session";
import { listBusinesses } from "@/db/ops-read";

export default async function TimelineIndex() {
  await requireRole("ops");
  const businesses = await listBusinesses();
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-[20px] font-semibold">Account timeline</h1>
      <p className="text-ink-muted">Choose a business.</p>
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
