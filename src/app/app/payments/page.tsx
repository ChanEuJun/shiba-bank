import { randomUUID } from "node:crypto";
import Link from "next/link";
import { requireRole } from "@/auth/session";

const ERROR_WORDS: Record<string, string> = {
  invalid_amount: "Enter the amount in whole cents.",
  invalid_payee: "Enter a payee name and account number.",
  invalid_routing: "Routing number must be 9 digits.",
  missing_key: "Refresh the page and try again.",
  key_conflict: "That Idempotency-Key was already used with a different body.",
  insufficient: "Available balance is too low for this payment.",
  no_deposit_account: "Open an Increase deposit account before sending.",
  hold_failed: "Could not reserve the payment amount.",
  provider_failed: "Increase could not create the transfer.",
  provider_unavailable: "Increase is not configured.",
  business_not_found: "We could not find your business.",
};

export default async function SendPaymentPage({
  searchParams,
}: PageProps<"/app/payments">) {
  await requireRole("owner");
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : undefined;
  const idempotencyKey = randomUUID();

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold">Send a payment</h1>
        <p className="text-[13px] text-ink-muted">
          ACH credit to a payee. Available drops while the payment is on hold;
          recorded drops when the payment is submitted.
        </p>
      </header>

      <form
        action="/api/app/payments"
        method="post"
        className="flex max-w-md flex-col gap-4 rounded-lg border border-border bg-surface p-6"
      >
        <input type="hidden" name="idempotency_key" value={idempotencyKey} />
        <label className="flex flex-col gap-1 text-[13px] text-ink-muted">
          Amount (cents)
          <input
            name="amount_cents"
            type="text"
            inputMode="numeric"
            required
            pattern="[1-9][0-9]*"
            placeholder="2500"
            className="rounded border border-border-strong px-3 py-2 text-[14px] text-ink"
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px] text-ink-muted">
          Payee name
          <input
            name="payee_name"
            type="text"
            required
            className="rounded border border-border-strong px-3 py-2 text-[14px] text-ink"
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px] text-ink-muted">
          Routing number
          <input
            name="routing_number"
            type="text"
            inputMode="numeric"
            required
            pattern="[0-9]{9}"
            className="rounded border border-border-strong px-3 py-2 text-[14px] text-ink"
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px] text-ink-muted">
          Account number
          <input
            name="account_number"
            type="text"
            inputMode="numeric"
            required
            minLength={4}
            className="rounded border border-border-strong px-3 py-2 text-[14px] text-ink"
          />
        </label>
        {error !== undefined ? (
          <p role="alert" className="text-[13px] text-problem">
            {ERROR_WORDS[error] ?? "The payment could not be sent."}
          </p>
        ) : null}
        <button
          type="submit"
          className="rounded bg-button px-3 py-2 text-[14px] font-medium text-white hover:bg-button-hover"
        >
          Send payment
        </button>
      </form>

      <p className="text-[13px] text-ink-subtle">
        <Link href="/app" className="text-link">
          Back to home
        </Link>
      </p>
    </div>
  );
}
