import Link from "next/link";
import { requireRole } from "@/auth/session";
import { activityOf, groupByDay } from "@/core/activity";
import type { BalanceBreakdown } from "@/core/balances";
import { type ExplainPart, explainBreakdown } from "@/core/explain";
import { type Cents, formatUsd } from "@/core/money";
import { scopedTo } from "@/db/scoped";
import { Icon } from "../_components/icons";
import {
  ActionButton,
  Avatar,
  Card,
  CardTitle,
  HeroAmount,
  Notice,
  PageHeader,
  SandboxBadge,
  StatusChip,
} from "../_components/ui";
import { ActivityList } from "./_components/activity-list";
import { FIGURE_WORDS, Short, When } from "./_components/owner-words";

function Tile({
  label,
  cents,
  deduct,
  note,
  href,
  swatch,
}: {
  label: string;
  cents: Cents;
  deduct: boolean;
  note: React.ReactNode;
  href: string;
  swatch: string;
}) {
  return (
    <Link
      href={href}
      className="flex flex-col gap-1 rounded-2xl bg-surface-muted px-4 py-3 hover:bg-surface-group"
    >
      <span className="flex items-center gap-2 text-[12px] font-medium text-ink-muted">
        <span
          aria-hidden="true"
          className={`size-2.5 rounded-full ${swatch}`}
        />
        {label}
      </span>
      <span className="text-[18px] font-semibold">
        {deduct && cents > 0n ? `−${formatUsd(cents)}` : formatUsd(cents)}
      </span>
      <span className="text-[12px] text-ink-subtle">{note}</span>
    </Link>
  );
}

function share(part: Cents, whole: Cents): number {
  if (whole <= 0n || part <= 0n) {
    return 0;
  }
  return Number((part * 10000n) / whole) / 100;
}

function WhereItIs({ balance }: { balance: BalanceBreakdown }) {
  const segments = [
    {
      label: "Available",
      cents: balance.available > 0n ? balance.available : 0n,
      bar: "bg-money-in",
    },
    { label: "Card holds", cents: balance.cardHolds, bar: "held-stripes" },
    {
      label: "Payments in progress",
      cents: balance.outboundHolds,
      bar: "bg-accent",
    },
    {
      label: "Arriving",
      cents: balance.notYetAvailable,
      bar: "arriving-dashes",
    },
  ];
  const total = segments.reduce((sum, s) => sum + s.cents, 0n);
  return (
    <Card labelledBy="where-heading">
      <CardTitle id="where-heading">Where your recorded balance is</CardTitle>
      <div
        role="img"
        aria-label={segments
          .map((s) => `${s.label} ${formatUsd(s.cents)}`)
          .join(", ")}
        className="mb-4 flex h-3 overflow-hidden rounded-full bg-surface-inline"
      >
        {segments.map((s) =>
          share(s.cents, total) > 0 ? (
            <span
              key={s.label}
              className={`h-full ${s.bar}`}
              style={{ width: `${share(s.cents, total)}%` }}
            />
          ) : null,
        )}
      </div>
      <dl className="flex flex-col gap-2 text-[13px]">
        {segments.map((s) => (
          <div key={s.label} className="flex items-center justify-between">
            <dt className="flex items-center gap-2 text-ink-muted">
              <span
                aria-hidden="true"
                className={`size-2.5 rounded-full ${s.bar}`}
              />
              {s.label}
            </dt>
            <dd className="font-medium">{formatUsd(s.cents)}</dd>
          </div>
        ))}
        <div className="flex items-center justify-between border-t border-border-row pt-2">
          <dt className="font-medium">Recorded balance</dt>
          <dd className="font-semibold">{formatUsd(balance.recorded)}</dd>
        </div>
      </dl>
    </Card>
  );
}

function InProgress({ parts }: { parts: readonly ExplainPart[] }) {
  return (
    <Card labelledBy="progress-heading">
      <CardTitle
        id="progress-heading"
        action={
          <span className="rounded-full bg-surface-inline px-2 text-[12px] font-medium text-ink-muted">
            {parts.length}
          </span>
        }
      >
        In progress
      </CardTitle>
      {parts.length === 0 ? (
        <p className="text-[13px] text-ink-muted">
          Nothing is waiting. Holds, payments being sent and arriving deposits
          show up here.
        </p>
      ) : (
        <ul className="flex flex-col">
          {parts.map((part) => (
            <li
              key={`${part.kind}-${part.id}`}
              className="flex items-center gap-3 border-b border-border-row py-3 last:border-b-0"
            >
              <Avatar
                title={part.label}
                tone={part.kind === "pull" ? "arriving" : "held"}
                icon={
                  part.kind === "pull"
                    ? "receive"
                    : part.label.startsWith("Payment")
                      ? "send"
                      : "card"
                }
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[13px] font-medium">
                  {part.kind === "pull" ? "Deposit arriving" : part.label}
                </span>
                <span className="text-[12px] text-ink-subtle">
                  {part.kind === "pull" ? (
                    <>
                      Available <Short at={part.availableAt} />
                    </>
                  ) : part.kind === "hold" && part.expiresAt !== null ? (
                    <>
                      Released by <Short at={part.expiresAt} /> if not settled
                    </>
                  ) : (
                    "Leaves when the bank completes it"
                  )}
                </span>
              </span>
              <StatusChip tone={part.kind === "pull" ? "arriving" : "held"}>
                {formatUsd(part.amount)}
              </StatusChip>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const PAYMENT_NOTICE: Record<string, string> = {
  sent: "Payment submitted. It shows under In progress until the bank completes it.",
  pending:
    "Payment created and set aside. We will submit it to the bank shortly.",
};

export default async function OwnerHome({ searchParams }: PageProps<"/app">) {
  const session = await requireRole("owner");
  const { payment } = await searchParams;
  const notice =
    typeof payment === "string" ? (PAYMENT_NOTICE[payment] ?? null) : null;
  const home = await scopedTo(session).home();
  if (home === null) {
    return <p role="alert">We could not find your business.</p>;
  }
  const result = explainBreakdown(home.balance, home.facts);
  if (!result.ok) {
    throw new Error(`the explanation of ${result.figure} does not add up`);
  }
  const { explanations } = result;
  const { balance } = home;
  const days = groupByDay(activityOf(home.facts));
  const waiting = [
    ...explanations.cardHolds.parts,
    ...explanations.outboundHolds.parts,
    ...explanations.notYetAvailable.parts,
  ];
  const nextArrival = explanations.notYetAvailable.parts
    .flatMap((part) => (part.kind === "pull" ? [part.availableAt] : []))
    .sort((a, b) => a.getTime() - b.getTime())[0];

  return (
    <>
      <PageHeader
        title={home.name}
        subtitle={
          <>
            Balances as of <When at={home.facts.now} />
          </>
        }
        actions={
          home.deposit !== null ? (
            <Link
              href="/app/account"
              className="inline-flex h-10 items-center gap-2 rounded-full border border-border bg-surface px-4 text-[13px] font-medium hover:bg-surface-muted"
            >
              <Icon name="account" size={16} />
              USD account ••{home.deposit.accountNumberLastFour}
            </Link>
          ) : null
        }
      />

      {notice !== null ? (
        <div className="mb-5">
          <Notice tone="done">{notice}</Notice>
        </div>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
        <Card labelledBy="available-heading" className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <h2
                id="available-heading"
                className="text-[14px] font-medium text-ink-muted"
              >
                {FIGURE_WORDS.available.name}
              </h2>
              <SandboxBadge kind="live" />
            </div>
            <p>
              <HeroAmount cents={balance.available} />
            </p>
            {balance.overdrawn ? (
              <p role="alert" className="font-medium text-problem">
                Overdrawn by {formatUsd(-balance.available)}
              </p>
            ) : null}
            <p className="text-[13px] text-ink-muted">
              Available = Recorded − Card holds − Payments in progress −
              Arriving.{" "}
              <Link href="/app/balance" className="font-medium text-link">
                See the entries behind this number
              </Link>
            </p>
          </div>

          <div className="flex gap-3">
            <ActionButton
              href="/app/payments"
              icon="send"
              label="Send"
              primary
            />
            <ActionButton href="/app/account" icon="receive" label="Get paid" />
            <ActionButton
              href="/app/activity"
              icon="activity"
              label="Activity"
            />
            <ActionButton href="/app/balance" icon="info" label="Explain" />
          </div>

          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Tile
              label={FIGURE_WORDS.recorded.name}
              cents={balance.recorded}
              deduct={false}
              note="All money that has moved"
              href="/app/balance#recorded"
              swatch="bg-ink"
            />
            <Tile
              label={FIGURE_WORDS.cardHolds.name}
              cents={balance.cardHolds}
              deduct
              note={`${explanations.cardHolds.parts.length} awaiting settlement`}
              href="/app/balance#cardHolds"
              swatch="held-stripes"
            />
            <Tile
              label={FIGURE_WORDS.outboundHolds.name}
              cents={balance.outboundHolds}
              deduct
              note={`${explanations.outboundHolds.parts.length} being sent`}
              href="/app/balance#outboundHolds"
              swatch="bg-accent"
            />
            <Tile
              label="Arriving"
              cents={balance.notYetAvailable}
              deduct
              note={
                nextArrival === undefined ? (
                  "Nothing arriving"
                ) : (
                  <>
                    Available <Short at={nextArrival} />
                  </>
                )
              }
              href="/app/balance#notYetAvailable"
              swatch="arriving-dashes"
            />
          </div>

          <div className="border-t border-border-row pt-5">
            <CardTitle
              action={
                <Link
                  href="/app/activity"
                  className="text-[13px] font-medium text-link"
                >
                  See all
                </Link>
              }
            >
              Recent activity
            </CardTitle>
            <ActivityList days={days} limit={8} />
          </div>
        </Card>

        <div className="flex flex-col gap-5">
          <InProgress parts={waiting} />
          <WhereItIs balance={balance} />
          {home.deposit !== null ? (
            <Card labelledBy="deposit-heading">
              <CardTitle
                id="deposit-heading"
                action={
                  <Link
                    href="/app/account"
                    className="text-[13px] font-medium text-link"
                  >
                    Details
                  </Link>
                }
              >
                Get paid by ACH
              </CardTitle>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
                <dt className="text-ink-muted">Routing</dt>
                <dd className="text-right font-medium">
                  {home.deposit.routingNumber}
                </dd>
                <dt className="text-ink-muted">Account</dt>
                <dd className="text-right font-medium">
                  ••••{home.deposit.accountNumberLastFour}
                </dd>
              </dl>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
