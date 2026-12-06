# Lithic operator walkthrough

**Goal.** Prove workflows 2 and 4 on a business with known available `$500`: hold → clear → resend → settled-charge return.

Sandbox keys are approved for this trial. Prefer the ops Scenario runner for a camera-ready path without the Lithic dashboard; use the LIVE steps below when you want ASA on the wire.

## Prep

1. Confirm Vercel has `LITHIC_API_KEY`, `LITHIC_ASA_SECRET`, `LITHIC_WEBHOOK_SECRET`.
2. Confirm ASA points at `https://shiba-bank.vercel.app/api/lithic/asa` and webhooks at `/api/webhooks/lithic`.
3. Use a business whose Lithic card row is mapped (`cards.provider_token`) and whose available balance is `$500.00` (sign-up issues a card when the Lithic key is set; or use a funded test business).

## Workflow 2 — purchase hold through settlement

1. Simulate authorise `$80` against the card PAN (`simulateAuthorize` or Lithic dashboard simulate).
2. Owner home: available `$420`, recorded `$500`, hold visible.
3. Simulate clearing `$65` on that transaction token.
4. Owner home: recorded and available `$435`; hold gone.
5. Ops trail: ASA delivery (approved) → webhook authorisation (stale/duplicate path) → clearing applied.

## Duplicate resend

1. Resend the clearing event (`resendLithicEvent` or Lithic events resend).
2. Ops deliveries show `duplicate`; balances unchanged.

## Workflow 4 — settled-charge reversal

1. Simulate return `$65` for the same PAN/descriptor (`simulateReturn`).
2. Owner home: recorded and available `$500`.
3. Activity keeps the `$65` debit and shows the linked credit (`entry_links`).

## Ops UI shortcut (no dashboard)

Scenario runner → test business with `$500` → Authorise `$80` → Clear `$65` → Send settlement again → Reverse `$65`. Same balance story; synthesised events still go through `processEvent`.

## Owner Cards page

The same card story from the owner's side, on a fresh sign-up. Every step is a real Lithic sandbox call (`simulate/authorize`, `simulate/clearing`, `simulate/return`), and every decision comes from our ASA.

1. Sign up a new business, then open **Cards** (`/app/cards`). The card shows the business name, `•••• 1234` and "Debit".
2. Reveal the details (eye toggle): number, expiry and CVV, read from Lithic on demand. They hide again after 60 seconds.
3. Purchase `$40` with Available `$0.00`: declined (insufficient funds).
4. Fund the business with an inbound ACH in Increase ([INCREASE-WALKTHROUGH.md](INCREASE-WALKTHROUGH.md)) until Available shows the amount.
5. Purchase `$40` again: approved. Home shows the `$40` hold and Available drops by `$40`.
6. **Clear** the authorisation on the Cards page: the hold becomes a debit in Activity.
7. **Refund** `$40` to the card: Lithic accepts it, but the balance does not change. Ops → Event inbox shows the refund as Parked.

In the Lithic dashboard the card's name (its memo) is the business name. Cards issued before this change do not carry the business name; rename them once with the backfill script, dry run first:

```bash
pnpm exec tsx scripts/lithic-card-names.mts --dry-run
pnpm exec tsx scripts/lithic-card-names.mts
```

Why the refund is parked: Lithic's `simulate/return` creates a new transaction with its own token and nothing pointing at the purchase. It arrives as a `card_reversal` for an authorisation we have never seen, and a reversal whose authorisation is missing is parked ("Parent missing → parked", ARCHITECTURE). Nothing unparks it, because no event for that token follows. The refund matcher (same card, same merchant descriptor, amount at most the unrefunded part of a cleared purchase, oldest first) only runs on a reversal that posts, which today means the ops Scenario runner's **Reverse**, which reuses the purchase's token. The page says so instead of promising the credit.

Decisions always run on production, because Lithic's ASA is enrolled at `https://shiba-bank.vercel.app/api/lithic/asa`. A purchase started from a local server is decided against the production database, so run this path on production. A declined purchase leaves no `card_authorizations` row, so the page reads the decision back from Lithic (DECISIONS, "Declined purchases are read back from Lithic").

## Concurrency

Integration test `approves one of two concurrent $300 auths against $500 available` in `tests/integration/asa-concurrency.test.ts`. Live proof: Mochi `$80` insufficient decline in ~120ms decide path ([`evidence/P2-lithic.log`](../evidence/P2-lithic.log)).

## Screens to read aloud

- Owner home balances (recorded vs available) and holds.
- Owner activity for settlement debit + reversal credit.
- Ops deliveries (`asa` + `webhook` channels) and trail.
