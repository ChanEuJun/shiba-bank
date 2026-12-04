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
| Outbound payment | ACH credit created; submit → settle → return simulated | Increase | LIVE |
| Payment defence + step-up (TOTP) | Our review hold and TOTP check | — | Our code (no provider) |
| Reconciliation | Provider list APIs vs our ledger | Lithic, Increase | LIVE |
| Missing / mismatched transaction for the demo | "Drop next webhook" / "skew next posting" fault switches | — | SIMULATED FAULT |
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
