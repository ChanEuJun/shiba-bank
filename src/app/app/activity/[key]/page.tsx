import { notFound } from "next/navigation";
import { requireRole } from "@/auth/session";
import { activityOf, findActivityItem } from "@/core/activity";
import { formatUsd } from "@/core/money";
import { scopedTo } from "@/db/scoped";
import { signedUsd, statusWords, When } from "../../_components/owner-words";

export default async function ActivityDetail({
  params,
}: PageProps<"/app/activity/[key]">) {
  const session = await requireRole("owner");
  const { key } = await params;
  const home = await scopedTo(session).home();
  if (home === null) {
    notFound();
  }
  const item = findActivityItem(activityOf(home.facts), key);
  if (item === null) {
    notFound();
  }
  return (
    <article className="flex flex-col gap-6">
      <p>
        <a href="/app#activity" className="text-link">
          Back to activity
        </a>
      </p>
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold">{item.title}</h1>
        <p className="text-[36px] font-semibold">{signedUsd(item.headline)}</p>
        <p>{statusWords(item.status)}</p>
      </header>
      <section aria-labelledby="progress-heading">
        <h2 id="progress-heading" className="mb-2 text-[18px] font-semibold">
          Progress
        </h2>
        <p className="mb-2">
          {item.steps.map((step) => step.name).join(" → ")}
        </p>
        <ol className="flex flex-col">
          {item.steps.map((step) => (
            <li
              key={`${step.name}-${step.at.toISOString()}`}
              className="flex items-baseline justify-between border-b border-border-row py-2"
            >
              <span className="flex flex-col">
                <span>{step.name}</span>
                <span className="text-[12px] text-ink-muted">
                  <When at={step.at} />
                </span>
              </span>
              <span>{formatUsd(step.amount)}</span>
            </li>
          ))}
        </ol>
      </section>
    </article>
  );
}
