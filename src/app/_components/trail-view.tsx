import { formatUsd } from "@/core/money";
import type { EventTrail } from "@/db/ops-read";
import {
  BALANCE_HEAD,
  Cell,
  formatInstant,
  OutcomeBadge,
  Table,
} from "./ops-ui";

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-[16px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function TrailView({ trail }: { trail: EventTrail }) {
  return (
    <article className="flex flex-col gap-6">
      <Section title="1. Provider event">
        <dl className="grid grid-cols-[12rem_1fr] gap-y-1">
          <dt className="text-ink-muted">Event</dt>
          <dd>
            {trail.eventType.replaceAll("_", " ")} from {trail.provider}
          </dd>
          <dt className="text-ink-muted">Provider event id</dt>
          <dd className="font-mono text-[13px]">{trail.providerEventId}</dd>
          <dt className="text-ink-muted">Business</dt>
          <dd>
            {trail.businessId === null ? (
              "Not matched to a business"
            ) : (
              <a
                className="text-link underline"
                href={`/ops/timeline/${trail.businessId}`}
              >
                {trail.businessName} (timeline)
              </a>
            )}
          </dd>
          <dt className="text-ink-muted">Occurred</dt>
          <dd>
            {trail.occurredAt ? formatInstant(trail.occurredAt) : "Unknown"}
          </dd>
          <dt className="text-ink-muted">Received</dt>
          <dd>{formatInstant(trail.receivedAt)}</dd>
        </dl>
      </Section>

      <Section title="2. Our decision">
        <p>
          <OutcomeBadge outcome={trail.decision} /> Stored status:{" "}
          <span className="font-mono">{trail.status}</span>
        </p>
        {trail.authorisation ? (
          <p>
            Authorisation{" "}
            <a
              className="text-link underline"
              href={`/ops/authorisations/${encodeURIComponent(trail.authorisation.token)}`}
            >
              {trail.authorisation.token}
            </a>{" "}
            on card ending {trail.authorisation.lastFour}:{" "}
            {formatUsd(trail.authorisation.amount)},{" "}
            {trail.authorisation.decision}
            {trail.authorisation.declineReason
              ? ` (${trail.authorisation.declineReason})`
              : ""}
            , now {trail.authorisation.state}.
          </p>
        ) : null}
        {trail.transferSteps.length > 0 ? (
          <ul className="list-disc pl-6">
            {trail.transferSteps.map((step) => (
              <li key={`${step.from}-${step.to}`}>
                Transfer {step.from ?? "none"} to {step.to}
                {step.inferred ? " (inferred, no money posted)" : ""}
              </li>
            ))}
          </ul>
        ) : null}
      </Section>

      <Section title="3. Holds and hold events">
        {trail.holds.length === 0 ? (
          <p className="text-ink-muted">This event touched no hold.</p>
        ) : (
          trail.holds.map((hold) => (
            <Table
              key={hold.holdId}
              caption={`Hold ${hold.holdId}: ${hold.source.replaceAll("_", " ")} ${hold.sourceRef}, ${formatUsd(hold.amount)} placed ${formatInstant(hold.placedAt)}`}
              head={["Hold event", "Amount", "Effective", "From this event"]}
            >
              {hold.events.length === 0 ? (
                <tr>
                  <Cell>none yet</Cell>
                  <Cell>{""}</Cell>
                  <Cell>{""}</Cell>
                  <Cell>{""}</Cell>
                </tr>
              ) : (
                hold.events.map((event) => (
                  <tr
                    key={`${event.type}-${event.effectiveAt.toISOString()}-${event.amount}`}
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
      </Section>

      <Section title="4. Journal entries and lines">
        {trail.entries.length === 0 ? (
          <p className="text-ink-muted">This event posted no entry.</p>
        ) : (
          trail.entries.map((entry) => (
            <div key={entry.entryId} className="flex flex-col gap-1">
              <Table
                caption={`Entry ${entry.entryId}: ${entry.kind.replaceAll("_", " ")}, effective ${formatInstant(entry.effectiveAt)}`}
                head={["Account", "Debit", "Credit"]}
              >
                {entry.lines.map((line) => (
                  <tr key={`${line.account}-${line.direction}`}>
                    <Cell>{line.account}</Cell>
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
                <p key={`${link.kind}-${link.entryId}-${link.direction}`}>
                  {link.direction === "from"
                    ? `${link.kind} entry ${link.entryId}`
                    : `Is ${link.kind} by entry ${link.entryId}`}
                  : {formatUsd(link.amount)}
                </p>
              ))}
            </div>
          ))
        )}
      </Section>

      <Section title="5. Balances after this event">
        {trail.balancesAfter === null ? (
          <p className="text-ink-muted">No business, so no balances.</p>
        ) : (
          <dl className="grid grid-cols-[12rem_1fr] gap-y-1">
            {BALANCE_HEAD.map((label, index) => {
              const balances = trail.balancesAfter;
              const values = [
                balances?.recorded,
                balances?.cardHolds,
                balances?.outboundHolds,
                balances?.notYetAvailable,
                balances?.available,
              ];
              const value = values[index];
              return (
                <div key={label} className="contents">
                  <dt className="text-ink-muted">{label}</dt>
                  <dd>{value === undefined ? "" : formatUsd(value)}</dd>
                </div>
              );
            })}
          </dl>
        )}
      </Section>

      <Section title="6. Evidence">
        <p>
          Raw payload SHA-256:{" "}
          <span className="font-mono text-[13px]">{trail.payloadSha256}</span>
        </p>
        <Table
          caption="Deliveries of this event"
          head={["Delivery", "Channel", "Outcome", "Received"]}
        >
          {trail.deliveries.length === 0 ? (
            <tr>
              <Cell>none logged</Cell>
              <Cell>{""}</Cell>
              <Cell>{""}</Cell>
              <Cell>{""}</Cell>
            </tr>
          ) : (
            trail.deliveries.map((delivery) => (
              <tr key={delivery.deliveryId}>
                <Cell>{delivery.deliveryId}</Cell>
                <Cell>{delivery.channel}</Cell>
                <Cell>
                  <OutcomeBadge outcome={delivery.outcome} />
                </Cell>
                <Cell>{formatInstant(delivery.at)}</Cell>
              </tr>
            ))
          )}
        </Table>
        <details>
          <summary className="cursor-pointer">
            Stored payload (card numbers masked)
          </summary>
          <pre className="overflow-x-auto rounded bg-surface-group p-3 font-mono text-[12px]">
            {JSON.stringify(trail.payload, null, 2)}
          </pre>
        </details>
      </Section>
    </article>
  );
}
