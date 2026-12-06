import type { ActivityItem, ItemStatus } from "@/core/activity";
import type { ExplainPart, Explanation, FigureName } from "@/core/explain";
import { type Cents, formatUsd } from "@/core/money";
import type { IconName } from "../../_components/icons";
import { Avatar, StatusChip, type Tone } from "../../_components/ui";

const STATUS: Record<ItemStatus, { words: string; tone: Tone }> = {
  open: { words: "Held", tone: "held" },
  paid: { words: "Settled", tone: "done" },
  reversed: { words: "Settled · reversed", tone: "neutral" },
  cancelled: { words: "Released", tone: "neutral" },
  expired: { words: "Expired", tone: "neutral" },
  received: { words: "Received", tone: "done" },
  sent: { words: "Completed", tone: "done" },
  returned: { words: "Returned", tone: "problem" },
  adjusted: { words: "Adjusted", tone: "neutral" },
};

function isOutbound(item: ActivityItem): boolean {
  return item.title.startsWith("Payment");
}

function statusOf(item: ActivityItem): { words: string; tone: Tone } {
  if (item.status === "open" && isOutbound(item)) {
    return { words: "In progress", tone: "held" };
  }
  return STATUS[item.status];
}

export function ItemStatusChip({ item }: { item: ActivityItem }) {
  const status = statusOf(item);
  return (
    <StatusChip tone={status.tone} data={item.status}>
      {status.words}
    </StatusChip>
  );
}

export function itemNote(item: ActivityItem): string {
  switch (item.status) {
    case "open":
      return isOutbound(item)
        ? "Set aside until the bank completes it"
        : "Held, awaiting merchant settlement";
    case "reversed":
      return "Original kept, reversal added";
    case "returned":
      return "Money came back to you";
    case "cancelled":
      return "Hold released, nothing charged";
    case "expired":
      return "Hold expired, nothing charged";
    case "paid":
    case "received":
    case "sent":
    case "adjusted":
      return "";
    default: {
      const unreachable: never = item.status;
      return unreachable;
    }
  }
}

function itemIcon(item: ActivityItem): IconName | undefined {
  if (item.title.startsWith("Card purchase")) {
    return undefined;
  }
  if (item.headline > 0n) {
    return "receive";
  }
  return isOutbound(item) ? "send" : "bolt";
}

export function ItemAvatar({ item }: { item: ActivityItem }) {
  return (
    <Avatar
      title={item.title}
      tone={item.status === "open" ? "held" : "neutral"}
      icon={itemIcon(item)}
    />
  );
}

type AmountStyle = "signed" | "held";

export const FIGURE_WORDS: Record<
  FigureName,
  { name: string; question: string; empty: string; amounts: AmountStyle }
> = {
  available: {
    name: "Available balance",
    question: "How we got your available balance",
    empty: "Nothing contributes to this balance yet.",
    amounts: "signed",
  },
  recorded: {
    name: "Recorded balance",
    question: "Every entry in your recorded balance",
    empty: "No money has been recorded yet.",
    amounts: "signed",
  },
  cardHolds: {
    name: "Card holds",
    question: "Card purchases waiting for the merchant to settle",
    empty: "No card purchase is held.",
    amounts: "held",
  },
  outboundHolds: {
    name: "Payments in progress",
    question: "Payments set aside until the bank completes them",
    empty: "No payment is in progress.",
    amounts: "held",
  },
  notYetAvailable: {
    name: "Arriving, not yet available",
    question: "Deposits recorded but not yet available",
    empty: "No deposit is waiting to become available.",
    amounts: "signed",
  },
};

export function signedUsd(cents: Cents): string {
  if (cents < 0n) {
    return `−${formatUsd(-cents)}`;
  }
  return formatUsd(cents, { signed: true });
}

export function SignedAmount({
  cents,
  muted = false,
}: {
  cents: Cents;
  muted?: boolean;
}) {
  const colour = muted
    ? "text-ink-muted"
    : cents > 0n
      ? "text-money-in"
      : "text-ink";
  return <span className={`font-medium ${colour}`}>{signedUsd(cents)}</span>;
}

const WHEN = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

const SHORT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

const TIME = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

const DAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

export function When({ at }: { at: Date }) {
  return <time dateTime={at.toISOString()}>{WHEN.format(at)} UTC</time>;
}

export function Short({ at }: { at: Date }) {
  return <time dateTime={at.toISOString()}>{SHORT.format(at)}</time>;
}

export function TimeOfDay({ at }: { at: Date }) {
  return <time dateTime={at.toISOString()}>{TIME.format(at)}</time>;
}

export function DayHeading({ day }: { day: string }) {
  return (
    <time dateTime={day}>{DAY.format(new Date(`${day}T00:00:00.000Z`))}</time>
  );
}

function PartNote({ part }: { part: ExplainPart }) {
  switch (part.kind) {
    case "entry":
      return <When at={part.at} />;
    case "hold":
      return part.expiresAt === null ? (
        <span>Released when the bank completes the payment</span>
      ) : (
        <span>
          Released by <When at={part.expiresAt} /> if not settled
        </span>
      );
    case "pull":
      return (
        <span>
          Available <When at={part.availableAt} />
        </span>
      );
    default: {
      const unreachable: never = part;
      return unreachable;
    }
  }
}

export function ExplainList({ explanation }: { explanation: Explanation }) {
  const words = FIGURE_WORDS[explanation.figure];
  return (
    <div className="flex flex-col">
      {explanation.parts.length === 0 ? (
        <p className="py-3 text-[13px] text-ink-muted">{words.empty}</p>
      ) : (
        <ul className="flex flex-col">
          {explanation.parts.map((part, index) => (
            <li
              key={`${part.kind}-${part.id}-${index}`}
              className="flex items-center justify-between gap-6 border-b border-border-row py-3 last:border-b-0"
            >
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{part.label}</span>
                <span className="text-[12px] text-ink-muted">
                  <PartNote part={part} />
                </span>
              </span>
              {words.amounts === "held" ? (
                <span className="font-medium text-tone-held-ink">
                  {formatUsd(part.amount)}
                </span>
              ) : (
                <SignedAmount cents={part.amount} />
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 flex justify-between border-t border-border-strong pt-3 font-semibold">
        <span>{words.name}</span>
        <span>{formatUsd(explanation.total)}</span>
      </p>
    </div>
  );
}
