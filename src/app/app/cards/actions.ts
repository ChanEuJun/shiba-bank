"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/auth/session";
import { type Cents, formatUsd, parseUsd } from "@/core/money";
import { type OwnerScope, scopedTo } from "@/db/scoped";
import {
  type AsaDecision,
  lithicAsaResult,
} from "@/providers/lithic/asa-decide";
import { readLithicAuthorizationResult } from "@/providers/lithic/authorization-result";
import { readLithicCardSecrets } from "@/providers/lithic/card-secrets";
import { lithicIsSandbox } from "@/providers/lithic/client";
import { issueLithicCard } from "@/providers/lithic/issue";
import {
  simulateAuthorize,
  simulateClearing,
  simulateReturn,
} from "@/providers/lithic/simulate";

export type CardActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | { status: "declined"; message: string }
  | { status: "error"; message: string };

const DEFAULT_MERCHANT = "SHIBA COFFEE";
const MERCHANT_MAX = 40;
const MERCHANT_PATTERN = /^[A-Za-z0-9 .,&'*#\-/]+$/;
const POLL_INTERVAL_MS = 250;
const POLL_LIMIT_MS = 3000;

type DeclineReason = Extract<AsaDecision, { result: "DECLINED" }>["reason"];

const DECLINE_WORDS: Record<DeclineReason, (amount: Cents) => string> = {
  insufficient: (amount) =>
    `Declined: ${formatUsd(amount)} is more than the available balance.`,
  unknown_card: () =>
    "Declined: this card is not known to the bank that decides purchases. Card activity is decided by the deployed app, so try it there.",
  malformed: () =>
    "Declined: the bank that decides purchases could not read this purchase, so it refused it.",
};

const DECLINE_REASONS: readonly DeclineReason[] = [
  "insufficient",
  "unknown_card",
  "malformed",
];

type Prepared = {
  scope: OwnerScope;
  cardId: string;
  cardToken: string;
};

function field(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function error(message: string): CardActionState {
  return { status: "error", message };
}

function amountFrom(form: FormData): Cents | null {
  const parsed = parseUsd(field(form, "amount"));
  return parsed.ok ? parsed.cents : null;
}

function merchantFrom(form: FormData): string | null {
  const raw = field(form, "merchant");
  const merchant = raw === "" ? DEFAULT_MERCHANT : raw;
  if (merchant.length > MERCHANT_MAX || !MERCHANT_PATTERN.test(merchant)) {
    return null;
  }
  return merchant;
}

function refresh(): void {
  revalidatePath("/app/cards");
  revalidatePath("/app");
}

async function prepare(
  session: { role: "owner"; businessId: string },
  form: FormData,
): Promise<Prepared | CardActionState> {
  if (!lithicIsSandbox()) {
    return error("Card tryouts run only on the Lithic sandbox.");
  }
  const scope = scopedTo(session);
  const cardId = field(form, "cardId");
  const cardToken = await scope.cardToken(cardId);
  if (cardToken === null) {
    return error("That card is not on this business.");
  }
  return { scope, cardId, cardToken };
}

function isPrepared(value: Prepared | CardActionState): value is Prepared {
  return "cardToken" in value;
}

function declineMessage(result: string, amount: Cents): string {
  const reason = DECLINE_REASONS.find(
    (candidate) =>
      lithicAsaResult({ result: "DECLINED", reason: candidate }) === result,
  );
  return reason === undefined
    ? `Declined by Lithic (${result}).`
    : DECLINE_WORDS[reason](amount);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function awaitDecision(
  prepared: Prepared,
  authorizationToken: string,
  amount: Cents,
  merchant: string,
): Promise<CardActionState> {
  for (let waited = 0; waited <= POLL_LIMIT_MS; waited += POLL_INTERVAL_MS) {
    const row = await prepared.scope.cardAuthorisation(
      prepared.cardId,
      authorizationToken,
    );
    if (row !== null) {
      return row.decision === "approved"
        ? {
            status: "ok",
            message: `Approved: ${formatUsd(amount)} at ${merchant} is on hold until it clears.`,
          }
        : {
            status: "declined",
            message: `Declined: ${formatUsd(amount)} at ${merchant}.`,
          };
    }
    await wait(POLL_INTERVAL_MS);
  }
  const lithic = await readLithicAuthorizationResult(authorizationToken);
  if (!lithic.ok) {
    return error("Lithic took the purchase but its decision is not known yet.");
  }
  if (!lithic.declined) {
    return {
      status: "ok",
      message: `Lithic approved ${formatUsd(amount)} at ${merchant}; it will show in Activity when the event arrives.`,
    };
  }
  return {
    status: "declined",
    message: declineMessage(lithic.result, amount),
  };
}

export async function addCard(
  _prev: CardActionState,
  _form: FormData,
): Promise<CardActionState> {
  const session = await requireRole("owner");
  if (!lithicIsSandbox()) {
    return error("New cards are issued only on the Lithic sandbox.");
  }
  const scope = scopedTo(session);
  const business = await scope.business();
  if (business === null) {
    return error("This business could not be found.");
  }
  const issued = await issueLithicCard({
    businessId: session.businessId,
    name: business.name,
  });
  if (issued === null) {
    return error("Lithic could not issue a card right now.");
  }
  await scope.addLithicCard(issued);
  refresh();
  return { status: "ok", message: `Card ending ${issued.lastFour} added.` };
}

export async function makePurchase(
  _prev: CardActionState,
  form: FormData,
): Promise<CardActionState> {
  const session = await requireRole("owner");
  const prepared = await prepare(session, form);
  if (!isPrepared(prepared)) {
    return prepared;
  }
  const amount = amountFrom(form);
  if (amount === null) {
    return error("Enter an amount like 12.34.");
  }
  const merchant = merchantFrom(form);
  if (merchant === null) {
    return error("Use up to 40 letters, digits or spaces for the merchant.");
  }
  const card = await readLithicCardSecrets(prepared.cardToken);
  if (!card.ok) {
    return error(`Could not read the card from Lithic (${card.reason}).`);
  }
  const authorised = await simulateAuthorize({
    amountCents: Number(amount),
    descriptor: merchant,
    pan: card.secrets.pan,
  });
  if (!authorised.ok) {
    return error(`Lithic refused the purchase (${authorised.reason}).`);
  }
  const outcome = await awaitDecision(
    prepared,
    authorised.token,
    amount,
    merchant,
  );
  refresh();
  return outcome;
}

export async function clearPurchase(
  _prev: CardActionState,
  form: FormData,
): Promise<CardActionState> {
  const session = await requireRole("owner");
  const prepared = await prepare(session, form);
  if (!isPrepared(prepared)) {
    return prepared;
  }
  const amount = amountFrom(form);
  if (amount === null) {
    return error("Enter an amount like 12.34.");
  }
  const row = await prepared.scope.cardAuthorisation(
    prepared.cardId,
    field(form, "token"),
  );
  if (row === null) {
    return error("That authorisation is not on this card.");
  }
  if (row.decision !== "approved" || row.state !== "approved") {
    return error(
      "Only an approved authorisation that has not cleared can be cleared.",
    );
  }
  const cleared = await simulateClearing({
    token: row.token,
    amountCents: Number(amount),
  });
  if (!cleared.ok) {
    return error(`Lithic refused the clearing (${cleared.reason}).`);
  }
  refresh();
  return {
    status: "ok",
    message: `Clearing of ${formatUsd(amount)} sent; Activity updates when Lithic reports it.`,
  };
}

export async function refundToCard(
  _prev: CardActionState,
  form: FormData,
): Promise<CardActionState> {
  const session = await requireRole("owner");
  const prepared = await prepare(session, form);
  if (!isPrepared(prepared)) {
    return prepared;
  }
  const amount = amountFrom(form);
  if (amount === null) {
    return error("Enter an amount like 12.34.");
  }
  const merchant = merchantFrom(form);
  if (merchant === null) {
    return error("Use up to 40 letters, digits or spaces for the merchant.");
  }
  const card = await readLithicCardSecrets(prepared.cardToken);
  if (!card.ok) {
    return error(`Could not read the card from Lithic (${card.reason}).`);
  }
  const returned = await simulateReturn({
    amountCents: Number(amount),
    descriptor: merchant,
    pan: card.secrets.pan,
  });
  if (!returned.ok) {
    return error(`Lithic refused the refund (${returned.reason}).`);
  }
  refresh();
  return {
    status: "ok",
    message: `Refund of ${formatUsd(amount)} from ${merchant} sent to Lithic. Your balance does not change yet: Lithic reports a refund as a separate card event that does not name the purchase, so the bank sets it aside for ops to review.`,
  };
}
