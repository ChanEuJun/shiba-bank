# Shiba — Architecture

> Track 3 · Neobank (business banking). Phase 1 output, 2026-12-04.
> Every decision here has a dated entry in [`DECISIONS.md`](./DECISIONS.md).
> Approved 2026-12-04, including all §9 defaults.

---

## 1. Principles

1. **We are the ledger; providers are rails.** Our double-entry ledger is the source of truth. Provider records are what reconciliation checks against.
2. **Balances are calculated, never stored as editable numbers.** Each one is a sum over immutable rows.
3. **A promise moves no money; sending it does.** Card authorisations and outbound payments not yet sent are *reservations* outside the ledger. Journal entries are written only when money actually moves.
4. **Nothing is edited or deleted.** Reversals, returns and corrections are new entries linked to the originals.
5. **Every number explains itself.** Balance → reservations and entries → source event → raw webhook delivery.
6. **Idempotency is a database constraint.** UNIQUE(provider, event_id), not application logic.

---

## 2. Money model

### 2.1 Chart of accounts (from the bank's point of view)

| Account | Type | Meaning | Normal balance |
|---|---|---|---|
| `customer_deposits:<business>` | Liability | What the bank owes the business. This is the owner's recorded balance | Credit |
| `card_settlement_clearing` | Liability | Owed to the card network for settled purchases, not yet netted | Credit |
| `ach_clearing` | Clearing | ACH money in transit between us and the ACH network (either direction) | Either |
| `suspense` | Clearing | Money we received or sent but can't yet attribute | Either |
| `ops_adjustments` | Expense/Income | The other side of approved corrections (the bank absorbs or recovers) | Either |

All amounts are positive integer cents (`bigint`) with `currency = 'USD'`. Direction comes from `debit` or `credit` on each line. For a liability account, **balance = Σ credits − Σ debits**.

### 2.2 Journal entry kinds

| Kind | Lines | Trigger |
|---|---|---|
| `ach_credit_in` | Dr `ach_clearing` / Cr `customer_deposits` | Inbound ACH credit (push) settles |
| `ach_pull_settled` | Dr `ach_clearing` / Cr `customer_deposits` | Funding pull settles (available later, §3) |
| `ach_pull_returned` | Dr `customer_deposits` / Cr `ach_clearing` | Pull returned after settlement (links to `ach_pull_settled`) |
| `ach_out_submitted` | Dr `customer_deposits` / Cr `ach_clearing` | Outbound payment sent to the network |
| `ach_out_returned` | Dr `ach_clearing` / Cr `customer_deposits` | Outbound payment returned (links to `ach_out_submitted`) |
| `card_settlement` | Dr `customer_deposits` / Cr `card_settlement_clearing` | Card clearing event |
| `card_reversal` | Dr `card_settlement_clearing` / Cr `customer_deposits` | Settled charge reversed or refunded. Posted immediately; linked to its `card_settlement` through `entry_links` (§2.4) |
| `correction` | Dr/Cr `customer_deposits` ↔ `ops_adjustments` | Approved maker-checker correction (links to the entry it corrects) |

Each entry carries `source_event_id`, `effective_at` and `created_at`. Relationships between entries (reverses, returns, corrects) live in `entry_links` (§2.4), not in entry columns, because entries are immutable and a link may only be found later.

### 2.4 Entry links

`entry_links` (append-only): `from_entry_id`, `to_entry_id`, `kind` (`reverses` / `returns` / `corrects`), `amount`, `linked_by` (`auto` / ops user), `match_rule`, `created_at`.

- ACH returns and corrections are linked when they are created, because the provider or the correction names the original.
- **Card refunds are not linked by the network.** Lithic's refund is a separate transaction with no pointer to the purchase. The credit is posted immediately. The matcher then looks for the same card, the same merchant descriptor, and an amount ≤ the unrefunded part of the charge, oldest first. Exactly one candidate → `auto` link. Zero or several → an `unlinked_refund` break, and ops links it by hand (also an append-only row).

### 2.3 Reservations (outside the ledger)

`holds` (immutable: id, business, source, source_ref, amount, placed_at) plus `hold_events` (append-only: `captured(amount)`, `released(amount)`, `expired`), each with an `effective_at`. The `holds` row is the placement.

| Source | Placed when | Ends when |
|---|---|---|
| `card_auth` | We approve an authorisation (real-time decision) | Captured by settlement (remainder released), voided, or expired after 7 days |
| `ach_out` | Outbound payment created | Released at submission (the debit entry takes over) or on cancellation |

**Active hold amount** = placed − Σ captured − Σ released, or 0 if expired (`placed_at + 7 days ≤ account_now()`, or a provider expiry event).

---

## 3. Balance formulas

For business *b* as of time *t* (`t` defaults to `account_now(b)`):

```
recorded(b,t)    = Σ credits − Σ debits on customer_deposits:b, where effective_at ≤ t
card_holds(b,t)  = Σ active card_auth holds at t
outbound_res(b,t)= Σ active ach_out holds at t
not_yet_avail(b,t)= Σ settled funding pulls with available_at > t and not returned
available(b,t)   = recorded − card_holds − outbound_res − not_yet_avail
```

- `available_at` for a funding pull = `settled_at + 2 banking days` (weekdays; US holidays ignored, see assumptions).
- Inbound ACH credits (push) are available at settlement, so they never count in `not_yet_avail`.
- Reversal, refund and return credits are available immediately.
- **Incoming (information only):** funding pulls submitted but not settled appear as "Arriving" in the UI and are in **no** balance.

**Owner display:** a large **Available** figure, with **Recorded** below it, then each deduction as its own clickable line: "Held by card purchases", "Payments being sent", "Deposits not yet spendable (spendable Tue 10:00)". Each line opens the reservations or entries behind it.

**Negative available:** possible only from an over-settlement (B2) or a pull returned after it was spent. The UI shows "Overdrawn by $X" in red and blocks new card approvals and payments. Ops gets a `negative_balance` break.

---

## 4. The test scenario

Starting state: $500 funded by inbound ACH credit (push). "Two days later" = ops advances the test account's simulated clock 2 days.

| Step | Event | Journal entry added | Reservation change | Recorded | Card holds | Available |
|---|---|---|---|---|---|---|
| 0 | $500 inbound ACH credit settles | `ach_credit_in`: Dr ach_clearing 500 / Cr customer_deposits 500 | none | **$500** | $0 | **$500** |
| 1 | $80 authorisation (we approve in real time) | **none** (no money moved) | hold H1 `placed(80)` | **$500** | $80 | **$420** |
| — | Clock +2 days | none | none (H1 expires at day 7) | $500 | $80 | $420 |
| 2 | Clearing for $65 (event E2) | `card_settlement`: Dr customer_deposits 65 / Cr card_settlement_clearing 65 | H1 `captured(65)`, `released(15)` | **$435** | $0 | **$435** |
| 2b | **E2 delivered again** | **none**: UNIQUE(provider, event_id) conflict; delivery #2 logged as `duplicate` | none | **$435** | $0 | **$435** |
| 3 | Settled charge reversed (Lithic RETURN, a separate transaction) | `card_reversal`: Dr card_settlement_clearing 65 / Cr customer_deposits 65; `entry_links` row `reverses` → step 2 entry (auto-matched: same card, descriptor, amount ≤ unrefunded) | none | **$500** | $0 | **$500** |

After step 3: `card_settlement_clearing` nets to 0. Both the original $65 settlement and its reversal remain in history.

**"Show how you got $420":** Available $420 = Recorded $500 (entry #1 ← webhook X) − card hold H1 $80 (← authorisation request Y). No outbound reservations and no deposits waiting.

---

## 5. Tables

| Table | Purpose | Mutable? |
|---|---|---|
| `businesses` | The business account; `clock_offset` (test accounts only) | Config only |
| `users` | Owner and ops users, role | Yes (auth data) |
| `cards` | Provider card token, last4, status. **No full card numbers** | Status only |
| `external_accounts` | Linked funding account (for pulls) and payees (for outbound); `first_seen_at` drives payment defence | Status only |
| `ledger_accounts` | Chart of accounts (§2.1) | No |
| `journal_entries` / `journal_lines` | The ledger | **Append-only** |
| `holds` / `hold_events` | Reservations (§2.3) | **Append-only** |
| `card_authorizations` | One per provider authorisation: our decision, the reason, and its hold | Status cache, rebuildable from events |
| `ach_transfers` / `ach_transfer_events` | Outbound payments and funding pulls; state history (§6.3) | Events append-only |
| `provider_events` | One row per unique provider event: raw payload, payload hash, `occurred_at`, `received_at`, status (`applied` / `parked`) | Append-only, apart from `parked → applied` |
| `webhook_deliveries` | Every HTTP delivery, including duplicates and rejects | **Append-only** |
| `recon_runs` / `recon_breaks` | Reconciliation (§8) | Breaks have a state machine |
| `corrections` | Maker-checker proposals (§6.5) | State machine |
| `idempotency_keys` | Our API's Idempotency-Key plus stored response | Insert-only |
| `audit_log` | Every human action: login, approve, replay, fault switch, clock advance | **Append-only** |
| `fault_switches` | "Drop next webhook" and "skew next posting" per test account | Yes (audited) |

---

## 6. State machines

### 6.1 Card hold
`active → captured` (settlement; any remainder released) · `active → released` (void or authorisation reversal) · `active → expired` (7 days, calculated on read, or a provider expiry event). Final states are terminal; later clearings on the same authorisation post with no hold (B1).

### 6.2 Card authorisation
`requested → approved | declined` → (`approved`) `→ settled | voided | expired` → (`settled`) `→ reversed`.
- `settled → settled`: split shipments (a new event ID each time).
- `reversed` is not terminal: `reversed → reversed` (partial refunds) and `reversed → settled` (a later clearing).
- `voided | expired → settled`: a clearing can arrive after the hold is gone (B1). It posts with no hold to capture, and ops sees it as a `force_post` break (C10).
- Only `declined` is fully terminal. Over-settlement or a force post raises a break.
- Events may arrive in any order. A missing step is inferred to reach the new state, but only real provider events post money.
- `card_expiry` is a provider event that moves `approved → expired`. Without one, a hold expires on read after 7 days.

### 6.3 ACH transfer (outbound payment and funding pull)
```
created ──► held_for_review ──► submitted ──► settled ("Completed") ──► returned
   │               │                 │
   └──► failed     └──► cancelled    └──► returned (before settlement)
```
- A return before settlement posts no entry for a **funding pull** (nothing was credited yet). An **outbound payment** posts `ach_out_returned`, because its debit was posted at submission.
- Out-of-order delivery (DECISIONS, "Out-of-order events are normal"):
  - **Catch-up.** If the target state is reachable forward, we walk the shortest path and apply every step's effects. Steps we never saw an event for are marked `inferred` on the trail, e.g. `settled` arriving at `created` goes through an inferred `submitted`.
  - **Stale.** If the current state is reachable *from* the target (the event is for an earlier step, even after a terminal state), it is a no-op.
  - **Parked.** Anything else is parked for ops.
  - Whatever order a transfer's events arrive in, the final state and net balance change are the same (property-tested). For a funding pull whose `returned` arrives before `settled`, the entries differ from in-order delivery (no credit then reversal), but the net is identical.
- `held_for_review`: payment defence (§9). Outbound only.
- `settled` isn't final. "Returnable until" = `settled_at` + 2 banking days, calculated on read.
- Funding pull, once settled: recorded straight away, spendable at `available_at`.

### 6.4 Reconciliation break
`open → investigating → resolved(replayed | corrected | explained)`. "Corrected" requires an approved correction. "Explained" requires a note.

### 6.5 Correction
`proposed (maker) → approved (checker ≠ maker) → posted` · `proposed → rejected`. The server refuses approval by the maker. Approval posts the `correction` entry in the same transaction.

### 6.6 Webhook delivery
`accepted` · `duplicate` · `conflict` (same ID, different payload hash) · `rejected_signature` · `rejected_stale` · `parked` · `dropped_by_fault`.

---

## 7. Event flow

### 7.1 Webhook pipeline (synchronous, one database transaction)
1. Log the delivery in `webhook_deliveries` (always, even if it is later rejected).
2. Verify the signature and timestamp tolerance. On failure → `rejected_*`, 401.
3. Fault switch "drop next" on for this account → `dropped_by_fault`, 200, stop.
4. `INSERT provider_events … ON CONFLICT (provider, event_id) DO NOTHING`.
   - Conflict and the same payload hash → `duplicate`, 200, stop.
   - Conflict and a different hash → `conflict`, 200, raise a break, stop.
5. Parent missing (e.g. a reversal before its settlement) → `parked`, 200.
6. `SELECT … FOR UPDATE` on the business row; apply journal and hold effects; apply any parked children.
7. Commit → 200.

### 7.2 Real-time card authorisation
Provider → our decision endpoint → lock the business row → compute `available` → approve if amount ≤ available → insert the `holds` row → commit → respond within the provider's deadline (e.g. Lithic 6s). A later authorisation webhook is matched by the provider's authorisation ID and deduplicated.

### 7.3 Polling
On demand, and before each reconciliation run: pull provider event and transaction list APIs. Events we don't have yet go through the **same** pipeline from step 4. This catches missed webhooks, and is required for sandboxes that don't retry.

### 7.4 Scenario API (testing surface)
Ops-only, documented with curl examples. `POST /api/ops/sim/businesses` creates a fresh funded test business. Then card authorise, settle, reverse; ACH in, pull, outbound settle and return; move clock (forward, or back no earlier than real time); fault switches; `POST /api/ops/events/{id}/replay`. Each call triggers the provider's sandbox simulation (LIVE) or our simulator (SIMULATED). The effects always come back through §7.1. The UI scenario runner and the acceptance tests both use this API.

---

## 8. Reconciliation

- **External truth:** provider list APIs, paged, for the accounts and cards in our database only. Increase: `GET /transactions` per funding account, with `GET /ach_transfers` for each transfer's direction and settlement. Lithic: `GET /v1/transactions` per card, counting only approved `CLEARING` and `RETURN` events, never authorisations. The fake provider (scenario runner) keeps its own append-only `fake_provider_records`, written before a fault can drop the delivery.
- **Matching:** on a key both sides can compute: `<provider>:card:<authorisation token>:clearing|return`, `<provider>:ach:<transfer id>:intention|return`, `<provider>:credit:<record id>`. Webhook event IDs are not the key: list APIs don't return them. Each side folds its records per key into a signed net (in positive, out negative), so a direction difference is a break as well as an amount difference. A returned inbound credit is a negative Increase transaction under its own key, so it shows as `missing_internally`, outbound.
- **Raised by a recon run:** `missing_internally`, `missing_externally`, `amount_mismatch`. At most one open break per key and kind (a unique index), so a re-run doesn't add duplicates.
- **Break types:**
  - `missing_internally`: the provider has it, we don't
  - `missing_externally`: we have it, the provider doesn't
  - `amount_mismatch`
  - `status_mismatch`
  - `duplicate`
  - `over_settlement`
  - `force_post`
  - `negative_balance`
  - `payload_conflict`
  - `unlinked_refund`: a card refund that couldn't be matched to exactly one charge
- **Timing:** expected timing differences are not breaks. (1) A provider record slightly ahead of our `received_at`, within a tolerance. (2) Increase books pulls at submission (`ach_transfer_intention`), but we post at settlement. A provider transaction with no entry from us, on a funding pull Increase has not yet settled, is `timing`. It becomes `missing_internally` once the transfer settles.
- **Runs:** on demand from the ops console, and automatically after each poll. Each run is `complete`, `partial` or `failed`. A provider whose list call fails (Lithic 429s are retried first) is left out of matching on both sides, so it raises no false breaks; `/ops/breaks` says which provider failed and why.
- **Faults for the demo:** "drop next webhook" leads to `missing_internally` (fixed by replay). "Skew next posting by $X" leads to `amount_mismatch` (left open: maker-checker corrections were cut).

---

## 9. DEFAULT, strike if you disagree

**Security and integrity**
- **E4 webhook security:** Standard Webhooks HMAC-SHA256 verification. 5-minute timestamp tolerance. Two active secrets allowed during rotation. Unknown event types are stored and acknowledged, not applied.
- **E5 the debrief duplicate:** two ways to send it, both through §7.1. (1) The provider's own resend API, where one exists (Lithic documents one): a genuine provider duplicate. (2) Our ops replay button.
- **E6 idempotency of our own API:** `Idempotency-Key` is required on creating payments and pulls. The same key with the same body returns the stored response. The same key with a different body returns 422.
- **F2 immutability:** the app's database role has no UPDATE or DELETE on append-only tables, and triggers reject changes even from privileged roles. A hash-chained ledger is documented, not built.
- **F3 invariants:** enforced by tests, database constraints (a deferred trigger checks that entry lines balance) and an ops **integrity check** page that reruns §10 on demand.
- **D6 payment defence:** a new payee, or changed bank details (which count as a new payee), triggers `held_for_review` with a 24-hour cooling-off period (the simulated clock can advance it) plus step-up auth. Ops can release early, with a reason, from the review queue, which shows *why* it was flagged.
- **H3 step-up auth:** TOTP. The seeded demo secret is in the README as a QR code and as text.
- **H4 authorisation:** server-side role checks on every route. Every query is scoped by the session's `business_id`. IDOR tests on account, transfer and event IDs. No Postgres row-level security (left out).
- **H5 secrets and personal data:** provider keys live in the host's environment variables. Only card tokens and last4 are stored. Logs redact account numbers.

**Roles and UI**
- **H2 roles:** `owner` (one seeded business) and `ops` (`ops-alice` and `ops-bob`). Scenario-runner rights = ops.
- **J3:** a single app with two route groups, `/app` (owner) and `/ops`.
- **J1 owner home:** Available as the main figure, then the breakdown (§3), holds with expiry, payments with status chips and "returnable until", deposits with "spendable on…", and an explain drawer on every figure.
- **J2 ops console:** events inbox (including duplicates and rejects), account timeline (both balances after every event), reconciliation breaks queue, corrections queue, payment review queue, integrity check, scenario runner, fault switches.
- **J4:** a high UI bar. A component library is chosen in phase 3.

**Architecture plumbing**
- **I2 adapters:** one adapter interface per provider, with a sandbox implementation and an in-memory fake. Tests run offline against the fakes. The acceptance test also runs against the deployed sandbox.
- **G7 audit log:** a separate append-only table, not the event store, because human actions are not provider events.

**Scope (L)**

| Must | Should | Could | Won't (left out on purpose) |
|---|---|---|---|
| Push funding, card hold → settle → reverse, outbound ACH with return, real-time auth, deduplication + deliveries log, polling, reconciliation + both faults, explain-this-number, both roles, scenario API + runner, acceptance test | Funding pull with delayed availability, payment defence + TOTP, integrity page, simulated clock, maker-checker corrections (**cut 2026-12-05**), `SECURITY.md` | Incoming vendor debits (Shiba as RDFI), tiered availability, timeline export | Subscription collections, team cards, spending controls, scheduled payments, disputes/chargebacks, overdraft facility, multi-currency, KYC/KYB, statements, interest, notifications, hash-chained ledger, post-quantum signatures, account verification for pulls, daily network netting, Postgres RLS |

**Debrief "left out" answer: subscription collections.** It runs on the same ACH engine, but the business becomes the *originator*. That brings mandates, retries, many counterparties and the risk of unauthorized returns. It's a payments-acceptance product, not banking, and about a day of work.

**Tests (M)**
- Scenario acceptance test, checking recorded and available after every step.
- `duplicate_settlement_charges_once`: the same settlement event sent twice charges the business once.
- Same event ID with a different payload is flagged as a conflict and not applied.
- Concurrency: two $300 authorisations against $500 → exactly one approved.
- Out of order: a reversal before its settlement is parked, then applied.
- Over-settlement → break.
- Pull returned after being spent → negative balance and a break.
- Maker can't approve their own correction.
- IDOR.
- Property test: random event sequences preserve the §10 invariants.

---

## 10. Invariants

1. The lines of every journal entry sum to zero (Σ debits = Σ credits).
2. No journal line, hold event, provider event, delivery or audit row is ever updated or deleted.
3. `recorded` is always Σ lines. No stored balance exists.
4. Active hold amount ≥ 0. Captured + released ≤ placed.
5. At most one applied `provider_events` row per (provider, event_id).
6. Every journal entry has exactly one origin: `source_event_id`, an approved correction, or a scenario-API simulation that is labelled as such.
7. Every `entry_links` row points at existing entries. Σ linked refunds/returns against an entry never exceed that entry's amount. A refund with no link is always visible as an `unlinked_refund` break.
8. `available` decisions (approve, create payment) are made while holding the business row lock.
9. A correction's checker ≠ its maker.

---

## 11. Assumptions (brief is silent)

- One business, one card, one outbound method (ACH credit), and two funding methods (push, pull).
- Inbound ACH credits are available at settlement. Funding pulls are available 2 banking days after settlement. Reg CC wording to be confirmed before quoting it.
- Banking days = weekdays; US federal holidays ignored.
- Card holds expire after 7 days. Reversal, refund and return credits are available immediately.
- The first settlement captures the hold and releases the remainder. Later settlements with new event IDs are real split shipments.
- Return window of 2 banking days for the simulated codes (R01, R02, R03, R29). Pulls are corporate (CCD).
- The linked funding account counts as verified (no micro-deposit flow).
- "Two days later" uses a simulated clock on test accounts. Provider timestamps stay real and visible.
- Daily network netting of clearing accounts isn't modelled. Clearing balances represent amounts owed to or from the network.

## 12. Open questions for phase 2

1. Do Lithic (cards + real-time auth) and Increase (ACH push, pull, outbound, returns) both sign up self-serve from the UK? Fallbacks: Column for cards, Plaid Transfer for the pull.
2. Does Lithic's sandbox let the same authorisation settle more than once, and does its resend API redeliver the *same* event ID?
3. Increase's sandbox webhooks aren't retried, so how often do we poll, and do its list APIs expose everything reconciliation needs?
4. Does one provider covering both cards and ACH still count as two integrations? (Assume not: use two distinct providers.)
5. What can each provider's list API supply for reconciliation, and how does its return-reason enum map to NACHA codes?
