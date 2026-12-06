import { randomUUID } from "node:crypto";
import { requireRole } from "@/auth/session";
import { activityOf, groupByDay } from "@/core/activity";
import { formatUsd } from "@/core/money";
import { scopedTo } from "@/db/scoped";
import {
  BUTTON_PRIMARY,
  Card,
  CardTitle,
  FIELD,
  Notice,
  PageHeader,
} from "../../_components/ui";
import { ActivityList } from "../_components/activity-list";

const ERROR_WORDS: Record<string, string> = {
  invalid_amount: "Enter an amount in dollars, for example 250.00.",
  invalid_payee: "Enter a payee name and account number.",
  invalid_routing: "Routing number must be 9 digits.",
  missing_key: "Refresh the page and try again.",
  key_conflict: "That Idempotency-Key was already used with a different body.",
  insufficient: "Your available balance is too low for this payment.",
  no_deposit_account: "Open an Increase deposit account before sending.",
  hold_failed: "Could not set the payment amount aside.",
  provider_failed: "Increase could not create the transfer.",
  provider_unavailable: "Increase is not configured.",
  business_not_found: "We could not find your business.",
};

const STAGES = [
  {
    name: "Created",
    words:
      "The amount is set aside as a hold and leaves your available balance.",
  },
  {
    name: "Submitted",
    words:
      "We hand it to the bank over ACH. The hold is released and the payment leaves your recorded balance.",
  },
  {
    name: "Settled",
    words: "The bank confirms it. Balances do not change again.",
  },
] as const;

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[13px] font-medium">
        {label}
      </label>
      {children}
      {hint !== undefined ? (
        <span className="text-[12px] text-ink-subtle">{hint}</span>
      ) : null}
    </div>
  );
}

export default async function SendPaymentPage({
  searchParams,
}: PageProps<"/app/payments">) {
  const session = await requireRole("owner");
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : undefined;
  const idempotencyKey = randomUUID();
  const home = await scopedTo(session).home();
  const payments =
    home === null
      ? []
      : activityOf(home.facts).filter((item) =>
          item.title.startsWith("Payment"),
        );

  return (
    <>
      <PageHeader title="Payments" subtitle="Send money to a payee by ACH." />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(300px,2fr)]">
        <Card labelledBy="send-heading">
          <CardTitle id="send-heading">Send a payment</CardTitle>
          <form
            action="/api/app/payments"
            method="post"
            className="flex flex-col gap-4"
          >
            <input
              type="hidden"
              name="idempotency_key"
              value={idempotencyKey}
            />
            <Field
              label="Amount"
              htmlFor="amount"
              hint={
                home !== null
                  ? `Available balance: ${formatUsd(home.balance.available)}`
                  : undefined
              }
            >
              <span className="relative">
                <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[20px] font-semibold text-ink-muted">
                  $
                </span>
                <input
                  id="amount"
                  name="amount"
                  type="text"
                  inputMode="decimal"
                  required
                  autoComplete="off"
                  pattern="[0-9,]*(\.[0-9]{1,2})?"
                  placeholder="0.00"
                  className={`${FIELD} h-14 pl-9 text-[22px] font-semibold`}
                />
              </span>
            </Field>
            <Field label="Payee name" htmlFor="payee_name">
              <input
                id="payee_name"
                name="payee_name"
                type="text"
                required
                autoComplete="off"
                className={FIELD}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Routing number"
                htmlFor="routing_number"
                hint="9 digits"
              >
                <input
                  id="routing_number"
                  name="routing_number"
                  type="text"
                  inputMode="numeric"
                  required
                  pattern="[0-9]{9}"
                  autoComplete="off"
                  className={FIELD}
                />
              </Field>
              <Field label="Account number" htmlFor="account_number">
                <input
                  id="account_number"
                  name="account_number"
                  type="text"
                  inputMode="numeric"
                  required
                  minLength={4}
                  autoComplete="off"
                  className={FIELD}
                />
              </Field>
            </div>
            {error !== undefined ? (
              <Notice tone="problem">
                {ERROR_WORDS[error] ?? "The payment could not be sent."}
              </Notice>
            ) : null}
            <button type="submit" className={`${BUTTON_PRIMARY} mt-1 h-12`}>
              Send payment
            </button>
            <p className="text-center text-[12px] text-ink-subtle">
              Pressing twice is safe: this form carries a one-time key, so the
              payment is only made once.
            </p>
          </form>
        </Card>

        <div className="flex flex-col gap-5">
          <Card labelledBy="stages-heading">
            <CardTitle id="stages-heading">What happens next</CardTitle>
            <ol className="flex flex-col gap-4">
              {STAGES.map((stage, index) => (
                <li key={stage.name} className="flex gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-button text-[12px] font-semibold text-white">
                    {index + 1}
                  </span>
                  <span className="flex flex-col gap-0.5">
                    <span className="font-medium">{stage.name}</span>
                    <span className="text-[13px] text-ink-muted">
                      {stage.words}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-4 rounded-2xl bg-surface-muted px-3 py-2.5 text-[12px] text-ink-muted">
              A payment can still be returned by the receiving bank. The money
              comes back to your recorded balance as its own row, linked to the
              original.
            </p>
          </Card>
          <Card labelledBy="recent-heading">
            <CardTitle id="recent-heading">Recent payments</CardTitle>
            <ActivityList days={groupByDay(payments)} limit={5} />
          </Card>
        </div>
      </div>
    </>
  );
}
