import { notFound } from "next/navigation";
import { requireRole } from "@/auth/session";
import { formatUsd } from "@/core/money";
import { loadAuthorisations, loadTimeline } from "@/db/ops-read";
import { snapshot } from "@/db/sim";
import { OutcomeBadge, TimelineTable } from "../../../_components/ops-ui";
import {
  advanceClockAction,
  authoriseAction,
  clearingAction,
  resendAction,
  reversalAction,
} from "../actions";

const STEP_LABEL: Record<string, string> = {
  create: "Create and fund",
  authorise: "Authorisation",
  clearing: "Clearing",
  reversal: "Reversal",
  advance: "Advance clock",
  resend: "Send settlement again",
};

const FIELD =
  "max-w-[12rem] rounded border border-border-strong bg-surface px-2 py-1";
const NUMBER = "w-20 rounded border border-border-strong bg-surface px-2 py-1";
const BUTTON =
  "w-fit rounded bg-button px-3 py-1 text-white hover:bg-button-hover disabled:opacity-50";

function first(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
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
  const step = first(query.step);
  const outcome = first(query.outcome);
  const error = first(query.error);
  const events = timeline?.rows ?? [];
  const resendable = [...events]
    .reverse()
    .filter((row) => row.outcome !== "duplicate" && row.outcome !== "conflict");
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-[20px] font-semibold">
        Scenario runner: {state.name}
      </h1>
      <p>
        <a className="text-link underline" href={`/ops/timeline/${businessId}`}>
          Account timeline
        </a>{" "}
        |{" "}
        <a className="text-link underline" href="/ops/scenario">
          Other businesses
        </a>
      </p>

      {step !== null ? (
        <output className="rounded border border-border-strong bg-surface p-3">
          Last step: {STEP_LABEL[step] ?? step}.{" "}
          {error !== null ? (
            <span className="text-problem">
              Refused: {error.replaceAll("_", " ")}.
            </span>
          ) : outcome !== null ? (
            <>
              Outcome: <OutcomeBadge outcome={outcome} />
            </>
          ) : null}
        </output>
      ) : null}

      <dl className="grid max-w-md grid-cols-[14rem_1fr] gap-y-1">
        <dt className="text-ink-muted">Simulated now</dt>
        <dd>{state.balances.now}</dd>
        <dt className="text-ink-muted">Recorded</dt>
        <dd>{formatUsd(BigInt(state.balances.recorded))}</dd>
        <dt className="text-ink-muted">Held by card purchases</dt>
        <dd>{formatUsd(BigInt(state.balances.cardHolds))}</dd>
        <dt className="text-ink-muted">Payments being sent</dt>
        <dd>{formatUsd(BigInt(state.balances.outboundHolds))}</dd>
        <dt className="text-ink-muted">Deposits not yet available</dt>
        <dd>{formatUsd(BigInt(state.balances.notYetAvailable))}</dd>
        <dt className="font-semibold">Available</dt>
        <dd className="font-semibold">
          {formatUsd(BigInt(state.balances.available))}
        </dd>
      </dl>

      <div className="grid gap-6 md:grid-cols-2">
        <form action={authoriseAction} className="flex flex-col gap-2">
          <h2 className="text-[16px] font-semibold">
            1. Authorise a card purchase
          </h2>
          <input type="hidden" name="businessId" value={businessId} />
          <label className="flex flex-col gap-1">
            Amount in dollars
            <input
              name="amount"
              required
              defaultValue="80.00"
              className={FIELD}
            />
          </label>
          <button type="submit" className={BUTTON}>
            Authorise
          </button>
        </form>

        <form action={advanceClockAction} className="flex flex-col gap-2">
          <h2 className="text-[16px] font-semibold">Advance the clock</h2>
          <input type="hidden" name="businessId" value={businessId} />
          <div className="flex gap-3">
            <label className="flex flex-col gap-1">
              Days
              <input
                name="days"
                type="number"
                min={0}
                defaultValue={2}
                className={NUMBER}
              />
            </label>
            <label className="flex flex-col gap-1">
              Hours
              <input
                name="hours"
                type="number"
                min={0}
                defaultValue={0}
                className={NUMBER}
              />
            </label>
            <label className="flex flex-col gap-1">
              Minutes
              <input
                name="minutes"
                type="number"
                min={0}
                defaultValue={0}
                className={NUMBER}
              />
            </label>
          </div>
          <button type="submit" className={BUTTON}>
            Advance clock
          </button>
        </form>

        <form action={clearingAction} className="flex flex-col gap-2">
          <h2 className="text-[16px] font-semibold">
            2. Clear an authorisation
          </h2>
          <input type="hidden" name="businessId" value={businessId} />
          <label className="flex flex-col gap-1">
            Authorisation
            <select name="authorizationToken" required className={FIELD}>
              {authorisations.map((auth) => (
                <option key={auth.token} value={auth.token}>
                  {formatUsd(auth.amount)} {auth.state} {auth.token.slice(-8)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Cleared amount in dollars
            <input
              name="amount"
              required
              defaultValue="65.00"
              className={FIELD}
            />
          </label>
          <button
            type="submit"
            className={BUTTON}
            disabled={authorisations.length === 0}
          >
            Clear
          </button>
        </form>

        <form action={resendAction} className="flex flex-col gap-2">
          <h2 className="text-[16px] font-semibold">Send settlement again</h2>
          <input type="hidden" name="businessId" value={businessId} />
          <label className="flex flex-col gap-1">
            Event to deliver again
            <select name="eventId" required className={FIELD}>
              {resendable.map((row) => (
                <option key={row.deliveryId} value={row.providerEventId}>
                  {row.eventType.replaceAll("_", " ")}{" "}
                  {row.providerEventId.slice(-8)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className={BUTTON}
            disabled={resendable.length === 0}
          >
            Send again
          </button>
        </form>

        <form action={reversalAction} className="flex flex-col gap-2">
          <h2 className="text-[16px] font-semibold">
            3. Reverse a settled charge
          </h2>
          <input type="hidden" name="businessId" value={businessId} />
          <label className="flex flex-col gap-1">
            Authorisation
            <select name="authorizationToken" required className={FIELD}>
              {authorisations.map((auth) => (
                <option key={auth.token} value={auth.token}>
                  {formatUsd(auth.amount)} {auth.state} {auth.token.slice(-8)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Reversed amount in dollars
            <input
              name="amount"
              required
              defaultValue="65.00"
              className={FIELD}
            />
          </label>
          <button
            type="submit"
            className={BUTTON}
            disabled={authorisations.length === 0}
          >
            Reverse
          </button>
        </form>
      </div>

      <TimelineTable
        rows={events}
        caption="Outcome and balances after every step"
      />
    </section>
  );
}
