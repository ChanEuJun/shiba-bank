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

## Concurrency

Integration test `approves one of two concurrent $300 auths against $500 available` in `tests/integration/asa-concurrency.test.ts`. Live proof: Mochi `$80` insufficient decline in ~120ms decide path ([`evidence/P2-lithic.log`](../evidence/P2-lithic.log)).

## Screens to read aloud

- Owner home balances (recorded vs available) and holds.
- Owner activity for settlement debit + reversal credit.
- Ops deliveries (`asa` + `webhook` channels) and trail.
