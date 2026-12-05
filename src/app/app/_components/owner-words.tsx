import type { ItemStatus } from "@/core/activity";
import type { ExplainPart, Explanation } from "@/core/explain";
import { type Cents, formatUsd } from "@/core/money";

const STATUS_WORDS: Record<ItemStatus, string> = {
  open: "Pending",
  paid: "Paid",
  reversed: "Reversed",
  cancelled: "Cancelled",
  expired: "Expired",
  received: "Received",
  sent: "Completed",
  returned: "Returned",
  adjusted: "Adjusted",
};

export function statusWords(status: ItemStatus): string {
  return STATUS_WORDS[status];
}

export function signedUsd(cents: Cents): string {
  if (cents < 0n) {
    return `−${formatUsd(-cents)}`;
  }
  return formatUsd(cents, { signed: true });
}

const WHEN = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

const DAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function When({ at }: { at: Date }) {
  return <time dateTime={at.toISOString()}>{WHEN.format(at)} UTC</time>;
}

export function DayHeading({ day }: { day: string }) {
  return (
    <time dateTime={day}>{DAY.format(new Date(`${day}T00:00:00.000Z`))}</time>
  );
}

function partNote(part: ExplainPart) {
  switch (part.kind) {
    case "entry":
      return <When at={part.at} />;
    case "hold":
      return part.expiresAt === null ? (
        <span>Released when the payment is sent</span>
      ) : (
        <span>
          Expires <When at={part.expiresAt} />
        </span>
      );
    case "pull":
      return (
        <span>
          Spendable <When at={part.availableAt} />
        </span>
      );
    default: {
      const unreachable: never = part;
      return unreachable;
    }
  }
}

export function ExplainDrawer({
  question,
  explanation,
}: {
  question: string;
  explanation: Explanation;
}) {
  return (
    <details className="mt-2 rounded border border-border bg-surface px-4 py-2">
      <summary className="cursor-pointer text-[13px] text-link">
        {question}
      </summary>
      {explanation.parts.length === 0 ? (
        <p className="py-2 text-[13px] text-ink-muted">
          Nothing contributes to this figure right now.
        </p>
      ) : (
        <ul className="flex flex-col py-2">
          {explanation.parts.map((part, index) => (
            <li
              key={`${part.kind}-${part.id}-${index}`}
              className="flex items-baseline justify-between gap-6 border-b border-border-row py-2 last:border-b-0"
            >
              <span className="flex flex-col">
                <span>{part.label}</span>
                <span className="text-[12px] text-ink-muted">
                  {partNote(part)}
                </span>
              </span>
              <span>{signedUsd(part.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="flex justify-between border-t border-border-strong py-2 font-medium">
        <span>Total</span>
        <span>{formatUsd(explanation.total)}</span>
      </p>
    </details>
  );
}
