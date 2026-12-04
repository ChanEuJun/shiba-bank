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
| P6 | Tests that a wrong implementation still passes: an untested boundary (`<=` → `<`), a tautological property (`available + deductions = recorded`), half a posting table pinned, shortest path never checked | M1-D, M1-B, M1-C (all three verifiers) | 3 | **Rule:** mutation testing on `src/core` with a minimum score (batch 2). Verifier checklist: every property's oracle is computed independently of the function under test |
| P7 | The same small computation written in several places (credits − debits five times) | M1-B | 1 | **Lint rule** already: the signed fold may appear once in `src/core` (`signedSum`) |
| P8 | Banned synonym in a local name (`pending` for hold) | M1-B | 1 | **Lint rule** already: `pending` is banned in `src/core` and `src/db` (the owner UI may still say "Pending") |

## Rules added before they were needed (CLAUDE.md: rules over prose)

- A vocabulary check: banned synonyms fail lint in `src/core`, `src/db` and `src/app`. `src/providers` is exempt because it uses the providers' own words.
- Every `src/core` module must have its own `tests/unit/<name>.test.ts`.
- Root config files (`*.config.ts`) are checked for comments too. This closed a gap where `drizzle.config.ts` and `next.config.ts` had comments that were never caught.

## Done well, so keep asking for it

- Table-driven transitions (`EDGES`), exhaustive `never` checks, results returned as values.
- Property tests for real invariants (debit at most once, hold released at most once, captured + released ≤ placed).
- Hand-backs that list choices the brief didn't make, with the reasoning.
