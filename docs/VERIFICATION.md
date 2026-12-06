# Verification

Maps the money and auth risks that matter for this demo to the check that guards them and where proof lives. CI runs `pnpm check` (typecheck, lint, unit + integration on Postgres) on every push to `main` and every PR. `src/core` changes also need `pnpm mutate` (≥ 98).

## Money correctness

| Risk | Check | Evidence |
| --- | --- | --- |
| Double-post the same provider event | UNIQUE `(provider, event_id)` + `processEvent` duplicate path | Integration: duplicate settlement charges once. Live: Lithic resend → deliveries `duplicate` ([`evidence/P1-webhook-bridge.log`](../evidence/P1-webhook-bridge.log), [`evidence/P2-lithic.log`](../evidence/P2-lithic.log)) |
| Same event id, different payload | Conflict outcome; no ledger write | Integration + unit pipeline tests |
| Concurrent spends on the last dollars | Business row `FOR NO KEY UPDATE`; ASA decides against available | `tests/integration/asa-concurrency.test.ts` — two `$300` vs `$500`, exactly one approved (P2 verifier) |
| Journal lines do not balance | Deferred trigger on `journal_lines` | `tests/integration/ledger-schema.test.ts` |
| Append-only ledger / events / deliveries / audit | Triggers reject UPDATE/DELETE | Same suite |
| Hold captured + released ≤ placed | Core hold math + property tests | `tests/unit` holds / money modules |
| Reversal before settlement | Park then apply | Pipeline out-of-order tests |
| Refund / return without losing original | `entry_links`; original entry kept | Owner activity + integration ledger links; workflow 4 live on scenario / Lithic |
| ACH return after "Completed" | New linked credit; state machine any-order | Send-payment integration; P4 live settle→return ([`evidence/P4-P5-live-proof.log`](../evidence/P4-P5-live-proof.log)) |
| Pull availability too early | Push available at settle; pull at settle + 2 banking days | Unit availability; Increase walkthrough |
| Skewed or dropped provider delivery | Fault switches; recon compares the ledger with the fake provider's own records | `tests/integration/recon.test.ts`; `scripts/p5-handbreak.mts`; prod drop → `missing_internally` ([`evidence/P5-recon.log`](../evidence/P5-recon.log)) |
| Expected Increase timing treated as break | Classifier skips an unsettled funding pull intention | `src/core/recon.ts` + unit recon tests (properties, mutation 100%) |
| Provider has money we never booked (returned inbound credit) | Recon on Increase `/transactions` and Lithic `/v1/transactions`, keyed per movement, signed | Unit tests on recorded sandbox payloads (`tests/fixtures/recon/`); live run ([`evidence/P7-live-recon.log`](../evidence/P7-live-recon.log)) |
| Provider list API down or rate-limited gives false breaks | Failed provider excluded on both sides; run marked partial / failed; 429 retried | `tests/integration/recon.test.ts`, `tests/unit/lithic-recon-records.test.ts` |
| Re-run piles up duplicate breaks | Unique index on open (key, kind) | `tests/integration/recon.test.ts` |

## Auth and tenancy

| Risk | Check | Evidence |
| --- | --- | --- |
| Owner opens `/ops` | `src/proxy.ts` + `requireRole` before render | `scripts/smoke-auth.sh` on prod (15/15, P0) |
| IDOR across businesses | Queries scoped by session `business_id`; integration IDOR cases | Sign-up / owner API tests |
| Ops-only scenario and fault APIs | Role gate on `/api/ops/*` | smoke-auth + route handlers |
| Self-serve signup never grants ops | Sign-up creates `owner` only | Sign-up tests (P3) |

## Idempotent owner APIs

| Risk | Check | Evidence |
| --- | --- | --- |
| Double-click create payment | `idempotency_keys` unique; same key+body returns stored response | Integration send-payment; live 201 replay (P4) |
| Same key, different body | 422 conflict | Live conflict 422 ([`evidence/P4-P5-live-proof.log`](../evidence/P4-P5-live-proof.log)) |

## Provider boundary

| Risk | Check | Evidence |
| --- | --- | --- |
| Unsigned / stale webhook | Standard Webhooks verify; bad deliveries logged | Webhook route tests; INTEGRATIONS live findings |
| Increase Event envelope without associated object | `resolve-webhook.ts` fetch before normalise | Fix `d73bae3`; P3 live inbound |
| ASA always-approve stub | Real decide against available | Prod: Mochi `$80` declined insufficient ~120ms ([`evidence/P2-lithic.log`](../evidence/P2-lithic.log)) |
| Missed Increase webhook (no retry) | Poll + recon; cron `/api/cron/poll` | P5 poll helpers; Actions CRON_SECRET |

## What we do not claim

- Maker-checker correction posting (C11 **cut**).
- Payment defence / TOTP (cut).
- Hash-chained ledger or post-quantum signatures (documented only).
- Production-hardening of sessions (12h signed cookie, no server revoke, no sign-in rate limit — see SECURITY.md).

## How to re-run

```bash
pnpm check
pnpm test:integration:fresh   # separate Docker DB for a commit
./scripts/smoke-auth.sh https://shiba-bank.vercel.app
```

Hand-break examples used in phase logs: `scripts/p5-handbreak.mts` (recon faults), `scripts/p7-live-recon.mts` (live recon on a local database), mutation on `src/core` when that tree changes.
