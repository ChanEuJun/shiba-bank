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
