import { requireRole } from "@/auth/session";
import { listOpenBreaks } from "@/db/recon";
import { Cell, formatInstant, Table } from "../../_components/ops-ui";
import { replayBreakAction, runReconAction } from "./actions";

export default async function BreaksQueue({
  searchParams,
}: PageProps<"/ops/breaks">) {
  await requireRole("ops");
  const query = await searchParams;
  const message = typeof query.message === "string" ? query.message : null;
  const error = typeof query.error === "string" ? query.error : null;
  const rows = await listOpenBreaks();
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-[20px] font-semibold">Reconciliation breaks</h1>
      <p className="text-ink-muted">
        Compare provider list records to applied entries. Open breaks stay here
        until replayed, corrected, or explained.
      </p>
      {message !== null ? (
        <p className="text-ink">{message.replaceAll("_", " ")}</p>
      ) : null}
      {error !== null ? (
        <p role="alert" className="text-problem">
          {error.replaceAll("_", " ")}
        </p>
      ) : null}
      <form action={runReconAction}>
        <button
          type="submit"
          className="rounded bg-button px-3 py-1 text-white hover:bg-button-hover"
        >
          Run recon now
        </button>
      </form>
      <Table
        caption="Open and investigating breaks"
        head={[
          "Opened",
          "Kind",
          "Business",
          "Provider ref",
          "Our ref",
          "State",
          "Action",
        ]}
      >
        {rows.map((row) => (
          <tr key={row.id}>
            <Cell>{formatInstant(row.createdAt)}</Cell>
            <Cell>{row.kind.replaceAll("_", " ")}</Cell>
            <Cell>
              {row.businessId === null
                ? ""
                : (row.businessName ?? row.businessId)}
            </Cell>
            <Cell>
              <span className="font-mono text-[12px]">{row.providerRef}</span>
            </Cell>
            <Cell>
              <span className="font-mono text-[12px]">{row.ourRef ?? ""}</span>
            </Cell>
            <Cell>{row.state}</Cell>
            <Cell>
              {row.kind === "missing_internally" && row.businessId !== null ? (
                <form action={replayBreakAction} className="inline">
                  <input
                    type="hidden"
                    name="businessId"
                    value={row.businessId}
                  />
                  <input type="hidden" name="eventId" value={row.providerRef} />
                  <button type="submit" className="text-link underline">
                    Replay
                  </button>
                </form>
              ) : (
                ""
              )}
            </Cell>
          </tr>
        ))}
      </Table>
      {rows.length === 0 ? (
        <p className="text-ink-muted">No open breaks.</p>
      ) : null}
    </section>
  );
}
