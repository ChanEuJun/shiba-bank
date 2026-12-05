# Build plan

Deadline: 2026-12-06 14:48 GMT. Times are targets, in GMT.

Status at 2026-12-05 16:40: M0 done; the money core (src/core), the ledger schema and its triggers are committed.

## Commit stack to a testable prototype

Each commit is one reviewable slice: it ships something you can run or see, comes with its own tests, and passes `pnpm check`, `pnpm mutate` (when `src/core` changes) and an independent verifier before it is pushed. Target size is about 300–900 changed lines. A commit only builds on commits above it; "∥" marks commits that can be built in parallel.

| # | Commit | Ships | Done when | Target |
|---|---|---|---|---|
| C1 | **Ledger writes and balance reads** | `src/db/ledger.ts` (lock, write entry, holds, links), `src/db/balances.ts`, migrations 0005–0006 | Integration suite green twice in a row; verifier passed | Sat 18:00 |
| C2 | **Event pipeline on fakes** | `processEvent`: dedupe by `(provider, event_id)`, payload-hash conflict, parking and un-parking, card and ACH effects through C1, refund matcher linking | Tests: settlement sent twice charges once; same id with another payload is a conflict; reversal before settlement is parked then applied | Sat 21:00 |
| C3 ∥ C2 | **Sign-in, roles and app shell** | `users` table and seeded demo users (owner, ops-alice, ops-bob), password sign-in with a signed session cookie, `/app` and `/ops` route groups with server-side role checks, every query scoped by the session's business; Geist and Corgi tokens, sandbox marker | IDOR tests; an owner cannot open `/ops`; preview deploy shows both empty shells | Sat 21:00 |
| C4 | **Scenario API and simulated clock** | `/api/ops/sim/*` (ops-only, gated by the proxy): create a funded business, card authorise, settle, reverse, advance clock, resend an event; all effects go through C2; the §4 acceptance test runs on fakes | Acceptance test checks recorded and available after every step of §4, including the duplicate | Sat 23:00 |
| C5 | **Owner home** | Available as the main figure, breakdown (recorded − holds − pulls not yet available), holds with expiry, activity by day, transaction detail with its status line, explain drawer on every figure | The §4 run shows $500 → $420 → $435 → $500, and "how did we get $420" is answered on screen | Sun 02:00 |
| C6 ∥ C5 | **Ops console: trail and scenario runner** | Account timeline (both balances after every event), transaction trail (provider event → our decision → holds and lines → balances → evidence), deliveries log with duplicates and rejects, a scenario runner page that calls C4, including "send settlement again" | **Prototype milestone:** both roles can run and explain the §4 scenario on the deployed preview (fakes) | Sun 02:00 |
| C7 | **Lithic live: card** | Lithic adapter (webhook normalisation, sandbox simulate calls), real-time authorisation decided against available under the business lock | Concurrency test: two $300 authorisations against $500, exactly one approved; §4 passes **live** on the Lithic sandbox | Sun 05:00 |
| C8 ∥ C7 | **Increase live: incoming funds** | Increase adapter; inbound ACH credit (push) and funding pull; "spendable on…" from the banking-day rule | Workflow 1 on screen: funds recorded, with the date they become available; a returned pull after spending shows a negative balance and a break | Sun 05:00 |
| C9 | **Outbound payment** | Owner "send payment" form with an `Idempotency-Key` (`idempotency_keys` table); Increase transfer; pending → completed / returned shown on the owner side and in the trail; the owner activity gains outbound payment items here (Pending, Completed, Returned) | Workflow 3 live; the same key and body returns the stored response, another body returns 422 | Sun 08:00 |
| C10 | **Reconciliation and faults** | Polling of provider list APIs through the same pipeline; `recon_runs`, `recon_breaks`, `fault_switches`; "drop next webhook" and "skew next posting"; breaks queue; replay | Workflow 5: a dropped webhook shows as `missing_internally` and replay clears it; a skewed posting shows as `amount_mismatch` | Sun 10:00 |
| C11 | **Maker-checker corrections** | `corrections` and `audit_log` tables; ops-alice proposes, ops-bob approves; a correction entry linked to the entry it corrects; the database rejects a maker approving their own correction | The amount mismatch from C10 is fixed through the queue, visible in the trail | Sun 11:30 |
| C12 | **Submission docs and evidence** | README (track, live vs simulated, demo credentials, curl examples), VERIFICATION.md, SECURITY.md, decision log brought up to date, sandbox evidence links | A reader can follow the README to run both roles | Sun 13:00 |

Then the video (≤ 5 minutes) and submission, with time to spare before 14:48.

## Cut to meet the deadline

These were Should or Could items, and are now left out (recorded in DECISIONS):
- Payment defence with a cooling-off period and TOTP step-up.
- The integrity check page (the database triggers and tests still enforce the §10 invariants).
- Better Auth: replaced by seeded demo users with a signed session cookie (C3).
- Incoming vendor debits, tiered availability, timeline export.

## Owner decisions that block commits

- **Before C3 deploys:** apply migrations 0002 onwards to production.
- **Before C7 and C8:** webhook URLs registered in the Lithic and Increase sandboxes (done in M0; check they still point at the deployed URL).
- **Any time:** start Docker Desktop, so integration tests run on a throwaway local Postgres instead of the shared dev branch.

## Earlier milestones (superseded)

M0 Skeleton ✅ (Fri 21:00). The M1–M5 milestones are replaced by the commit stack above.

## M0 steps
1. `create-next-app` (TypeScript, App Router, Tailwind, `src/`), pnpm, Biome, strict tsconfig, Vitest, folder skeleton (`src/core`, `src/db`, `src/providers`).
2. GitHub Actions: install → typecheck → lint → test (Postgres service container).
3. Neon project (main + dev branch); Drizzle config; first migration (§ order below, tables only).
4. Vercel project linked to the repo; environment variables set; deploy; `/api/health` returns DB time.
5. `/api/webhooks/lithic`, `/api/webhooks/increase` (verify + log the delivery only) and `/api/lithic/asa` (approve everything, logged). Register them with the sandboxes.
6. Experiments: does Lithic ASA reach us within the deadline; does Lithic resend reuse the same `msg_` ID. Record them in INTEGRATIONS.md.
7. Design direction: type scale, palette for in / out / held / pending, number formatting.

## Migration order
1. `businesses`, `users` (+ Better Auth tables), `cards`, `external_accounts`
2. `ledger_accounts`, `journal_entries`, `journal_lines` (+ balanced-entry deferred trigger)
3. `holds`, `hold_events`, `entry_links`
4. `provider_events` (UNIQUE provider, event_id), `webhook_deliveries`
5. `card_authorizations`, `ach_transfers`, `ach_transfer_events`
6. `recon_runs`, `recon_breaks`, `corrections`, `idempotency_keys`, `audit_log`, `fault_switches`
7. Roles and grants: app role without UPDATE/DELETE on append-only tables; triggers rejecting changes

## Environment variables
`DATABASE_URL`, `DATABASE_URL_UNPOOLED` (migrations), `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`,
`LITHIC_API_KEY`, `LITHIC_WEBHOOK_SECRET`, `LITHIC_WEBHOOK_SECRET_PREVIOUS`,
`INCREASE_API_KEY`, `INCREASE_WEBHOOK_SECRET`, `INCREASE_WEBHOOK_SECRET_PREVIOUS`,
`CRON_SECRET` (GitHub Actions → `/api/cron/poll`), `DEMO_TOTP_SECRET`.

## Needs the account owner
- Push access to `github.com/ChanEuJun/shiba-bank` (CI and Vercel deploy from it).
- Vercel and Neon accounts (free), linked to GitHub; or Vercel/Neon CLI login on this machine.
- After the first deploy: register webhook URLs in the Lithic and Increase dashboards (or via API), and enable Lithic ASA.
