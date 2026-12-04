# Build plan

Deadline: 2026-12-06 14:48 GMT. Times are targets, in GMT.

| Milestone | Target | Done when |
|---|---|---|
| M0 Skeleton ✅ (21:00) | Fri 23:00 | Scaffold + CI green + deployed to Vercel with Neon; `/api/health` hits the DB; ASA endpoint answers Lithic; resend experiment done; design direction set |
| M1 Money core | Sat 12:00 | Ledger, holds, entry_links, balance formulas, webhook pipeline, idempotency; scenario acceptance test passes on fakes; property + concurrency tests |
| M2 Providers | Sat 18:00 | Increase + Lithic adapters, ASA decisions, polling, scenario API; scenario passes **live** |
| M3 Ops | Sat 23:00 | Reconciliation + faults, maker-checker corrections, payment defence + TOTP, refund matcher, integrity page |
| M4 UI + docs | Sun 11:00 | Polished owner and ops UI, explain drawers, timeline; README, VERIFICATION.md, SECURITY.md |
| M5 Ship | Sun 14:48 | Video ≤ 5 min, evidence links, submission (≈3h buffer) |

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
