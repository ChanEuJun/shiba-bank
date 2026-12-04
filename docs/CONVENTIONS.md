# Conventions

Rules every change follows, human or agent. `pnpm lint` and `pnpm check` enforce the mechanical ones; review enforces the rest.

## Code
1. **No comments** in `.ts`/`.tsx` files (`scripts/check-conventions.mts` fails the build). Names, types and tests carry the meaning. Rationale goes in `docs/DECISIONS.md`.
2. `src/core` is pure: no imports from `next`, `pg`, `drizzle-orm`, `@/db`, `@/providers`, no `Date.now()`, `new Date()` without arguments, `Math.random()` or `process`. Time arrives as a parameter named `now`.
3. Money is `Cents` (`bigint`) from `@/core/money`. Never `number` for money, never floats, never strings except at the display/parse boundary. Amounts are positive; direction is carried separately (`debit`/`credit`, `in`/`out`).
4. No `any`, no non-null `!`, no `as` casts on money or provider data (parse with Zod at the boundary instead). Exhaustive `switch` on unions, ending in a `never` check.
5. Named exports only. Files are `kebab-case.ts`. One module, one test file: `src/core/x.ts` → `tests/unit/x.test.ts`.
6. Errors that callers handle are returned as values (`{ ok: false, reason }`) with a string-literal union of reasons. Throw only for programmer errors.
7. Top-level functions are `function` declarations, never `const f = () =>` (enforced). Arrow functions are fine inline (callbacks, small local helpers).
8. Tests describe behaviour in plain sentences (`it("releases the remainder when the clearing is smaller than the hold")`). Invariants from ARCHITECTURE §10 get a `fast-check` property test.

## Vocabulary

Use these words, in code and UI, and no synonyms.

| Term | Meaning | Not |
|---|---|---|
| business | Our customer (the account holder) | customer, client, merchant, user |
| owner / ops | The two human roles | admin, staff |
| merchant | The other side of a card purchase | vendor, shop |
| payee | The recipient of an outbound payment | beneficiary, vendor |
| funding account | The business's external account we pull from | source, linked bank |
| entry / line | A journal entry and its debit or credit lines | transaction, posting, record |
| account | A ledger account (`customer_deposits:<business>` …) | wallet, bucket |
| hold | A reservation row (`card_auth` or `ach_out`) | reservation (in code), block, pending |
| recorded balance / available balance | ARCHITECTURE §3 | ledger balance, current balance, spendable |
| authorisation, clearing, reversal, refund, void | Card events, provider-neutral | auth, capture (except `captured` hold event), settle (cards) |
| transfer | An ACH transfer (outbound payment or funding pull) | payment object, ach |
| submitted, settled, returned | ACH states (§6.3) | sent, completed (UI label only), bounced |
| event / delivery | One provider fact / one HTTP arrival of it | webhook (for the fact), message |
| break | A reconciliation mismatch | discrepancy (in code), issue |
| `effectiveAt`, `occurredAt`, `receivedAt`, `createdAt`, `now` | Timestamps (DECISIONS "Event timestamps") | ts, date, time |

Spelling: British in prose and UI copy (authorisation), but identifiers follow the provider/API word when one exists (`authorization` in Lithic payloads stays as received).
