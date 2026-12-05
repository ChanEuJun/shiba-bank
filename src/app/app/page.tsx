import { requireRole } from "@/auth/session";
import { activityOf, groupByDay } from "@/core/activity";
import { explainBreakdown } from "@/core/explain";
import { formatUsd } from "@/core/money";
import { scopedTo } from "@/db/scoped";
import { DepositAccount } from "./_components/deposit-account";
import {
  DayHeading,
  ExplainDrawer,
  signedUsd,
  statusWords,
  When,
} from "./_components/owner-words";

export default async function OwnerHome() {
  const session = await requireRole("owner");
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
  const holds = [
    ...explanations.cardHolds.parts,
    ...explanations.outboundHolds.parts,
  ].filter((part) => part.kind === "hold");

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold">{home.name}</h1>
        <p className="text-[13px] text-ink-muted">
          As of <When at={home.facts.now} />
        </p>
      </header>

      {home.deposit !== null ? (
        <DepositAccount
          providerRef={home.deposit.providerRef}
          routingNumber={home.deposit.routingNumber}
          accountNumberLastFour={home.deposit.accountNumberLastFour}
        />
      ) : null}

      <section aria-labelledby="available-heading" className="flex flex-col">
        <h2 id="available-heading" className="text-[14px] text-ink-muted">
          Available
        </h2>
        <p className="text-[48px] font-semibold leading-tight">
          {formatUsd(balance.available)}
        </p>
        {balance.overdrawn ? (
          <p role="alert" className="text-problem">
            Overdrawn by {formatUsd(-balance.available)}
          </p>
        ) : null}
        <ExplainDrawer
          question={`How did we get ${formatUsd(balance.available)}?`}
          explanation={explanations.available}
        />
      </section>

      <section aria-labelledby="breakdown-heading" className="flex flex-col">
        <h2 id="breakdown-heading" className="mb-2 text-[18px] font-semibold">
          How it adds up
        </h2>
        <div className="flex justify-between">
          <span>Recorded balance</span>
          <span>{formatUsd(balance.recorded)}</span>
        </div>
        <ExplainDrawer
          question={`What makes up ${formatUsd(balance.recorded)}?`}
          explanation={explanations.recorded}
        />
        <div className="mt-4 flex justify-between">
          <span>Held by card purchases</span>
          <span>{`−${formatUsd(balance.cardHolds)}`}</span>
        </div>
        <ExplainDrawer
          question="Which purchases are held?"
          explanation={explanations.cardHolds}
        />
        <div className="mt-4 flex justify-between">
          <span>Payments being sent</span>
          <span>{`−${formatUsd(balance.outboundHolds)}`}</span>
        </div>
        <ExplainDrawer
          question="Which payments are being sent?"
          explanation={explanations.outboundHolds}
        />
        <div className="mt-4 flex justify-between">
          <span>Deposits not yet spendable</span>
          <span>{`−${formatUsd(balance.notYetAvailable)}`}</span>
        </div>
        <ExplainDrawer
          question="Which deposits are not yet spendable?"
          explanation={explanations.notYetAvailable}
        />
        <div className="mt-4 flex justify-between border-t border-border-strong pt-2 font-semibold">
          <span>Available</span>
          <span>{formatUsd(balance.available)}</span>
        </div>
      </section>

      <section aria-labelledby="holds-heading" className="flex flex-col">
        <h2 id="holds-heading" className="mb-2 text-[18px] font-semibold">
          Holds
        </h2>
        {holds.length === 0 ? (
          <p className="text-ink-muted">Nothing is on hold.</p>
        ) : (
          <ul className="flex flex-col">
            {holds.map((hold) => (
              <li
                key={hold.id}
                className="flex items-baseline justify-between border-b border-border-row py-2"
              >
                <span className="flex flex-col">
                  <span>{hold.label}</span>
                  <span className="text-[12px] text-ink-muted">
                    {hold.expiresAt === null ? (
                      "Released when the payment is sent"
                    ) : (
                      <>
                        Expires <When at={hold.expiresAt} />
                      </>
                    )}
                  </span>
                </span>
                <span>{formatUsd(hold.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="activity-heading" id="activity">
        <h2 id="activity-heading" className="mb-2 text-[18px] font-semibold">
          Activity
        </h2>
        {days.length === 0 ? (
          <p className="text-ink-muted">No activity yet.</p>
        ) : (
          days.map((group) => (
            <div key={group.day} className="mb-6">
              <h3 className="mb-1 text-[13px] text-ink-muted">
                <DayHeading day={group.day} />
              </h3>
              <ul className="flex flex-col">
                {group.items.map((item, index) => (
                  <li
                    key={`${item.key}-${index}`}
                    className="border-b border-border-row py-2"
                  >
                    <a
                      href={`/app/activity/${item.key}`}
                      className="flex items-baseline justify-between"
                    >
                      <span className="flex flex-col">
                        <span>{item.title}</span>
                        <span className="text-[12px] text-ink-muted">
                          {statusWords(item.status)}
                        </span>
                      </span>
                      <span
                        className={
                          item.headline > 0n ? "text-money-in" : "text-ink"
                        }
                      >
                        {signedUsd(item.headline)}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
