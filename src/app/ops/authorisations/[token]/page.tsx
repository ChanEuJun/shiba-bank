import { notFound } from "next/navigation";
import { requireRole } from "@/auth/session";
import { eventRowsOfAuthorisation, loadEventTrail } from "@/db/ops-read";
import { TrailView } from "../../../_components/trail-view";

function decodeToken(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export default async function AuthorisationTrail({
  params,
}: PageProps<"/ops/authorisations/[token]">) {
  await requireRole("ops");
  const token = decodeToken((await params).token);
  if (token === null) {
    notFound();
  }
  const rows = await eventRowsOfAuthorisation(token);
  if (rows.length === 0) {
    notFound();
  }
  const trails = await Promise.all(rows.map(loadEventTrail));
  return (
    <section className="flex flex-col gap-8">
      <h1 className="text-[20px] font-semibold">
        Trail of authorisation {token}
      </h1>
      {trails.map((trail) =>
        trail === null ? null : (
          <div
            key={trail.eventRow}
            className="flex flex-col gap-2 border-t border-border-strong pt-4"
          >
            <h2 className="text-[18px] font-semibold">
              <a
                className="text-link underline"
                href={`/ops/events/${trail.eventRow}`}
              >
                {trail.eventType.replaceAll("_", " ")}
              </a>
            </h2>
            <TrailView trail={trail} />
          </div>
        ),
      )}
    </section>
  );
}
