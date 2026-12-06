import { requireRole } from "@/auth/session";
import { activityOf, groupByDay } from "@/core/activity";
import { scopedTo } from "@/db/scoped";
import { BUTTON_PRIMARY, Card, PageHeader } from "../../_components/ui";
import { ActivityList } from "../_components/activity-list";

export default async function ActivityPage() {
  const session = await requireRole("owner");
  const home = await scopedTo(session).home();
  if (home === null) {
    return <p role="alert">We could not find your business.</p>;
  }
  const items = activityOf(home.facts);
  return (
    <>
      <PageHeader
        title="Activity"
        subtitle="Newest first. Refunds and returned payments appear as separate entries; the original is never changed."
        actions={
          <a href="/app/payments" className={BUTTON_PRIMARY}>
            Send payment
          </a>
        }
      />
      <Card className="max-w-[860px]">
        <ActivityList days={groupByDay(items)} />
      </Card>
    </>
  );
}
