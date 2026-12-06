# Security

Sandbox-only demo with fictional customers and sandbox provider keys. This is a threat model for what the trial build actually does — not a claim that the system is ready for real money.

## Assets

- Session cookie (role, user id, business id).
- Owner balances and payment instructions.
- Ops ability to run scenarios, arm faults, and replay events.
- Provider webhook authenticity.
- Append-only ledger and audit rows.

## Threats and controls

| Threat | Control in this build | Residual |
| --- | --- | --- |
| Cross-site request with session | `HttpOnly` + `SameSite=Lax` (+ `Secure` in production) | No per-form CSRF token |
| Owner ↔ ops privilege mix-up | `src/proxy.ts` redirects before render; `requireRole` on pages/APIs; smoke-auth | Deleted/demoted user stays valid until 12h cookie expires |
| IDOR on another business | Every money query scoped by session `business_id`; IDOR tests | No Postgres RLS |
| Forged Lithic / Increase webhooks | Standard Webhooks HMAC; timestamp window; dual secrets for rotation | Increase sandbox does not retry; poll is the backstop |
| Replay / duplicate money movement | UNIQUE provider event id; deliveries log; payment `Idempotency-Key` | Operator must use keys correctly on retries |
| Tampering with posted ledger rows | App role without UPDATE/DELETE; append-only triggers | DB superuser can still break the demo DB |
| Secret leakage in logs / shells | Redaction; ban on `source .env`; lint against asserting secrets in test dumps | Humans can still paste keys into chat |
| Card PAN storage | Store provider token + last4 only | Sandbox PANs may appear in provider dashboards |
| Card details shown to the owner | Number, expiry and CVV read from Lithic on demand by an owner-scoped route (404 for another business's card), `Cache-Control: no-store, private`; never stored, logged or returned from server actions; refused (`not_sandbox`) when `LITHIC_ENV=production` | PANs pass through our server; real cards would use Lithic's embedded card UI to stay out of PCI scope |
| Fault switches on real accounts | Armed only when `businesses.is_test`; audited as SIMULATED FAULT | Mis-seeded `is_test` would allow demo faults |

## Built for the trial

- Role-separated `/app` and `/ops`.
- Webhook signature verification and delivery logging (accept, duplicate, conflict, reject).
- Ledger immutability triggers and balanced-entry check.
- Idempotent outbound create.
- Explain-this-number on owner figures (transparency as the primary trust feature).

## Left out on purpose (this trial)

| Item | Why cut | What would change for real use |
| --- | --- | --- |
| Payment defence (new-payee cooling-off + TOTP step-up) | Schedule; core workflows first | Hold outbound at `held_for_review`, step-up secret, ops release queue |
| Maker-checker corrections | Workflow 5 only requires surfacing breaks; C11 cut | `corrections` + DB refuse self-approve; trail adjusting entry |
| Better Auth / server sessions | Seeded users + signed cookie enough for demo | Revocable sessions, lockout, password reset |
| Sign-in rate limit | Demo passwords are public | Throttle + monitoring |
| Postgres RLS | App scoping + tests | RLS as defence in depth |
| Hash-chained ledger / PQ signatures | Documented theme items, not built | Separate integrity product work |
| Full KYB / KYC | Labelled SIMULATED at sign-up | Real onboarding provider |

## Secrets handling

- Provider keys and `SESSION_SECRET` live in Vercel env and local gitignored `.env` / `~/.config/shiba-bank/`.
- Never commit secrets. Never print them. Rotate sandbox keys if a 401/403 appears or a leak is suspected.
- `.vercelignore` excludes `.env*` and private brief files from uploads.

## Reporting

This is a private work-trial repo. Treat any unexpected production behaviour as a bug in the demo, not as an invitation to probe beyond the documented workflows.
