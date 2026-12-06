import { requireRole } from "@/auth/session";
import { formatUsd } from "@/core/money";
import type { CardAuthorisationRow } from "@/db/card-activity";
import { scopedTo } from "@/db/scoped";
import { Icon } from "../../_components/icons";
import { Card, PageHeader, type Tone } from "../../_components/ui";
import { Short } from "../_components/owner-words";
import { AddCard } from "./_components/add-card";
import { PaymentCard } from "./_components/payment-card";
import { type TryAuthorisation, TryCard } from "./_components/try-card";

const RECENT_LIMIT = 6;

const STATE_WORDS: Record<string, { words: string; tone: Tone }> = {
  requested: { words: "Waiting", tone: "arriving" },
  approved: { words: "Held", tone: "held" },
  declined: { words: "Declined", tone: "problem" },
  settled: { words: "Cleared", tone: "done" },
  voided: { words: "Released", tone: "neutral" },
  expired: { words: "Expired", tone: "neutral" },
  reversed: { words: "Reversed", tone: "neutral" },
};

function toTry(row: CardAuthorisationRow): TryAuthorisation {
  const status = STATE_WORDS[row.state] ?? {
    words: row.state,
    tone: "neutral",
  };
  const amountText = formatUsd(row.amount);
  return {
    token: row.token,
    amountText,
    amountInput: amountText.slice(1),
    merchant: row.merchant ?? "Card purchase",
    when: <Short at={row.createdAt} />,
    statusWords: status.words,
    tone: status.tone,
    clearable: row.decision === "approved" && row.state === "approved",
  };
}

export default async function CardsPage() {
  const session = await requireRole("owner");
  const scope = scopedTo(session);
  const [business, cards] = await Promise.all([
    scope.business(),
    scope.cards(),
  ]);
  const businessName = business?.name ?? "Your business";
  const activity = await Promise.all(
    cards.map((card) => scope.cardAuthorisations(card.id, RECENT_LIMIT)),
  );

  return (
    <>
      <PageHeader
        title="Cards"
        subtitle="The cards linked to your account. Spending comes straight from your available balance."
        actions={cards.length > 0 ? <AddCard /> : undefined}
      />
      {cards.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 py-14 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-accent-soft text-emphasis">
            <Icon name="card" size={22} />
          </span>
          <h2 className="text-[16px] font-semibold">No cards yet</h2>
          <p className="max-w-[360px] text-[13px] text-ink-muted">
            Add a debit card to spend from your available balance. It is a
            sandbox card, so no real money moves.
          </p>
          <AddCard align="center" />
        </Card>
      ) : (
        <ul className="flex flex-col gap-6">
          {cards.map((card, index) => (
            <li
              key={card.id}
              data-card={card.id}
              className="grid items-start gap-5 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]"
            >
              <PaymentCard
                cardId={card.id}
                lastFour={card.lastFour}
                businessName={businessName}
                status={card.status}
              />
              {card.status === "open" ? (
                <TryCard
                  cardId={card.id}
                  lastFour={card.lastFour}
                  authorisations={(activity[index] ?? []).map(toTry)}
                />
              ) : (
                <Card>
                  <p className="text-[13px] text-ink-muted">
                    This card is not open, so it cannot be used for purchases.
                  </p>
                </Card>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
