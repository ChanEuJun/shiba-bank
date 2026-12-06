import { fetchAccountNumberForAccount } from "@/providers/increase/client";
import { Card, CardTitle, SandboxBadge } from "../../_components/ui";

export async function DepositAccount(props: {
  businessName: string;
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
  const rows = [
    { term: "Account holder", value: props.businessName },
    { term: "Routing number", value: props.routingNumber },
    {
      term: "Account number",
      value: accountNumber ?? `••••${props.accountNumberLastFour}`,
    },
    { term: "Payment method", value: "ACH" },
  ];
  return (
    <Card labelledBy="deposit-heading">
      <CardTitle id="deposit-heading" action={<SandboxBadge kind="live" />}>
        Deposit account
      </CardTitle>
      <p className="mb-4 text-[13px] text-ink-muted">
        Share these details to get paid by ACH. Money sent here arrives in your
        recorded balance.
      </p>
      <dl className="flex flex-col">
        {rows.map((row) => (
          <div
            key={row.term}
            className="flex items-center justify-between gap-6 border-b border-border-row py-3 last:border-b-0"
          >
            <dt className="text-ink-muted">{row.term}</dt>
            <dd className="select-all font-medium">{row.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
