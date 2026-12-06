import { notFound } from "next/navigation";
import { requireRole } from "@/auth/session";
import { eventRowsOfAuthorisation, loadEventTrail } from "@/db/ops-read";
import { TrailView } from "../../../_components/trail-view";
import { PageHeader } from "../../../_components/ui";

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
    <>
      <PageHeader
        back={{ href: "/ops/events", label: "Event inbox" }}
        title={`Authorisation ${token}`}
        subtitle={`${trails.length} provider events, oldest first`}
      />
      <div className="flex flex-col gap-10">
        {trails.map((trail) =>
          trail === null ? null : (
            <section key={trail.eventRow} className="flex flex-col gap-3">
              <h2 className="text-[18px] font-semibold">
                <a
                  className="text-link hover:underline"
                  href={`/ops/events/${trail.eventRow}`}
                >
                  {trail.eventType.replaceAll("_", " ")}
                </a>
              </h2>
              <TrailView trail={trail} />
            </section>
          ),
        )}
      </div>
    </>
  );
}
