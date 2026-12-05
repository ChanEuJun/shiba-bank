# Lithic operator walkthrough (P2 draft)

**Goal.** Prove workflows 2 and 4 on a business with known available $500: hold → clear → resend → settled-charge return.

**Gate.** Do not call the sandbox API or change ASA/webhook enrolment until the coordinator approves key use.

## Prep (once keys are approved)

1. Confirm Vercel has `LITHIC_API_KEY`, `LITHIC_ASA_SECRET`, `LITHIC_WEBHOOK_SECRET`.
2. Confirm ASA points at `https://shiba-bank.vercel.app/api/lithic/asa` and webhooks at `/api/webhooks/lithic`.
3. Open (or sign up into) a business whose Lithic card row is mapped (`cards.provider_token`) and whose available balance is $500.00.

## Workflow 2 — purchase hold through settlement

1. Simulate authorise $80 against the card PAN (`simulateAuthorize` or Lithic dashboard simulate).
2. Owner home: available $420, recorded $500, hold visible.
3. Simulate clearing $65 on that transaction token.
4. Owner home: recorded and available $435; hold gone.
5. Ops trail: ASA delivery (approved) → webhook authorisation (stale/duplicate path) → clearing applied.

## Duplicate resend

1. Resend the clearing event (`resendLithicEvent` or Lithic events resend).
2. Ops deliveries show `duplicate`; balances unchanged.

## Workflow 4 — settled-charge reversal

1. Simulate return $65 for the same PAN/descriptor (`simulateReturn`).
2. Owner home: recorded and available $500.
3. Activity keeps the $65 debit and shows the linked credit (`entry_links`).

## Concurrency (local proof already in CI)

Integration test `approves one of two concurrent $300 auths against $500 available` in `tests/integration/asa-concurrency.test.ts`. Live sandbox concurrency is optional after key approval.

## Screens to read aloud

- Owner home balances (recorded vs available) and holds.
- Owner activity for settlement debit + reversal credit.
- Ops deliveries (`asa` + `webhook` channels) and trail.
