import { fetchAccountNumberForAccount } from "@/providers/increase/client";

export async function DepositAccount(props: {
  providerRef: string | null;
  routingNumber: string;
  accountNumberLastFour: string;
}) {
  let accountNumber: string | null = null;
  if (props.providerRef !== null) {
    try {
      const fetched = await fetchAccountNumberForAccount(props.providerRef);
      accountNumber = fetched?.accountNumber ?? null;
    } catch {
      accountNumber = null;
    }
  }
  return (
    <section aria-labelledby="deposit-heading" className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2">
        <h2 id="deposit-heading" className="text-[18px] font-semibold">
          Deposit account
        </h2>
        <span className="text-[12px] font-medium text-ink-muted">LIVE</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-[14px]">
        <dt className="text-ink-muted">Routing number</dt>
        <dd>{props.routingNumber}</dd>
        <dt className="text-ink-muted">Account number</dt>
        <dd>{accountNumber ?? `••••${props.accountNumberLastFour}`}</dd>
      </dl>
    </section>
  );
}
