import { requireRole } from "@/auth/session";
import { listBusinesses } from "@/db/ops-read";
import { Cell, EmptyRow, Mono, Table } from "../../_components/ops-ui";
import { PageHeader, StatusChip } from "../../_components/ui";

export default async function TimelineIndex() {
  await requireRole("ops");
  const businesses = await listBusinesses();
  return (
    <>
      <PageHeader
        title="Account timeline"
        subtitle="Every delivery for one business in order, with the balances after each."
      />
      <Table caption="Choose a business" head={["Business", "Id", "Kind", ""]}>
        {businesses.length === 0 ? (
          <EmptyRow span={4}>No businesses yet.</EmptyRow>
        ) : (
          businesses.map((business) => (
            <tr key={business.id} className="hover:bg-surface-muted">
              <Cell>
                <a
                  className="font-medium text-link hover:underline"
                  href={`/ops/timeline/${business.id}`}
                >
                  {business.name}
                </a>
              </Cell>
              <Cell>
                <Mono>{business.id}</Mono>
              </Cell>
              <Cell>
                {business.isTest ? (
                  <StatusChip tone="neutral">Test</StatusChip>
                ) : (
                  <StatusChip tone="arriving">Live sandbox</StatusChip>
                )}
              </Cell>
              <Cell>
                <a
                  className="text-link hover:underline"
                  href={`/ops/timeline/${business.id}`}
                >
                  Open timeline
                </a>
              </Cell>
            </tr>
          ))
        )}
      </Table>
    </>
  );
}
