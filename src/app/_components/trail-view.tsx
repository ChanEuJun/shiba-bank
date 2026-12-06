import type { ReactNode } from "react";
import { formatUsd } from "@/core/money";
import type { DeliveryOutcome } from "@/core/timeline";
import type { EventTrail } from "@/db/ops-read";
import {
  BALANCE_HEAD,
  Cell,
  EmptyRow,
  formatInstant,
  Mono,
  OutcomeBadge,
  Table,
} from "./ops-ui";
import { Card, CardTitle } from "./ui";

const WHY: Record<DeliveryOutcome, string> = {
  applied: "We applied this event. The holds and entries below came from it.",
  parked:
    "We parked this event: it arrived before something it depends on. Nothing is applied until that arrives.",
  stale:
    "We ignored this event as stale: a newer state was already applied, so it changed nothing.",
  duplicate:
    "We had already seen this event id with the same payload, so nothing was applied a second time.",
  conflict:
    "This event id arrived again with a different payload. We kept the first and applied nothing from this one.",
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

function Step({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardTitle>
        <span className="flex items-center gap-2.5">
          <span className="flex size-6 items-center justify-center rounded-full bg-surface-inline text-[12px] font-semibold">
            {n}
          </span>
          {title}
        </span>
      </CardTitle>
      <div className="flex flex-col gap-3">{children}</div>
    </Card>
  );
}

export function TrailView({ trail }: { trail: EventTrail }) {
  const balances = trail.balancesAfter;
  return (
    <article className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] border border-border bg-surface shadow-card px-4 py-3">
        <OutcomeBadge outcome={trail.decision} />
        <p className="min-w-0 flex-1">{WHY[trail.decision]}</p>
        <span className="text-[12px] text-ink-subtle">
          Stored status <Mono>{trail.status}</Mono>
        </span>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Step n={1} title="Provider event">
          <dl className="grid grid-cols-[10rem_minmax(0,1fr)] gap-x-4 gap-y-2">
            <Fact label="Event">
              {trail.eventType.replaceAll("_", " ")} from {trail.provider}
            </Fact>
            <Fact label="Provider event id">
              <Mono>{trail.providerEventId}</Mono>
            </Fact>
            <Fact label="Business">
              {trail.businessId === null ? (
                <span className="text-ink-subtle">
                  Not matched to a business
                </span>
              ) : (
                <a
                  className="text-link hover:underline"
                  href={`/ops/timeline/${trail.businessId}`}
                >
                  {trail.businessName} · timeline
                </a>
              )}
            </Fact>
            <Fact label="Occurred">
              {trail.occurredAt ? formatInstant(trail.occurredAt) : "Unknown"}
            </Fact>
            <Fact label="Received">{formatInstant(trail.receivedAt)}</Fact>
          </dl>
        </Step>

        <Step n={2} title="Our decision">
          {trail.authorisation ? (
            <p>
              Authorisation{" "}
              <a
                className="font-mono text-[13px] text-link hover:underline"
                href={`/ops/authorisations/${encodeURIComponent(trail.authorisation.token)}`}
              >
                {trail.authorisation.token}
              </a>{" "}
              on card ending {trail.authorisation.lastFour}:{" "}
              <span className="font-semibold tabular-nums">
                {formatUsd(trail.authorisation.amount)}
              </span>
              , {trail.authorisation.decision}
              {trail.authorisation.declineReason
                ? ` (${trail.authorisation.declineReason})`
                : ""}
              , now {trail.authorisation.state}.
            </p>
          ) : null}
          {trail.transferSteps.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {trail.transferSteps.map((step) => (
                <li
                  key={`${step.from}-${step.to}`}
                  className="flex items-center gap-2"
                >
                  <Mono>{step.from ?? "none"}</Mono>
                  <span aria-hidden="true">→</span>
                  <Mono>{step.to}</Mono>
                  {step.inferred ? (
                    <span className="text-[12px] text-ink-subtle">
                      inferred, no money posted
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {trail.authorisation === null && trail.transferSteps.length === 0 ? (
            <p className="text-ink-muted">No authorisation or transfer step.</p>
          ) : null}
        </Step>
      </div>

      <Step n={3} title="Holds and hold events">
        {trail.holds.length === 0 ? (
          <p className="text-ink-muted">This event touched no hold.</p>
        ) : (
          trail.holds.map((hold) => (
            <Table
              key={hold.holdId}
              caption={`Hold ${hold.holdId} · ${hold.source.replaceAll("_", " ")} ${hold.sourceRef} · ${formatUsd(hold.amount)} placed ${formatInstant(hold.placedAt)}`}
              head={["Hold event", "Amount", "Effective", "From this event"]}
            >
              {hold.events.length === 0 ? (
                <EmptyRow span={4}>None yet</EmptyRow>
              ) : (
                hold.events.map((event) => (
                  <tr
                    key={`${event.type}-${event.effectiveAt.toISOString()}-${event.amount}`}
                    className={event.fromThisEvent ? "bg-accent-soft" : ""}
                  >
                    <Cell>{event.type}</Cell>
                    <Cell money>
                      {event.amount === null ? "" : formatUsd(event.amount)}
                    </Cell>
                    <Cell>{formatInstant(event.effectiveAt)}</Cell>
                    <Cell>{event.fromThisEvent ? "Yes" : "No"}</Cell>
                  </tr>
                ))
              )}
            </Table>
          ))
        )}
      </Step>

      <Step n={4} title="Journal entries and lines">
        {trail.entries.length === 0 ? (
          <p className="text-ink-muted">This event posted no entry.</p>
        ) : (
          trail.entries.map((entry) => (
            <div key={entry.entryId} className="flex flex-col gap-2">
              <Table
                caption={`Entry ${entry.entryId} · ${entry.kind.replaceAll("_", " ")} · effective ${formatInstant(entry.effectiveAt)}`}
                head={["Account", "Debit", "Credit"]}
              >
                {entry.lines.map((line) => (
                  <tr key={`${line.account}-${line.direction}`}>
                    <Cell>
                      <Mono>{line.account}</Mono>
                    </Cell>
                    <Cell money>
                      {line.direction === "debit" ? formatUsd(line.amount) : ""}
                    </Cell>
                    <Cell money>
                      {line.direction === "credit"
                        ? formatUsd(line.amount)
                        : ""}
                    </Cell>
                  </tr>
                ))}
              </Table>
              {entry.links.map((link) => (
                <p
                  key={`${link.kind}-${link.entryId}-${link.direction}`}
                  className="rounded-2xl bg-surface-muted px-3 py-2 text-[13px]"
                >
                  {link.direction === "from"
                    ? `${link.kind} entry ${link.entryId}`
                    : `Is ${link.kind} by entry ${link.entryId}`}
                  : {formatUsd(link.amount)}
                </p>
              ))}
            </div>
          ))
        )}
      </Step>

      <Step n={5} title="Balances after this event">
        {balances === null ? (
          <p className="text-ink-muted">No business, so no balances.</p>
        ) : (
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {BALANCE_HEAD.map((label, index) => {
              const value = [
                balances.recorded,
                balances.cardHolds,
                balances.outboundHolds,
                balances.notYetAvailable,
                balances.available,
              ][index];
              return (
                <div
                  key={label}
                  className="flex flex-col gap-1 rounded-2xl bg-surface-muted px-3 py-2.5"
                >
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    {label}
                  </dt>
                  <dd className="text-[16px] font-semibold tabular-nums">
                    {value === undefined ? "" : formatUsd(value)}
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
      </Step>

      <Step n={6} title="Evidence">
        <p>
          Raw payload SHA-256: <Mono>{trail.payloadSha256}</Mono>
        </p>
        <Table
          caption="Deliveries of this event"
          head={["Delivery", "Channel", "Outcome", "Received"]}
        >
          {trail.deliveries.length === 0 ? (
            <EmptyRow span={4}>None logged</EmptyRow>
          ) : (
            trail.deliveries.map((delivery) => (
              <tr key={delivery.deliveryId}>
                <Cell>
                  <Mono>{delivery.deliveryId}</Mono>
                </Cell>
                <Cell>{delivery.channel}</Cell>
                <Cell>
                  <OutcomeBadge outcome={delivery.outcome} />
                </Cell>
                <Cell>{formatInstant(delivery.at)}</Cell>
              </tr>
            ))
          )}
        </Table>
        <details className="group">
          <summary className="cursor-pointer text-[13px] font-medium text-link">
            Stored payload (card numbers masked)
          </summary>
          <pre className="mt-2 max-h-[480px] overflow-auto rounded-2xl bg-dark p-4 font-mono text-[12px] leading-relaxed text-white/90">
            {JSON.stringify(trail.payload, null, 2)}
          </pre>
        </details>
      </Step>
    </article>
  );
}
