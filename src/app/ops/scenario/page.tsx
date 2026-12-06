import { requireRole } from "@/auth/session";
import { listBusinesses } from "@/db/ops-read";
import { Cell, EmptyRow, Mono, Table } from "../../_components/ops-ui";
import {
  BUTTON_PRIMARY,
  Card,
  CardTitle,
  FIELD,
  Notice,
  PageHeader,
  SandboxBadge,
} from "../../_components/ui";
import { createBusinessAction } from "./actions";

export default async function ScenarioIndex({
  searchParams,
}: PageProps<"/ops/scenario">) {
  await requireRole("ops");
  const { error } = await searchParams;
  const tests = (await listBusinesses()).filter((business) => business.isTest);
  return (
    <>
      <PageHeader
        title="Scenario runner"
        subtitle="Create a test business, then run the scenario one step at a time."
      />
      {typeof error === "string" ? (
        <div className="mb-4">
          <Notice tone="problem">
            Could not create the business: {error.replaceAll("_", " ")}.
          </Notice>
        </div>
      ) : null}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(320px,1fr)_minmax(0,2fr)]">
        <Card labelledBy="create-heading">
          <CardTitle
            id="create-heading"
            action={<SandboxBadge kind="simulated" />}
          >
            Create a test business
          </CardTitle>
          <form action={createBusinessAction} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="name"
                className="text-[12px] font-medium text-ink-muted"
              >
                Name
              </label>
              <input
                id="name"
                name="name"
                required
                maxLength={80}
                defaultValue="Scenario Bakery"
                className={FIELD}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label
                htmlFor="amount"
                className="text-[12px] font-medium text-ink-muted"
              >
                Opening deposit in dollars (an inbound ACH credit)
              </label>
              <input
                id="amount"
                name="amount"
                required
                inputMode="decimal"
                defaultValue="500.00"
                className={FIELD}
              />
            </div>
            <button type="submit" className={`${BUTTON_PRIMARY} mt-1`}>
              Create and fund
            </button>
          </form>
        </Card>
        <Table caption="Test businesses" head={["Business", "Id", ""]}>
          {tests.length === 0 ? (
            <EmptyRow span={3}>No test businesses yet.</EmptyRow>
          ) : (
            tests.map((business) => (
              <tr key={business.id} className="hover:bg-surface-muted">
                <Cell>
                  <a
                    className="font-medium text-link hover:underline"
                    href={`/ops/scenario/${business.id}`}
                  >
                    {business.name}
                  </a>
                </Cell>
                <Cell>
                  <Mono>{business.id}</Mono>
                </Cell>
                <Cell>
                  <span className="flex gap-3 whitespace-nowrap">
                    <a
                      className="text-link hover:underline"
                      href={`/ops/scenario/${business.id}`}
                    >
                      Run steps
                    </a>
                    <a
                      className="text-link hover:underline"
                      href={`/ops/timeline/${business.id}`}
                    >
                      Timeline
                    </a>
                  </span>
                </Cell>
              </tr>
            ))
          )}
        </Table>
      </div>
    </>
  );
}
