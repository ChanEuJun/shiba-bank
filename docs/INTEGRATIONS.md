# Integrations: live vs simulated

**LIVE** = a real call to a provider sandbox, with its effect arriving back as a signed webhook or through the provider's list API.
**SIMULATED** = our own code standing in for something no sandbox can do. Always labelled in the UI.

| Workflow step | What happens | Provider | Status |
|---|---|---|---|
| Open business account | Business row + ledger account created in our DB; KYB skipped | — | SIMULATED (KYB left out) |
| | Increase account created (account + routing number for ACH) | Increase | LIVE |
| | Virtual card issued | Lithic | LIVE |
| Incoming funds: push | Inbound ACH credit simulated, then received by us | Increase | LIVE |
| Incoming funds: pull | We originate an ACH debit against the linked account; submit → settle → (return R01) | Increase | LIVE |
| When funds become available | Our policy: push at settlement, pull at settlement + 2 banking days | — | Our rule; "advance clock" on test accounts is SIMULATED |
| Card authorisation (hold) | Purchase simulated → Lithic asks our endpoint (ASA) → we approve or decline against our available balance | Lithic | LIVE |
| Card settlement | Clearing simulated for any amount → webhook | Lithic | LIVE |
| Same settlement sent twice | Lithic resend API; fallback: our replay of the stored raw delivery | Lithic | LIVE (fallback labelled REPLAY) |
| Card reversal (settled) | Return simulated → webhook → linked credit | Lithic | LIVE |
| Authorisation void | Void simulated → hold released | Lithic | LIVE |
| Owner Cards page | Show card details (sandbox only); purchase and clear simulated on the owner's card → decided by our ASA, applied by webhook; refund simulated → parked (Lithic links it to no purchase) | Lithic | LIVE (sandbox simulate; decisions by our live ASA) |
| Outbound payment | ACH credit created; submit → settle → return simulated | Increase | LIVE |
| Payment defence + step-up (TOTP) | — | — | Cut (see SECURITY.md) |
| Reconciliation | Increase `GET /transactions` (+ `/ach_transfers`) per funding account and Lithic `GET /v1/transactions` per card (CLEARING / RETURN), paged, matched to our ledger on shared per-movement keys; a failed list marks the run partial | Lithic, Increase | LIVE ([`evidence/P7-live-recon.log`](../evidence/P7-live-recon.log)); scenario businesses use the fake provider's own records |
| Missing / mismatched transaction for the demo | "Drop next webhook" / "skew next amount" fault switches | — | SIMULATED FAULT |
| Maker-checker correction of amount mismatch | — | — | Cut (see DECISIONS.md); mismatch remains visible on `/ops/breaks` |
| "Two days later" | Per-test-account clock offset | — | SIMULATED |
| Network netting of clearing accounts | — | — | Not modelled |

## Setup notes
- Keys: `.env` (gitignored), template in `.env.example`. Sandbox keys only.
- Lithic ASA and webhooks need a public HTTPS endpoint, so a first deploy is needed before they can be tested end to end.
- Lithic: spend limits set high so our available balance is the only real limit. Sandbox: 1–2 writes per second.
- Increase: sandbox webhooks are delivered once with no retries; polling covers gaps.

## Smoke test findings (2026-12-04, `scripts/smoke.sh`, log in `evidence/`)

All steps passed on both sandboxes.

**Increase (ACH)**
- Account, account number and a simulated $500 inbound ACH credit all work. Pulls (negative amount = debit) and outbound credits use SEC code `corporate_credit_or_debit` (CCD) and require `company_name` + `individual_name` (≤ 22 characters).
- **No `settled` status.** After the settle simulation the transfer status stays `submitted`. Settlement must be read from the transfer's settlement details, not its status. Our `settled` state is derived from them.
- **Returns work after settlement** (the return simulation needs status `submitted`, which settled transfers keep). Both "pull bounced after it was spent" and "payment returned after Completed" can be demonstrated LIVE.
- **Increase books ACH at submission.** It writes an `ach_transfer_intention` transaction straight away, then an `ach_transfer_return` transaction on return. Our ledger posts at settlement, so reconciliation must treat the gap as an expected timing difference, not a break.
- Settlement simulation can place an "inbound funds hold" on debits: Increase's own version of our pull-availability rule.
- Events list: `ach_transfer.created/updated`, `transaction.created`, `pending_transaction.created/updated`, each pointing at an object ID. The provider balance ended at $500, as expected.

**Lithic (cards)**
- Authorising $80 and clearing $65: the transaction moves PENDING → SETTLED, `amount` 6500, events AUTHORIZATION(8000) + CLEARING(6500). The remaining $15 is released.
- **A refund of a settled charge is a separate transaction.** The simulated return creates a new transaction with only a RETURN(−6500) event and nothing linking it to the original purchase. Matching a refund to its purchase is our job.
- **Split shipments work:** two CLEARING events on one authorisation (B1 confirmed).
- **Void works, but asynchronously.** Straight after the call the transaction was still PENDING. Seconds later it was VOIDED with an AUTHORIZATION_REVERSAL(−2000) event. Polling after a call needs a short retry.
- Events have Svix-style IDs (`msg_…`), type `card_transaction.updated`. Whether a resend reuses the same `msg_` ID: to be tested after the first deploy.
- Without ASA enabled, Lithic approved the authorisations itself, as expected.

## Live endpoint findings (2026-12-04, M0 deploy)

Run against `https://shiba-bank.vercel.app` with real sandbox registrations. Evidence: production `webhook_deliveries` rows 1–11.

| # | Question | Result |
|---|---|---|
| 1 | Does Lithic ASA reach a Vercel function in time? | **Yes.** Enrolled via `POST /v1/responder_endpoints` (self-serve). The authorisation reached us ~1s after the simulate call; we answered in 1ms. |
| 2 | Are ASA requests signed? | **Yes**, once `GET /v1/auth_stream/secret` has been called: Standard Webhooks headers, verified with the ASA secret. |
| 3 | Signature scheme | Lithic and Increase both use Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64>`). Lithic key = base64-decoded part after `whsec_`; Increase key = the `shared_secret` we chose, as UTF-8. Lithic's secret endpoint returns `{"secret": …}` (docs say `key`). |
| 4 | Does Lithic resend reuse the event ID? | **Yes.** `POST /v1/events/{msg}/event_subscriptions/{ep}/resend` redelivered `msg_3N1Zi6…` with the same `webhook-id` and body; logged as `duplicate`. The debrief duplicate is a real provider resend. |
| 5 | Does Increase sandbox retry a rejected webhook? | **No.** An event rejected before secrets were set (row 2) never came back. Polling is the only recovery, as planned. |
| 6 | Does Increase deliver in order? | **No.** `inbound_ach_transfer.updated` arrived before `inbound_ach_transfer.created`. Processing must not assume order: for each event, fetch or derive the object's current state and apply state transitions idempotently, using `occurred_at` for ordering. |
| 7 | Latency, health check through to Neon | 0.4–0.7s per request from outside (cold then warm). |
