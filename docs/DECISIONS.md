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
Assumption(s) recorded: USD only, per the brief. "Positive amounts with direction from the entry" assumes a double-entry ledger (to be confirmed in A1).
