"use client";

import { type ReactNode, useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Icon } from "../../../_components/icons";
import {
  BUTTON_PRIMARY,
  BUTTON_SECONDARY,
  FIELD,
  StatusChip,
  type Tone,
} from "../../../_components/ui";
import {
  type CardActionState,
  clearPurchase,
  makePurchase,
  refundToCard,
} from "../actions";

export type TryAuthorisation = {
  token: string;
  amountText: string;
  amountInput: string;
  merchant: string;
  when: ReactNode;
  statusWords: string;
  tone: Tone;
  clearable: boolean;
};

const IDLE: CardActionState = { status: "idle" };

const RESULT_TONE: Record<
  Exclude<CardActionState["status"], "idle">,
  string
> = {
  ok: "bg-tone-done-bg text-tone-done-ink",
  declined: "bg-tone-problem-bg text-tone-problem-ink",
  error: "border border-border-strong bg-surface-muted text-ink",
};

const AMOUNT_PATTERN = "[0-9,]*(\\.[0-9]{1,2})?";

function run(prev: CardActionState, form: FormData): Promise<CardActionState> {
  switch (form.get("intent")) {
    case "purchase":
      return makePurchase(prev, form);
    case "refund":
      return refundToCard(prev, form);
    case "clear":
      return clearPurchase(prev, form);
    default:
      return Promise.resolve({
        status: "error",
        message: "Choose purchase, refund or clear.",
      });
  }
}

function SubmitButton({
  idle,
  busy,
  disabled,
  className,
}: {
  idle: string;
  busy: string;
  disabled: boolean;
  className: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={disabled} className={className}>
      {pending ? busy : idle}
    </button>
  );
}

function Result({ state }: { state: CardActionState }) {
  if (state.status === "idle") {
    return null;
  }
  return (
    <p
      data-result={state.status}
      className={`flex items-start gap-2 rounded-2xl px-4 py-3 text-[13px] ${RESULT_TONE[state.status]}`}
    >
      <Icon name="info" size={16} className="mt-px shrink-0" />
      {state.message}
    </p>
  );
}

function AmountInput({
  id,
  defaultValue,
}: {
  id: string;
  defaultValue?: string;
}) {
  return (
    <span className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14px] font-medium text-ink-muted">
        $
      </span>
      <input
        id={id}
        name="amount"
        type="text"
        inputMode="decimal"
        required
        autoComplete="off"
        pattern={AMOUNT_PATTERN}
        placeholder="0.00"
        defaultValue={defaultValue}
        className={`${FIELD} pl-7 tabular-nums`}
      />
    </span>
  );
}

function SimulateForm({
  cardId,
  intent,
  title,
  explanation,
  idle,
  busy,
  primary,
  disabled,
  action,
}: {
  cardId: string;
  intent: "purchase" | "refund";
  title: string;
  explanation: string;
  idle: string;
  busy: string;
  primary: boolean;
  disabled: boolean;
  action: (form: FormData) => void;
}) {
  const amountId = `card-${cardId}-${intent}-amount`;
  const merchantId = `card-${cardId}-${intent}-merchant`;
  return (
    <form
      action={action}
      className="flex flex-col gap-3 rounded-2xl bg-surface-muted p-4"
    >
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="cardId" value={cardId} />
      <div className="flex flex-col gap-0.5">
        <h4 className="text-[14px] font-semibold">{title}</h4>
        <p className="text-[12px] text-ink-muted">{explanation}</p>
      </div>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
        <div className="flex flex-col gap-1">
          <label
            htmlFor={amountId}
            className="text-[12px] font-medium text-ink-muted"
          >
            Amount
          </label>
          <AmountInput id={amountId} />
        </div>
        <div className="flex flex-col gap-1">
          <label
            htmlFor={merchantId}
            className="text-[12px] font-medium text-ink-muted"
          >
            Merchant
          </label>
          <input
            id={merchantId}
            name="merchant"
            type="text"
            maxLength={40}
            autoComplete="off"
            placeholder="SHIBA COFFEE"
            className={FIELD}
          />
        </div>
      </div>
      <SubmitButton
        idle={idle}
        busy={busy}
        disabled={disabled}
        className={primary ? BUTTON_PRIMARY : BUTTON_SECONDARY}
      />
    </form>
  );
}

function ClearForm({
  cardId,
  authorisation,
  disabled,
  action,
}: {
  cardId: string;
  authorisation: TryAuthorisation;
  disabled: boolean;
  action: (form: FormData) => void;
}) {
  const amountId = `card-${cardId}-clear-${authorisation.token}`;
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="intent" value="clear" />
      <input type="hidden" name="cardId" value={cardId} />
      <input type="hidden" name="token" value={authorisation.token} />
      <label htmlFor={amountId} className="sr-only">
        Amount to clear for {authorisation.merchant}
      </label>
      <span className="w-[116px]">
        <AmountInput id={amountId} defaultValue={authorisation.amountInput} />
      </span>
      <SubmitButton
        idle="Clear"
        busy="Clearing…"
        disabled={disabled}
        className={`${BUTTON_PRIMARY} px-4`}
      />
    </form>
  );
}

export function TryCard({
  cardId,
  lastFour,
  authorisations,
}: {
  cardId: string;
  lastFour: string;
  authorisations: readonly TryAuthorisation[];
}) {
  const [state, action, isPending] = useActionState(run, IDLE);
  const headingId = `card-${cardId}-try`;

  return (
    <section
      aria-labelledby={headingId}
      aria-busy={isPending}
      className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-border bg-surface shadow-card p-[var(--pad-card)]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h3 id={headingId} className="text-[16px] font-semibold">
            Try your card
          </h3>
          <p className="text-[13px] text-ink-muted">
            Run card activity on the Lithic sandbox with the card ending{" "}
            {lastFour}. Results appear in Activity.
          </p>
        </div>
        <StatusChip tone="arriving">Sandbox</StatusChip>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <SimulateForm
          cardId={cardId}
          intent="purchase"
          title="Make a purchase"
          explanation="A purchase places a hold on your available balance."
          idle="Make purchase"
          busy="Waiting for the decision…"
          primary
          disabled={isPending}
          action={action}
        />
        <SimulateForm
          cardId={cardId}
          intent="refund"
          title="Refund to the card"
          explanation="Lithic sends a refund as its own card event, not tied to a purchase. The bank sets it aside for ops to review, so your balance does not change."
          idle="Send refund"
          busy="Sending refund…"
          primary={false}
          disabled={isPending}
          action={action}
        />
      </div>

      <div aria-live="polite">
        <Result state={state} />
      </div>

      <div className="flex flex-col gap-1">
        <h4 className="text-[14px] font-semibold">Recent authorisations</h4>
        <p className="text-[12px] text-ink-muted">
          Clearing takes the held money. Clear for less than the hold to release
          the rest.
        </p>
        {authorisations.length === 0 ? (
          <p className="mt-2 rounded-2xl bg-surface-muted px-4 py-3 text-[13px] text-ink-muted">
            No authorisations on this card yet. Make a purchase to see one here.
          </p>
        ) : (
          <ul className="mt-1 divide-y divide-border-row">
            {authorisations.map((authorisation) => (
              <li
                key={authorisation.token}
                data-authorisation={authorisation.token}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-[14px] font-medium">
                      {authorisation.merchant}
                    </span>
                    <StatusChip tone={authorisation.tone}>
                      {authorisation.statusWords}
                    </StatusChip>
                  </span>
                  <span className="text-[12px] text-ink-subtle">
                    <span className="font-medium tabular-nums text-ink-muted">
                      {authorisation.amountText}
                    </span>{" "}
                    · {authorisation.when}
                  </span>
                </div>
                {authorisation.clearable ? (
                  <ClearForm
                    cardId={cardId}
                    authorisation={authorisation}
                    disabled={isPending}
                    action={action}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
