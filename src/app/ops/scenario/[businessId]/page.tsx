import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { requireRole } from "@/auth/session";
import { formatUsd } from "@/core/money";
import { listArmedFaults } from "@/db/faults";
import { loadAuthorisations, loadTimeline } from "@/db/ops-read";
import { snapshot } from "@/db/sim";
import { OutcomeBadge, TimelineTable } from "../../../_components/ops-ui";
import {
  BUTTON_PRIMARY,
  BUTTON_SECONDARY,
  FIELD,
  KpiStrip,
  KpiTile,
  Notice,
  PageHeader,
  SandboxBadge,
} from "../../../_components/ui";
import { LiveClock } from "../_components/live-clock";
import {
  armDropAction,
  armSkewAction,
  authoriseAction,
  clearingAction,
  moveClockAction,
  resendAction,
  reversalAction,
} from "../actions";

const STEP_LABEL: Record<string, string> = {
  create: "Create and fund",
  authorise: "Authorisation",
  clearing: "Clearing",
  reversal: "Reversal",
  clock: "Move clock",
  resend: "Send settlement again",
  fault: "Fault switch",
};

function first(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
}

function StepCard({
  n,
  title,
  hint,
  simulated,
  children,
}: {
  n?: number;
  title: string;
  hint: string;
  simulated?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-border bg-surface shadow-card p-[var(--pad-card)]">
      <div className="flex items-start justify-between gap-3">
        <h2 className="flex items-center gap-2.5 text-[15px] font-semibold">
          <span
            className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold ${
              n === undefined ? "bg-surface-inline" : "bg-button text-white"
            }`}
          >
            {n ?? "·"}
          </span>
          {title}
        </h2>
        {simulated === true ? <SandboxBadge kind="simulated" /> : null}
      </div>
      <p className="text-[13px] text-ink-muted">{hint}</p>
      {children}
    </section>
  );
}

function Labelled({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label
        htmlFor={htmlFor}
        className="text-[12px] font-medium text-ink-muted"
      >
        {label}
      </label>
      {children}
    </div>
  );
}

export default async function ScenarioRunner({
  params,
  searchParams,
}: PageProps<"/ops/scenario/[businessId]">) {
  await requireRole("ops");
  const { businessId } = await params;
  if (!/^[0-9]{1,18}$/.test(businessId)) {
    notFound();
  }
  const query = await searchParams;
  const state = await snapshot(businessId);
  if (!state.ok) {
    notFound();
  }
  const timeline = await loadTimeline(businessId);
  const authorisations = await loadAuthorisations(businessId);
  const armedFaults = await listArmedFaults(businessId);
  const step = first(query.step);
  const outcome = first(query.outcome);
  const error = first(query.error);
  const events = timeline?.rows ?? [];
  const resendable = [...events]
    .reverse()
    .filter((row) => row.outcome !== "duplicate" && row.outcome !== "conflict");
  const balances = state.balances;
  const authOptions = authorisations.map((auth) => (
    <option key={auth.token} value={auth.token}>
      {formatUsd(auth.amount)} {auth.state} {auth.token.slice(-8)}
    </option>
  ));
  return (
    <>
      <PageHeader
        back={{ href: "/ops/scenario", label: "Scenario runner" }}
        title={state.name}
        actions={
          <a className={BUTTON_SECONDARY} href={`/ops/timeline/${businessId}`}>
            Account timeline
          </a>
        }
      />

      {step !== null ? (
        <output className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface px-4 py-3">
          <span className="font-medium">
            Last step: {STEP_LABEL[step] ?? step}
          </span>
          {error !== null ? (
            <span className="text-problem">
              Refused: {error.replaceAll("_", " ")}.
            </span>
          ) : outcome !== null ? (
            <OutcomeBadge outcome={outcome} />
          ) : null}
        </output>
      ) : null}

      <KpiStrip>
        <KpiTile
          label="Available"
          value={formatUsd(BigInt(balances.available))}
          tone="done"
        />
        <KpiTile
          label="Recorded"
          value={formatUsd(BigInt(balances.recorded))}
          tone="neutral"
        />
        <KpiTile
          label="Held by card purchases"
          value={formatUsd(BigInt(balances.cardHolds))}
          tone="held"
        />
        <KpiTile
          label="Payments being sent"
          value={formatUsd(BigInt(balances.outboundHolds))}
          tone="held"
        />
        <KpiTile
          label="Deposits not yet available"
          value={formatUsd(BigInt(balances.notYetAvailable))}
          tone="arriving"
        />
      </KpiStrip>

      <div className="mb-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <StepCard
          n={1}
          title="Authorise a card purchase"
          hint="Places a card hold. Recorded balance does not change."
        >
          <form action={authoriseAction} className="flex items-end gap-2">
            <input type="hidden" name="businessId" value={businessId} />
            <Labelled label="Amount in dollars" htmlFor="auth-amount">
              <input
                id="auth-amount"
                name="amount"
                required
                defaultValue="80.00"
                className={FIELD}
              />
            </Labelled>
            <button type="submit" className={BUTTON_PRIMARY}>
              Authorise
            </button>
          </form>
        </StepCard>

        <StepCard
          n={2}
          title="Clear an authorisation"
          hint="Settles the hold. The cleared amount may differ from the authorised one."
        >
          <form action={clearingAction} className="flex flex-col gap-2">
            <input type="hidden" name="businessId" value={businessId} />
            <Labelled label="Authorisation" htmlFor="clear-token">
              <select
                id="clear-token"
                name="authorizationToken"
                required
                className={FIELD}
              >
                {authOptions}
              </select>
            </Labelled>
            <div className="flex items-end gap-2">
              <Labelled
                label="Cleared amount in dollars"
                htmlFor="clear-amount"
              >
                <input
                  id="clear-amount"
                  name="amount"
                  required
                  defaultValue="65.00"
                  className={FIELD}
                />
              </Labelled>
              <button
                type="submit"
                className={BUTTON_PRIMARY}
                disabled={authorisations.length === 0}
              >
                Clear
              </button>
            </div>
          </form>
        </StepCard>

        <StepCard
          n={3}
          title="Reverse a settled charge"
          hint="Adds a reversal linked to the original charge. The original is kept."
        >
          <form action={reversalAction} className="flex flex-col gap-2">
            <input type="hidden" name="businessId" value={businessId} />
            <Labelled label="Authorisation" htmlFor="reverse-token">
              <select
                id="reverse-token"
                name="authorizationToken"
                required
                className={FIELD}
              >
                {authOptions}
              </select>
            </Labelled>
            <div className="flex items-end gap-2">
              <Labelled
                label="Reversed amount in dollars"
                htmlFor="reverse-amount"
              >
                <input
                  id="reverse-amount"
                  name="amount"
                  required
                  defaultValue="65.00"
                  className={FIELD}
                />
              </Labelled>
              <button
                type="submit"
                className={BUTTON_PRIMARY}
                disabled={authorisations.length === 0}
              >
                Reverse
              </button>
            </div>
          </form>
        </StepCard>

        <StepCard
          title="Move the clock"
          hint="Moves this test business's clock forward, so holds expire and deposits become available, or back again, no earlier than real time."
          simulated
        >
          <LiveClock
            initialNow={balances.now}
            offsetSeconds={state.clockOffsetSeconds}
          />
          <form action={moveClockAction} className="flex flex-col gap-2">
            <input type="hidden" name="businessId" value={businessId} />
            <div className="flex items-end gap-2">
              <Labelled label="Days" htmlFor="advance-days">
                <input
                  id="advance-days"
                  name="days"
                  type="number"
                  min={0}
                  defaultValue={2}
                  className={FIELD}
                />
              </Labelled>
              <Labelled label="Hours" htmlFor="advance-hours">
                <input
                  id="advance-hours"
                  name="hours"
                  type="number"
                  min={0}
                  defaultValue={0}
                  className={FIELD}
                />
              </Labelled>
              <Labelled label="Minutes" htmlFor="advance-minutes">
                <input
                  id="advance-minutes"
                  name="minutes"
                  type="number"
                  min={0}
                  defaultValue={0}
                  className={FIELD}
                />
              </Labelled>
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                name="direction"
                value="forward"
                className={`${BUTTON_SECONDARY} flex-1`}
              >
                Forward
              </button>
              <button
                type="submit"
                name="direction"
                value="back"
                className={`${BUTTON_SECONDARY} flex-1`}
              >
                Back
              </button>
            </div>
          </form>
        </StepCard>

        <StepCard
          title="Send settlement again"
          hint="Delivers an event a second time. It should be logged as a duplicate and change nothing."
        >
          <form action={resendAction} className="flex items-end gap-2">
            <input type="hidden" name="businessId" value={businessId} />
            <Labelled label="Event to deliver again" htmlFor="resend-event">
              <select
                id="resend-event"
                name="eventId"
                required
                className={FIELD}
              >
                {resendable.map((row) => (
                  <option key={row.deliveryId} value={row.providerEventId}>
                    {row.eventType.replaceAll("_", " ")}{" "}
                    {row.providerEventId.slice(-8)}
                  </option>
                ))}
              </select>
            </Labelled>
            <button
              type="submit"
              className={BUTTON_SECONDARY}
              disabled={resendable.length === 0}
            >
              Send again
            </button>
          </form>
        </StepCard>

        <StepCard
          title="SIMULATED FAULT switches"
          hint="Test businesses only. Drop the next inbound delivery, or skew the next ledger amount."
          simulated
        >
          {armedFaults.length > 0 ? (
            <Notice tone="held">
              {armedFaults.map((fault) => (
                <span key={fault.id} className="block">
                  Armed: {fault.kind.replaceAll("_", " ")}
                  {fault.params.skewCents !== undefined
                    ? ` (+${fault.params.skewCents} cents)`
                    : ""}
                </span>
              ))}
            </Notice>
          ) : (
            <p className="text-[13px] text-ink-subtle">No fault armed.</p>
          )}
          <form action={armDropAction}>
            <input type="hidden" name="businessId" value={businessId} />
            <button type="submit" className={`${BUTTON_SECONDARY} w-full`}>
              Drop next webhook
            </button>
          </form>
          <form action={armSkewAction} className="flex items-end gap-2">
            <input type="hidden" name="businessId" value={businessId} />
            <Labelled label="Skew dollars" htmlFor="skew-dollars">
              <input
                id="skew-dollars"
                name="skewDollars"
                required
                defaultValue="1.00"
                className={FIELD}
              />
            </Labelled>
            <button type="submit" className={BUTTON_SECONDARY}>
              Skew next
            </button>
          </form>
          <p className="text-[12px] text-ink-subtle">
            After arming a fault, run a step, then open{" "}
            <a className="text-link hover:underline" href="/ops/breaks">
              Reconciliation
            </a>{" "}
            and run recon.
          </p>
        </StepCard>
      </div>

      <TimelineTable
        rows={events}
        caption="Outcome and balances after every step"
      />
    </>
  );
}
