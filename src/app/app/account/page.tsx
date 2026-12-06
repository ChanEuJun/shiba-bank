import { requireRole } from "@/auth/session";
import { scopedTo } from "@/db/scoped";
import { Card, CardTitle, PageHeader } from "../../_components/ui";
import { DepositAccount } from "../_components/deposit-account";

const LIFECYCLE = [
  {
    name: "Payments sent to you",
    words:
      "An ACH credit to these details is recorded and available as soon as it arrives.",
  },
  {
    name: "Transfers from your funding account",
    words:
      "Recorded when the transfer settles, then available two banking days later.",
  },
  {
    name: "If a transfer is returned",
    words:
      "The return is a new row linked to the original, and the money leaves your recorded balance.",
  },
] as const;

export default async function AccountPage() {
  const session = await requireRole("owner");
  const home = await scopedTo(session).home();
  if (home === null) {
    return <p role="alert">We could not find your business.</p>;
  }
  return (
    <>
      <PageHeader
        title="Account details"
        subtitle="Your business account at Shiba."
      />
      <div className="grid max-w-[1000px] items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(260px,2fr)]">
        {home.deposit !== null ? (
          <DepositAccount
            businessName={home.name}
            providerRef={home.deposit.providerRef}
            routingNumber={home.deposit.routingNumber}
            accountNumberLastFour={home.deposit.accountNumberLastFour}
          />
        ) : (
          <Card>
            <CardTitle>Deposit account</CardTitle>
            <p className="text-ink-muted">
              This business has no deposit account yet.
            </p>
          </Card>
        )}
        <Card labelledBy="availability-heading">
          <CardTitle id="availability-heading">
            When money becomes available
          </CardTitle>
          <ol className="flex flex-col gap-4">
            {LIFECYCLE.map((step, index) => (
              <li key={step.name} className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-inline text-[12px] font-semibold">
                  {index + 1}
                </span>
                <span className="flex flex-col gap-0.5">
                  <span className="font-medium">{step.name}</span>
                  <span className="text-[13px] text-ink-muted">
                    {step.words}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-4 rounded-2xl bg-surface-muted px-3 py-2.5 text-[12px] text-ink-muted">
            Banking days are Monday to Friday. While a transfer waits, Home
            shows it as Arriving, with the date it becomes available.
          </p>
        </Card>
      </div>
    </>
  );
}
