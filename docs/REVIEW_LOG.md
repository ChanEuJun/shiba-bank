# Review log

This log records mistakes found when reviewing agent (and human) output. A mistake that happens twice becomes a check in `pnpm lint` (`scripts/check-conventions.mts`) or a line in the brief template. Every swarm brief starts by pointing at this file.

## Patterns

| # | Pattern | Seen | Count | Action |
|---|---|---|---|---|
| P1 | Top-level `const f = () =>` instead of `function f()` | T2 `ach-transfer.ts`; M0 `providers/inbound.ts` | 2 | **Lint rule** (CONVENTIONS 7) |
| P2 | State machine assumes events arrive in order: a missed step leaves the object stuck; an inferred catch-up step posts an amount it cannot know | T2 (brief gap); M1-C card `reversed` before `settled` would post two settlements | 2 | Every state machine has an any-order property over state **and** money net (required in briefs). Batch 2: inferred steps never post entries; amounts come only from real events, keyed by event id |
| P3 | Code disagrees with a recorded decision (terminal checked before stale, contradicting "Out-of-order events are normal") | T2 | 1 | Brief template: list the DECISIONS entries that apply. The verifier checks the code against them. |
| P4 | Architecture doc out of date with the correct behaviour (§6.3 return before settlement) | ARCHITECTURE, found by T2 | 1 | Agents report any doc conflict instead of choosing silently. T2 did this well. |
| P5 | Caller contract left implicit (hold events must be validated in `effectiveAt` order) | T3, which flagged it | 1 | Brief template: "list the contracts your caller must honour" in the hand-back |
| P6 | Tests that a wrong implementation still passes: an untested boundary (`<=` → `<`), a tautological property (`available + deductions = recorded`), half a posting table pinned, shortest path never checked | M1-D, M1-B, M1-C, M1-A (every verifier so far; in M1-A, SQL triggers could be dropped with no test failing); C3 (`src/auth/password.ts` had no direct test, outside the mutation scope); C4 (the §4 HTTP test passed with the wall clock in place of the simulated now: mutation testing does not reach `src/db`) | 6 | **Rule:** mutation testing on `src/core` and on pure modules elsewhere (`src/auth/password.ts`), minimum score 98. Verifier checklist: every property's oracle is computed independently of the function under test. **Brief template, for code outside the mutation scope:** name the likeliest wrong implementation, break the code that way by hand, show the test fails, restore |
| P7 | The same small computation written in several places (credits − debits five times) | M1-B | 1 | **Lint rule** already: the signed fold may appear once in `src/core` (`signedSum`) |
| P8 | Banned synonym in a local name (`pending` for hold) | M1-B | 1 | **Lint rule** already: `pending` is banned in `src/core` and `src/db` (the owner UI may still say "Pending") |
| P9 | `FOR UPDATE` on a row that foreign keys reference: deadlocks against the key-share lock | M1-A | 1 | **Lint rule:** `FOR UPDATE` in a migration fails; use `FOR NO KEY UPDATE` |
| P10 | A secret printed by tooling: `source .env` echoed values on a parse error; a vitest failure dump printed the dev database URL | coordinator (me); M1-A verifier run; C1 verifier (`expect(dump).not.toContain(url.password)` prints the dump on failure) | 3 | **Lint rule:** a negative assertion on a secret-like value fails lint in `tests/`. **Rule:** CLAUDE.md bans `source .env`; an integration test asserts connection errors never contain the password. Preferred: integration tests on a local Postgres, as CI already does |
| P11 | An invariant checked in application code when the database could enforce it (idempotency by `WHERE NOT EXISTS` under a lock; balance pull return time taken from a row's insert time) | B2-W, B2-B | 2 | **Brief template:** "if the database can enforce it, add the constraint; the agent is authorised for one migration". Unique indexes and the `returned_at` column were added |
| P12 | Integration tests use fixed ids on append-only tables, so rows from earlier runs collide (a unique index could not be built on dev) | B2-W | 1 | **Rule:** integration tests run on a local Docker Postgres (`pnpm test:db`); each commit is checked on a fresh one (`pnpm test:integration:fresh`). Random ids still required, because agents share the local database |
| P13 | An auth check that runs after the response has started: `requireRole` inside a streamed Suspense block, so a protected page answers 200 with its shell and redirects in the browser | C3 (found by curl against production) | 1 | **Rule:** `src/proxy.ts` gates `/app` and `/ops` before rendering; a smoke script curls the deployed URL and expects 307, not 200 |
| P14 | An agent reformatted the whole tree (`biome check --write` on `src` and `tests`) while another agent was editing files in it | C5 | 1 | **Brief template:** format only your own files (`biome check --write <files>`) |

## Rules added before they were needed (CLAUDE.md: rules over prose)

- A vocabulary check: banned synonyms fail lint in `src/core`, `src/db` and `src/app`. `src/providers` is exempt because it uses the providers' own words.
- Every `src/core` module must have its own `tests/unit/<name>.test.ts`.
- Root config files (`*.config.ts`) are checked for comments too. This closed a gap where `drizzle.config.ts` and `next.config.ts` had comments that were never caught.

## Done well, so keep asking for it

- Table-driven transitions (`EDGES`), exhaustive `never` checks, results returned as values.
- Property tests for real invariants (debit at most once, hold released at most once, captured + released ≤ placed).
- Hand-backs that list choices the brief didn't make, with the reasoning.
