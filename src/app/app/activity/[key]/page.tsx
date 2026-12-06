import { notFound } from "next/navigation";
import { requireRole } from "@/auth/session";
import {
  type ActivityItem,
  activityOf,
  findActivityItem,
  type ItemStep,
} from "@/core/activity";
import { formatUsd, sumCents } from "@/core/money";
import { scopedTo } from "@/db/scoped";
import { Card, CardTitle, PageHeader } from "../../../_components/ui";
import {
  ItemAvatar,
  ItemStatusChip,
  signedUsd,
  When,
} from "../../_components/owner-words";

const STEP_WORDS: Record<ItemStep["name"], string> = {
  Authorised: "Purchase approved, amount held",
  Cleared: "Merchant settled, hold released",
  Reversed: "Merchant reversed the charge",
  Released: "Hold released, nothing charged",
  Expired: "Hold expired, nothing charged",
  Received: "Money received",
  Sent: "Bank completed the payment",
  Returned: "Payment returned to you",
  Adjusted: "Adjustment recorded",
};

function nextStep(item: ActivityItem): string | null {
  if (item.status !== "open") {
    return null;
  }
  return item.title.startsWith("Payment")
    ? "Bank completes the payment"
    : "Merchant settles";
}

function Explainer({ item }: { item: ActivityItem }) {
  const held = item.steps.find((step) => step.name === "Authorised");
  const cleared = item.steps.filter((step) => step.name === "Cleared");
  if (held === undefined || cleared.length === 0) {
    return null;
  }
  const charged = sumCents(cleared.map((step) => step.amount));
  if (charged === held.amount) {
    return null;
  }
  return (
    <Card labelledBy="why-heading">
      <CardTitle id="why-heading">
        Why was {formatUsd(held.amount)} held but {formatUsd(charged)} charged?
      </CardTitle>
      <p className="text-[13px] leading-relaxed text-ink-muted">
        When you pay by card, the merchant first asks us to set an amount aside.
        Later they settle the final amount, which can be smaller (for example, a
        tip was not added or part of the order was cancelled). We charged{" "}
        {formatUsd(charged)} and released the other{" "}
        {formatUsd(held.amount - charged)} back to your available balance.
      </p>
    </Card>
  );
}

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
  const upcoming = nextStep(item);
  const reversed = item.steps.some((step) => step.name === "Reversed");
  return (
    <>
      <PageHeader back={{ href: "/app/activity", label: "Activity" }} />
      <div className="grid max-w-[1000px] items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(260px,2fr)]">
        <div className="flex flex-col gap-5">
          <Card className="flex flex-col items-center gap-3 py-10 text-center">
            <ItemAvatar item={item} />
            <h1 className="text-[20px] font-semibold">{item.title}</h1>
            <p
              className={`text-[44px] font-semibold leading-none tracking-[-0.03em] ${item.headline > 0n ? "text-money-in" : ""}`}
            >
              {signedUsd(item.headline)}
            </p>
            <ItemStatusChip item={item} />
            <p className="text-[13px] text-ink-muted">
              <When at={item.at} />
            </p>
          </Card>

          <Card labelledBy="progress-heading">
            <CardTitle id="progress-heading">Progress</CardTitle>
            <ol className="relative flex flex-col">
              {item.steps.map((step, index) => (
                <li
                  key={`${step.name}-${step.at.toISOString()}-${index}`}
                  className="relative flex gap-4 pb-5 last:pb-0"
                >
                  <span className="flex flex-col items-center">
                    <span
                      className={`z-10 mt-0.5 flex size-5 items-center justify-center rounded-full ${step.name === "Returned" ? "bg-problem" : "bg-button"}`}
                    >
                      <span className="size-1.5 rounded-full bg-white" />
                    </span>
                    {index < item.steps.length - 1 || upcoming !== null ? (
                      <span className="w-px flex-1 bg-border-strong" />
                    ) : null}
                  </span>
                  <span className="flex flex-1 items-start justify-between gap-4">
                    <span className="flex flex-col gap-0.5">
                      <span className="font-medium">
                        {STEP_WORDS[step.name]}
                      </span>
                      <span className="text-[12px] text-ink-muted">
                        <When at={step.at} />
                      </span>
                    </span>
                    <span className="font-medium">
                      {formatUsd(step.amount)}
                    </span>
                  </span>
                </li>
              ))}
              {upcoming !== null ? (
                <li className="flex gap-4">
                  <span className="mt-0.5 size-5 rounded-full border-2 border-dashed border-border-strong bg-surface" />
                  <span className="text-ink-muted">{upcoming}</span>
                </li>
              ) : null}
            </ol>
          </Card>
        </div>

        <div className="flex flex-col gap-5">
          <Explainer item={item} />
          {reversed ? (
            <Card labelledBy="linked-heading">
              <CardTitle id="linked-heading">Linked entries</CardTitle>
              <p className="mb-3 text-[13px] text-ink-muted">
                The original charge is kept. The reversal is a new entry that
                gives the money back.
              </p>
              <ul className="flex flex-col text-[13px]">
                {item.steps
                  .filter(
                    (step) =>
                      step.name === "Cleared" || step.name === "Reversed",
                  )
                  .map((step, index) => (
                    <li
                      key={`${step.name}-${index}`}
                      className="flex justify-between border-b border-border-row py-2 last:border-b-0"
                    >
                      <span>
                        {step.name === "Cleared"
                          ? "Original charge (kept)"
                          : "Reversal"}
                      </span>
                      <span
                        className={
                          step.name === "Reversed"
                            ? "font-medium text-money-in"
                            : "font-medium"
                        }
                      >
                        {step.name === "Reversed"
                          ? signedUsd(step.amount)
                          : signedUsd(-step.amount)}
                      </span>
                    </li>
                  ))}
              </ul>
            </Card>
          ) : null}
          {item.status === "returned" ? (
            <Card labelledBy="return-heading">
              <CardTitle id="return-heading">Why was it returned?</CardTitle>
              <p className="text-[13px] leading-relaxed text-ink-muted">
                The receiving bank sent the payment back. The return is its own
                row, linked to the original, and the money is back in your
                recorded balance. Check the payee&apos;s details before sending
                again.
              </p>
              <a
                href="/app/payments"
                className="mt-3 inline-block text-[13px] font-medium text-link"
              >
                Send a new payment
              </a>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
