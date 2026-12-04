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
Decision: a documented, ops-only scenario API drives every simulated step (card auth, settle, reverse, ACH in/out, returns). Each step uses the provider's sandbox simulation where one exists (labelled LIVE) and our simulator where not (labelled SIMULATED). Either way, effects arrive through the real webhook endpoint. An ops replay endpoint re-delivers a stored raw event through the same path. `POST /api/sim/accounts` creates a fresh funded test business per run. The ops scenario-runner page and the repo's acceptance tests are clients of this API.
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
