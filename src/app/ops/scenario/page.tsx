import { requireRole } from "@/auth/session";
import { listBusinesses } from "@/db/ops-read";
import { createBusinessAction } from "./actions";

export default async function ScenarioIndex({
  searchParams,
}: PageProps<"/ops/scenario">) {
  await requireRole("ops");
  const { error } = await searchParams;
  const tests = (await listBusinesses()).filter((business) => business.isTest);
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-[20px] font-semibold">Scenario runner</h1>
      {typeof error === "string" ? (
        <p role="alert" className="text-problem">
          Could not create the business: {error.replaceAll("_", " ")}.
        </p>
      ) : null}
      <form action={createBusinessAction} className="flex flex-col gap-3">
        <h2 className="text-[16px] font-semibold">Create a test business</h2>
        <label className="flex flex-col gap-1">
          Name
          <input
            name="name"
            required
            maxLength={80}
            defaultValue="Scenario Bakery"
            className="max-w-sm rounded border border-border-strong bg-surface px-2 py-1"
          />
        </label>
        <label className="flex flex-col gap-1">
          Opening deposit in dollars (an inbound ACH credit)
          <input
            name="amount"
            required
            inputMode="decimal"
            defaultValue="500.00"
            className="max-w-sm rounded border border-border-strong bg-surface px-2 py-1"
          />
        </label>
        <button
          type="submit"
          className="w-fit rounded bg-button px-3 py-1 text-white hover:bg-button-hover"
        >
          Create and fund
        </button>
      </form>
      <div className="flex flex-col gap-2">
        <h2 className="text-[16px] font-semibold">Test businesses</h2>
        <ul className="list-disc pl-6">
          {tests.map((business) => (
            <li key={business.id}>
              <a
                className="text-link underline"
                href={`/ops/scenario/${business.id}`}
              >
                {business.name}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
