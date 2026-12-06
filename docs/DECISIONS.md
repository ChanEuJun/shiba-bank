# Decision log

Short, dated entries. Each records the decision, the options considered, why, and any assumption made where the brief is silent.

## 2026-12-04 — Time box and build plan
Decision: 48-hour trial, from 2026-12-04 14:48 GMT to 2026-12-06 14:48 GMT. Target: deployed core workflow by about hour 36 (2026-12-06 02:48), leaving the rest for the video, evidence and README.
Options considered: build every extension, or build the core plus one theme feature and document the rest.
Why: the brief says to make the core workflow work end to end and to document gaps. Anything outside the core is built only if time allows; otherwise it is written up.
Assumption(s) recorded: none.

## 2026-12-04 — Where documentation lives
Decision: `docs/ARCHITECTURE.md` and `docs/DECISIONS.md` live in this repo and are committed as decisions are made, before any code depends on them.
Options considered: write the docs at the end.
Why: a log whose dates match the commit history is more credible.
Assumption(s) recorded: none.

## 2026-12-04 — We are the ledger; providers are rails
Decision: Shiba Bank's own ledger is the source of truth for the owner's money. External providers move money and send events. Their records are what reconciliation compares against. If a phase-2 provider exposes an account balance, it may be shown as an extra reconciliation check, never as the balance.
Options considered: mirror the provider's balance (less work, but "how did you get $420" would be answered by "the API said so"); our ledger plus the provider balance as a check.
Why: the brief asks ops to investigate differences between the app and external records. That needs two independent records.
Assumption(s) recorded: none.

## 2026-12-04 — Money representation
Decision: amounts are integer cents (`bigint`), always positive. Direction comes from the entry, not the sign. Every money row has `currency char(3) NOT NULL CHECK (currency = 'USD')`.
Options considered: `numeric(19,4)`.
Why: integer cents are exact and match what payment providers send. Fractions of a cent (FX, interest) are out of scope. The currency column makes "multi-currency left out" a schema-ready choice rather than a rewrite.
Assumption(s) recorded: USD only, per the brief.

## 2026-12-04 — Event timestamps
Decision: provider events store `occurred_at` (provider time) and `received_at` (our time). Ledger entries store `effective_at` (when it affects balances) and `created_at`. Balances are computed "as of" an `effective_at`, so the step-by-step timeline is a query, not stored snapshots.
Options considered: a single `created_at`.
Why: separating when something happened from when we learned about it is how replayed or stale webhooks, backdating and reconciliation timing differences get detected. The storage cost is one column per table.
Assumption(s) recorded: none.

## 2026-12-04 — Testing surface: API first, UI on top
Decision: a documented, ops-only scenario API drives every simulated step (card auth, settle, reverse, ACH in/out, returns). Each step uses the provider's sandbox simulation where one exists (labelled LIVE) and our simulator where not (labelled SIMULATED). Either way, effects arrive through the real webhook endpoint. An ops replay endpoint re-delivers a stored raw event through the same path. `POST /api/ops/sim/businesses` creates a fresh funded test business per run. The ops scenario-runner page and the repo's acceptance tests are clients of this API.
Options considered: a UI-only runner; driving steps from scripts or provider dashboards.
Why: reviewers can test by clicking or with their own HTTP tests, and isolated accounts stop runs interfering with each other. A replayed duplicate proves the same thing as a real provider retry.
Assumption(s) recorded: none.

## 2026-12-04 — Ledger shape: double-entry plus raw events
Decision: an immutable raw provider-events table plus a double-entry ledger (accounts, journal entries whose lines sum to zero). Each journal entry references the `source_event_id` that caused it.
Options considered: single-entry signed rows; event-sourced ledger rebuilt from events; plain double-entry.
Why: double-entry shows where money went (customer account ↔ card/ACH clearing ↔ suspense). The event link gives "explain this number" a direct chain: balance → entries → webhook.
Assumption(s) recorded: none.

## 2026-12-04 — Card authorisation decisions
Decision: preferred: real-time authorisation decided by our app against our own available balance (provider calls us synchronously). Fallback if no suitable card sandbox offers this without an approval wait: authorisation simulated internally and labelled SIMULATED, with the same decision code behind an adapter so the real-time path can plug in.
Options considered: the provider decides using limits we sync to it.
Why: only if we decide does "available" live in one place, and only then can concurrent spends against the last dollars be tested for real.
Assumption(s) recorded: final choice depends on phase-2 sandbox findings.

## 2026-12-04 — Outbound payment rail
Decision: outbound payments use ACH credit only.
Options considered: wire, RTP/FedNow, internal book transfer.
Why: ACH is the rail where "pending → completed → returned" happens naturally, including returns after completion. NACHA return codes give returns a concrete reason.
Assumption(s) recorded: one outbound method is enough (brief).

## 2026-12-04 — Theme: trust-lite
Decision: "every number explains itself" is the main feature. One security feature is built: payment defence (new payee → cooling-off hold + step-up auth, using a `held_for_review` payment state). `SECURITY.md` holds the threat model. Hash-chained ledger and post-quantum crypto-agility are documented, not built.
Options considered: correctness only; full trust theme (all security features built); transparency only.
Why: explain-this-number is needed for the debrief anyway. One built security feature uses the author's background without taking time from the core workflow. Each left-out item is justified in the "left out on purpose" list.
Assumption(s) recorded: none.

## 2026-12-04 — Process for phase 1
Decision: full option-by-option questions only for decisions that change the build. The rest are approved as a batch of defaults. Sandbox sign-ups and fact-finding run in parallel (signing up commits to nothing). Phase 1 targeted by about 21:00 GMT, phase 2 by about 22:30 GMT on 2026-12-04.
Options considered: grilling every area in full.
Why: about 45 hours remain, and approval waits are the biggest schedule risk.
Assumption(s) recorded: none.

## 2026-12-04 — Funding methods
Decision: two ways to fund the account. (1) Inbound ACH credit (push): the owner's other bank sends money in. (2) Funding pull: the owner links their own external business account and Shiba originates an ACH debit against it. Incoming vendor debits against the Shiba account (Shiba as RDFI) are a "could" item, built only if the core is done by hour 30. Collecting subscription revenue from the business's own customers is left out on purpose.
Options considered: push only; ops-booked deposits; collections.
Why: the pull is where availability becomes a real risk decision (R01 insufficient funds can come back after the money was spent). Pulls are corporate (CCD) entries, so unauthorized returns (R29) must arrive within 2 banking days, unlike consumer R10 (60 days). Outbound payments and pulls share one ACH engine.
Assumption(s) recorded: the linked external account is verified without a separate verification flow (micro-deposits or instant verification are left out).

## 2026-12-04 — Card holds live outside the ledger
Decision: an authorisation moves no money, so it writes no journal entry. Holds are append-only records outside the ledger: `holds` (the placement) plus `hold_events` (captured / released / expired). The active hold amount is calculated from those events. The ledger contains only money that has moved.
Options considered: two-phase pending entries in the ledger (posting or voiding means changing a ledger row); moving funds to a "held" sub-account (writes entries for money that has not moved and blurs recorded vs available).
Why: "how did you get $420?" = $500 of posted entries − $80 active hold, each pointing at its source event.
Scenario entries (bank's view; customer deposits are a liability):
- Step 0, $500 inbound ACH credit settles: Dr ach_clearing 500 / Cr customer_deposits:biz1 500.
- Step 1, $80 authorisation: no journal entry; hold H1 placed for 80.
- Step 2, settles at $65: Dr customer_deposits:biz1 65 / Cr card_settlement_clearing 65; hold_events captured(65), released(15).
- Step 2b, same settlement event again: nothing; a duplicate delivery is recorded.
- Step 3, settled charge reversed: Dr card_settlement_clearing 65 / Cr customer_deposits:biz1 65, linked to the step-2 entry, which is kept.
Assumption(s) recorded: none.

## 2026-12-04 — Webhook processing
Decision: synchronous. Verify the signature → insert into `provider_events` with UNIQUE(provider, event_id) → apply ledger and hold effects → commit → 200, all in one database transaction. A duplicate hits the unique constraint and applies nothing. Every HTTP delivery (duplicates, bad signatures, stale timestamps, same ID with a different payload) is logged in `webhook_deliveries`. Events whose parent has not arrived are stored as `parked` and applied when it does. Polling the provider events/list APIs catches missed webhooks and reuses the reconciliation code.
Options considered: an inbox with an async worker; webhooks only.
Why: idempotency rests on one database constraint, which is easy to show. It works on serverless hosting. Polling is needed anyway because some sandboxes (Increase) do not retry webhooks.
Assumption(s) recorded: none.

## 2026-12-04 — ACH transfer state machine
Decision: shared by outbound payments and funding pulls: `created → held_for_review → submitted → settled → returned`, plus `failed` and `cancelled`. `settled` shows as "Completed" but is not final. A return creates a new linked entry and the original stays. There is no `finalized` state: "returnable until" is calculated from `settled_at` plus the return window.
Options considered: a `finalized` state set by a scheduled job.
Why: ACH can be returned after completion, and calculating the window on read avoids a background job.
Assumption(s) recorded: a 2-banking-day return window for the codes we simulate (R01, R02, R03, R29).

## 2026-12-04 — Funds availability
Decision: inbound ACH credits (push) become available at settlement. Funding pulls are recorded at settlement but become available only after the return window (settlement + 2 banking days). The UI shows "arriving, spendable <date>".
Options considered: pulls available at settlement; tiered (first $X at once, rest after the window).
Why: a pull can come back as R01 after it was spent, leaving a negative balance the bank absorbs. Tiered availability is realistic for established accounts but is one more rule to explain.
Assumption(s) recorded: electronic credits made available at settlement meet funds-availability rules (Reg CC wording to be confirmed before quoting it). The scenario's opening $500 is a push.

## 2026-12-04 — Simulated clock for test accounts
Decision: accounts created through the scenario API carry a `clock_offset` that ops can advance (labelled SIMULATED). Our time-based rules (availability, hold expiry, return windows) use `account_now()`. Provider `occurred_at` and our `received_at` stay real, and `effective_at` uses account time. Normal accounts have offset 0.
Options considered: real time only; backdating provider events.
Why: the scenario needs "two days later", and sandboxes set their own timestamps.
Assumption(s) recorded: none.

## 2026-12-06 — The simulated clock moves back as well as forward
Decision: ops can move a test account's clock back, but not before real time (offset ≥ 0, already a database constraint). The scenario runner shows the account's time, ticking live.
Options considered: forward only; allowing a negative offset.
Why: going back lets ops replay "two days later" without making a new business. It undoes only what the clock decides when a figure is read (hold expiry, availability). Entries already written stay. A negative offset would put account time behind the provider's real timestamps.
Assumption(s) recorded: none.

## 2026-12-04 — When outbound payments hit the balance
Decision: while created / held_for_review, a reservation (hold mechanism, source `ach_out`) reduces available only. On submission: Dr customer_deposits / Cr ach_clearing, and the reservation is released. Settlement only changes the status. A return is a new linked credit, available immediately. Cancelling during review releases the reservation and writes no entry.
Options considered: debit at creation; debit at settlement.
Why: the same rule as cards: a promise moves no money, sending it does.
Assumption(s) recorded: none.

## 2026-12-04 — Corrections: maker-checker
Decision: corrections are new adjusting entries with a reason, maker and checker. Two seeded ops users. The server refuses approval by the maker. "Replay missed event" and "mark as explained" go through the same queue and need one ops user.
Options considered: a separate approver role; owner acknowledgement.
Why: reviewers can see both a successful approval and a refused self-approval.
Assumption(s) recorded: none.

## 2026-12-04 — Discrepancies on demand
Decision: two fault switches, on test accounts only, written to the audit log and labelled SIMULATED FAULT. "Drop next webhook" produces a missing-internally break, resolved by replay. "Skew next posting by $X" produces an amount mismatch, resolved by a maker-checker correction.
Options considered: changing provider sandbox objects after the fact.
Why: the video needs both kinds of break on demand. The skew switch also demonstrates the correction flow.
Assumption(s) recorded: none.

## 2026-12-04 — Card lifecycle and integrity defaults
Decision:
- The first settlement consumes the hold and releases the rest. A later settlement with a new event ID is a real split shipment and posts as another debit.
- A settlement larger than the hold posts anyway. If available goes negative, an over-settlement break is flagged.
- Holds expire after 7 days, calculated on read; a provider expiry event also releases the hold.
- An authorisation reversal releases the hold and writes no entry. A settled-charge reversal is a new linked credit, available immediately.
- A force post (settlement with no authorisation) posts and is flagged. A reversal that arrives before its settlement is parked.
- `SELECT … FOR UPDATE` on the customer account row in every path that reduces available.
- Deduplication on the provider event ID. The same ID with a different payload hash is flagged as a conflict and not applied.
- Clearing balances stand for money owed to or from the network. Daily network netting is left out.
Options considered: see the architecture spec, areas B, E and F.
Why: these are the standard card-issuer behaviours, and each edge case is either handled or visible to ops.
Assumption(s) recorded: 7-day hold expiry; reversal credits are available immediately.

## 2026-12-04 — Architecture approved (phase 1 closed)
Decision: `docs/ARCHITECTURE.md` approved as written, including every DEFAULT in §9: TOTP step-up, 24h payee cooling-off, no Postgres RLS (scoping by business_id plus IDOR tests), the scope table, and subscription collections as the debrief's "left out" answer.
Options considered: see §9.
Why: the defaults follow from the decisions above. Stack choice (TypeScript-only vs Python API + React) and a VERIFICATION.md were raised and deferred to phase 3.
Assumption(s) recorded: as listed in ARCHITECTURE.md §11.

## 2026-12-04 — Card provider: Lithic
Decision: Lithic (sandbox) for card issuing: card creation, real-time authorisation (ASA) answered by our app, and simulated clearing, void and return. Lithic's own spend limits are set high so our available balance is the only real limit.
Options considered: Increase cards (4s real-time decisions, sandbox webhooks not retried, would put both rails on one provider); Column (sign-up status unconfirmed); Stripe Issuing (ruled out: a UK account gets GBP cards and Issuing starts with contacting sales).
Why: Lithic lets you enable ASA in sandbox yourself, simulates settlement for a different amount and multiple settlements, signs webhooks (Standard Webhooks), keeps an events list API and has a resend API.
Assumption(s) recorded: the sandbox write limit (1–2 per second) is enough for the demo.

## 2026-12-04 — ACH provider: Increase (no Plaid)
Decision: Increase (sandbox) for all ACH: inbound credits (push), originated debits (funding pull), originated credits (outbound payments), and submit/settle/return simulation with reasons mapped to NACHA codes. One Increase account per business supplies its account and routing number.
Options considered: Plaid Transfer for the pull (any R-code, but a third integration holding no account); Column; Dwolla; Moov.
Why: one integration covers every ACH step. Lithic plus Increase are two distinct providers, each supporting different core workflow steps.
Assumption(s) recorded: instant account verification (e.g. Plaid Auth) is left out; the linked funding account counts as verified.

## 2026-12-04 — Polling as the backstop for missed webhooks
Decision: provider events are fetched (1) straight after every scenario-API call, (2) before each reconciliation run, and (3) on a schedule every few minutes if hosting allows cron. Polled events go through the same deduplication as webhooks.
Options considered: on demand only.
Why: Increase's sandbox does not retry webhooks. A webhook and a poll delivering the same event apply it once, which is a second proof of idempotency.
Assumption(s) recorded: none.

## 2026-12-04 — The debrief duplicate
Decision: preferred: Lithic's resend API re-delivers the real settlement webhook, and delivery #2 shows as `duplicate`. Fallback: our ops replay button. Whether resend keeps the same event ID will be tested. If it doesn't, deduplication uses the event token inside the payload.
Options considered: replay button only.
Why: a duplicate sent by the provider itself is the strongest evidence.
Assumption(s) recorded: to be verified against the sandbox.

## 2026-12-04 — Provider balances not shown
Decision: provider account balances are not shown. Reconciliation is per transaction. An ops-only "rail check" (Increase balance vs our ACH-only entries) is a "could" item.
Options considered: showing provider balances next to ours.
Why: Increase only sees ACH money and Lithic only sees card money, so neither balance can equal our recorded balance, and showing them would confuse reviewers.
Assumption(s) recorded: none.

## 2026-12-04 — Language and verification
Decision: TypeScript everywhere (Next.js for UI and API, Postgres, raw SQL on the money paths). Add `docs/VERIFICATION.md` mapping each risk to its check and evidence, with CI from the first commit of code. Hosting, libraries and auth provider are still open (phase 3).
Options considered: Python FastAPI backend + React frontend (strongest language for the author, excellent property testing, but two deploys and an API contract: about 3–4 hours more); Python full-stack (UI would not meet the bar); C++ (no web tooling, memory-safety risk).
Why: one language and one deploy matter most in 48 hours, and the UI will be judged. Money correctness lives in SQL transactions, constraints and locks, whatever the app language.
Assumption(s) recorded: reviewers judge testing and verification process more than individual lines of code.

## 2026-12-04 — Refund matching and entry links
Decision: relationships between entries (reverses, returns, corrects) live in an append-only `entry_links` table, not in entry columns. A card refund posts its credit immediately. It is then matched to its purchase by card + merchant descriptor + amount ≤ the unrefunded part of the charge, oldest first. One candidate → auto link. Zero or several → `unlinked_refund` break, and ops links it by hand.
Options considered: ops link every refund by hand; passing the original ID through our scenario API's metadata (makes the demo neat but hides the real problem).
Why: the smoke test showed Lithic's refund is a separate transaction with nothing linking it to the purchase, as on real card networks. Entries are immutable, so a link found later can't be written into the entry.
Assumption(s) recorded: descriptor + card + amount is enough to match a refund for this demo; real issuers also use the acquirer reference number (ARN), which isn't modelled.

## 2026-12-04 — Expected timing differences with Increase
Decision: we keep posting funding pulls at settlement. Reconciliation treats an Increase `ach_transfer_intention` with no matching entry from us, on a transfer not yet settled, as an expected timing difference. It becomes `missing_internally` only after the settlement window. Our `settled` state is read from Increase's settlement details, because Increase has no `settled` status. Polling straight after a call retries briefly, because provider state can lag the simulation call (Lithic void took seconds).
Options considered: post pulls at submission to match Increase.
Why: posting at submission would count money that hasn't arrived and can still be returned, weakening the availability story.
Assumption(s) recorded: none.

## 2026-12-04 — Hosting and database
Decision: Vercel (Hobby) for the Next.js app, Neon (free) for Postgres, using the pooled driver with full transactions. The scheduled poll runs as a GitHub Actions workflow every ~10 minutes calling `/api/cron/poll`. CI runs tests against a Postgres service container, never the deployed database.
Options considered: Railway (always on, but runs on trial credit that may expire while reviewers test); Fly.io (more setup, smaller free allowance).
Why: free with no time limit. Serverless cold starts (~1s) are well inside Lithic's 6s ASA deadline. Vercel Hobby cron only runs daily, so Actions provides the schedule.
Assumption(s) recorded: none.

## 2026-12-04 — Login and step-up auth
Decision: Better Auth, with users and sessions in our Postgres, roles, and TOTP two-factor. Step-up for payments = a server-side TOTP check when a payment is created (or `otplib` against the stored secret if the plugin can't do it per action).
Options considered: Clerk (managed, but user data is held by a third party); writing our own.
Why: no third-party account, demo users come from our seed script, and no hand-written auth to defend.
Assumption(s) recorded: none.

## 2026-12-04 — Code layout, data access, UI, tooling
Decision:
- One Next.js app: `src/core` (pure money logic), `src/db` (schema, migrations, money SQL), `src/providers/{lithic,increase,fake}`, `src/app`.
- Drizzle for schema and ordinary queries; hand-written SQL for locking, posting and balance queries; database grants and immutability triggers in plain SQL migrations. Zod at every API and webhook boundary.
- UI: shadcn/ui + Tailwind, TanStack Table, Recharts, lucide. Design direction set at the end of M0.
- Tooling: pnpm, Biome, strict TypeScript, Vitest (with real Postgres), fast-check, Playwright, GitHub Actions CI, pino with redaction, Vercel environment variables with two webhook secrets for rotation.
Options considered: a Turborepo monorepo; an ORM for every query; Mantine or MUI.
Why: the smallest setup that keeps money logic testable in isolation and every money query visible.
Assumption(s) recorded: none.

## 2026-12-04 — Deploying from the CLI; registrations by API
Decision: Production deploys run `vercel deploy --prod` from a clean, CI-green `main`. `.vercelignore` excludes `.env*`, `SPEC.md` and `evidence/`. Webhook subscriptions and ASA enrolment were created through the providers' APIs, and their signing secrets went straight into Vercel as sensitive variables without being printed.
Options considered: Vercel's GitHub integration, which deploys on every push (connecting failed: the Vercel GitHub app is not installed on the repo; it can be added later without changing anything else).
Why: it works now, and a deploy only happens after CI is green.
Assumption(s) recorded: none.

## 2026-12-04 — Out-of-order events are normal
Decision: The event processor never assumes delivery order. Each provider event drives an idempotent transition on the object it names (an ACH transfer, a card transaction). An event for a later state catches up along the shortest path in the state diagram, applying each step's effects and marking skipped steps `inferred`. An event for an earlier state is stale, a no-op, even after a terminal state. Anything else is parked for review.
Options considered: buffering and reordering events by `occurred_at`.
Why: Increase delivered `.updated` before `.created` in our first live test. Idempotent transitions are simpler than reordering and also cover duplicates. Catch-up matters because a dropped webhook (or our fault switch) would otherwise leave a transfer stuck, since polling reports the same later state.
Assumption(s) recorded: none.

## 2026-12-04 — Design direction
Decision: The look follows corgi.com's palette: warm off-white, near-black ink, dark buttons, and an orange accent used sparingly. Money colours work the way Revolut's do: money in is green with "+", money out is ink with "−", held is striped orange, arriving is dashed slate, and red is used only for problems. Geist is used throughout, with tabular figures for amounts. There is a thin sandbox marker at the top of every page. The owner app is spacious and plain. The ops console is dense, and its centrepiece is the transaction trail: every stage of a transaction (provider event, decision, journal entries, balances after, evidence) shown step by step for an auditor. Light mode only, desktop only, polish over breadth. Full detail is in docs/DESIGN.md.
Options considered: a custom muted-amber palette; Urbanist (no tabular figures, so amounts in columns would not line up); an "explain this number" drawer in the owner app.
Why: The palette and font match the company we are building for. Owners do not need ledger detail; auditors do.
Assumption(s) recorded: none.

## 2026-12-04 — How we keep code quality high
Decision:
- Rules over prose: when something must be true, enforce it with a type, a database constraint, a lint rule, a test or a shared helper before writing it down (CLAUDE.md).
- Biome, with these rules set as errors in `biome.json`: `noExplicitAny`, `noNonNullAssertion`, `noParameterAssign`, `useConst`, `noUnusedVariables`, `noUnusedImports`. Its recommended rules are on too.
- `scripts/check-conventions.mts` (run by `pnpm lint`) fails on: comments in any `.ts`, `.tsx` or `.mts` file, root config files included; top-level arrow or function-expression constants (use `function` declarations); impure `src/core` (no `next`, `pg`, `drizzle-orm`, `@/db`, `@/providers`, `Date.now()`, `new Date()`, `Math.random()` or `process`); banned synonyms in `src/core`, `src/db` and `src/app`; a `src/core` module without its `tests/unit/<name>.test.ts`.
- No comments: names, types and tests carry the meaning. Rationale lives here.
- `pnpm check` runs typecheck, lint and tests, including property tests (fast-check) and integration tests on real Postgres. It must pass before any commit. CI runs the same steps on every push to `main` and every pull request, against a Postgres service container.
- Agent-written work is checked by a separate verifier agent (lint, conventions, the ARCHITECTURE §10 invariants, full suite) before it is committed. The owner reviewed the first agent outputs by hand. Only once those passed was work handed to a swarm.
- Mistakes are logged in `docs/REVIEW_LOG.md`. A mistake seen twice becomes a rule.
Options considered: code review by hand only; ESLint with a large plugin set; comments or JSDoc as documentation.
Why: many agents write code at speed, and mechanical checks scale where prose does not.
Assumption(s) recorded: none.

## 2026-12-05 — Sessions: stateless, 12 hours, Lax cookie
Decision: the session is an HMAC-SHA256 signed cookie (`HttpOnly`, `SameSite=Lax`, `Secure` in production) that lasts 12 hours and carries the user id, role and business id. Nothing is stored server-side. There is no sign-in rate limit.
Options considered: a sessions table (revocable); a rate limit on `/api/sign-in`; a CSRF token on every form.
Why: this is a sandbox-only demo with seeded users and fictional money. `SameSite=Lax` stops cross-site POSTs from carrying the cookie, which is the CSRF defence. Accepted consequences: a deleted or demoted user stays valid until their cookie expires, and passwords can be guessed at network speed (scrypt cost is the only brake).
Assumption(s) recorded: revisit all three before any real use.

## 2026-12-05 — Error pages are exempt from the requireRole lint rule
Decision: `error.tsx` files under `/app` and `/ops` need not call `requireRole`. Lint still fails if one imports from `@/db`, `@/auth`, `@/core` or `@/providers`.
Options considered: a single site-wide `src/app/error.tsx` outside the checked folders; no error page at all (Next's default page).
Why: an error boundary is a client component and cannot call `requireRole`. It shows fixed copy and a retry button and touches no customer data. The page it replaces has already passed the proxy and its own `requireRole`. The import ban keeps that true as the file changes.
Assumption(s) recorded: none.

## 2026-12-05 — C11 maker-checker corrections cut (P6)
Decision: **cut for submission.** Do not ship the `corrections` table, propose/approve UI, or self-approve refusal before the deadline. Workflow 5 is carried by C10/P5: ops surface `missing_internally` and `amount_mismatch` on `/ops/breaks`. Closing `missing_internally` uses Replay (already live). Closing `amount_mismatch` via maker-checker stays unbuilt for now.
Options considered: build C11 before the video; document cut and submit with breaks visible.
Why: the five demo workflows require surfacing a missing or mismatched transaction, not closing an amount mismatch on camera. Replay already resolves dropped webhooks. Time after P5 goes to submission docs (C12) and the video. `audit_log` already exists from P5 fault switches; no production migration is needed for this cut.
Later if time: un-cut as a focused slice on existing ledger plumbing (`writeEntry` correction effect, `entry_links.corrects`, `journal_entries.correction_id`). Shape: `corrections` table owns propose → approve/reject; approve in one TX posts the adjusting entry, links it, resolves the break, audits; DB refuses self-approve. Not required for SPEC core workflow 5.
Assumption(s) recorded: the submission video shows an open `amount_mismatch` (or only `missing_internally` + replay) rather than alice/bob approving a correction.

## 2026-12-05 — Payment defence and TOTP left out
Decision: confirm the BUILD_PLAN cut: no cooling-off hold on new payees and no TOTP step-up. Outbound payments create → submit without `held_for_review` for the demo path.
Options considered: build D6/H3 as originally decided for trust-lite.
Why: core money workflows and explain-this-number already consume the schedule; payment defence was marked Should and cut to meet the deadline. Threat model and residual risk live in `docs/SECURITY.md`.
Assumption(s) recorded: none.

## 2026-12-06 — One debit card, no credit card
Decision: the business gets one card product: a debit card. Our ASA approves a purchase only against the business's available balance. "Credit" on the Cards page means a refund to the card (Lithic `simulate/return`); it is not a credit line. Lithic reports that refund as a separate transaction that names no purchase, so the pipeline parks it and the balance does not change; the page says so.
Options considered: a credit card alongside the debit card.
Why: a credit card needs a credit line, a receivable account in the ledger, interest and statements. None of that is in the brief, and the debit card already exercises holds, clearing and refunds.
Assumption(s) recorded: none.

## 2026-12-06 — Card details read on demand, sandbox only
Decision: the full card number, CVV and expiry are read from Lithic on demand by an owner-scoped route (`/api/app/cards/[cardId]/secrets`) that answers with `Cache-Control: no-store, private`. They are never stored, never logged and never returned from server actions; the purchase and refund actions read the PAN server-side and use it only for the simulate call. The route and the reader refuse with `not_sandbox` when `LITHIC_ENV=production`.
Options considered: storing the PAN; Lithic's hosted embedded card UI (an iframe served by Lithic).
Why: showing the details is what makes the card feel real in the demo, and sandbox PANs are not real card numbers. For real cards this would move to Lithic's embedded card UI so PANs never touch our servers and we stay out of PCI DSS scope for card data.
Assumption(s) recorded: none.

## 2026-12-06 — Lithic card memo is the business name
Decision: every Lithic card's `memo` is the business name (trimmed, at most 255 characters), so the Lithic dashboard shows whose card it is. Cards issued before this change are renamed by `scripts/lithic-card-names.mts`. Mapping a Lithic card back to a business uses `cards.provider_token` only, never the memo.
Options considered: leave the memo empty; put the business id in the memo.
Why: an operator reading the Lithic dashboard should not need our database to know whose card it is. The memo is free text that anyone with dashboard access can change and two businesses can share, so it cannot identify a business.
Assumption(s) recorded: none.

## 2026-12-06 — Declined purchases are read back from Lithic
Decision: after simulating a purchase, the Cards page action looks for our `card_authorizations` row for a few seconds. If none appears, it reads the decision from Lithic (`GET /v1/transactions/{token}`) instead.
Options considered: write a row for every declined authorisation.
Why: an insufficient-funds decline returns from the ASA before any event is stored, so nothing in `card_authorizations` records it (the decline is in the deliveries log). The row is also absent when the action runs locally, because the ASA is enrolled against production. Lithic's own record is correct in both cases.
Assumption(s) recorded: none.

## 2026-12-06 — Reconciliation against provider list records
Decision: Run recon now compares our ledger with each provider's own records: Increase `GET /transactions` (and `GET /ach_transfers`) per funding account we hold, Lithic `GET /v1/transactions` per card we hold, and for scenario businesses the fake provider's append-only `fake_provider_records`. Both sides compute one key per money movement: `<provider>:card:<authorisation token>:clearing|return`, `<provider>:ach:<transfer id>:intention|return`, `<provider>:credit:<record id>`. Lithic counts only approved `CLEARING` and `RETURN` events. Amounts fold per key into a signed net, so direction is compared as well as size. A provider record we have no entry for is `missing_internally`; an entry the provider has no record of is the new `missing_externally` (migration 0013). A provider whose list call fails is left out of matching on both sides and the run is recorded `partial` or `failed`, shown on `/ops/breaks`; Lithic 429s are retried with back-off. A unique index allows one open break per key and kind.
Options considered: webhook event IDs as the key; treating a failed list as empty; keeping the `dropped_by_fault` delivery as the fake provider's record.
Why: list APIs don't return webhook event IDs, so they cannot be the key. Treating a failed list as empty would turn every entry into a false `missing_externally`. Signing amounts is what makes a returned inbound credit (a negative Increase transaction, the production $500 case) show as money we never booked. The fake provider needs its own record of what it sent, independent of whether delivery was dropped, or the demo would be checking the fault switch against itself.
Assumption(s) recorded: Increase credits are keyed by the transaction id; credits applied before this change carry no record id, so recon asks Increase for the event's associated object. Lithic card scope is every card row we hold, one list call per card.
