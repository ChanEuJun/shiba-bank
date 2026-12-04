# Review log

This log records mistakes found when reviewing agent (and human) output. A mistake that happens twice becomes a check in `pnpm lint` (`scripts/check-conventions.mts`) or a line in the brief template. Every swarm brief starts by pointing at this file.

## Patterns

| # | Pattern | Seen | Count | Action |
|---|---|---|---|---|
| P1 | Top-level `const f = () =>` instead of `function f()` | T2 `ach-transfer.ts`; M0 `providers/inbound.ts` | 2 | **Lint rule** (CONVENTIONS 7) |
| P2 | State machine assumes events arrive in order: a missed step leaves the object stuck | T2, which followed the brief exactly. The gap was in the brief. | 1 | Brief template: state the out-of-order rules (catch-up, stale, park) and require an any-order property test |
| P3 | Code disagrees with a recorded decision (terminal checked before stale, contradicting "Out-of-order events are normal") | T2 | 1 | Brief template: list the DECISIONS entries that apply. The verifier checks the code against them. |
| P4 | Architecture doc out of date with the correct behaviour (§6.3 return before settlement) | ARCHITECTURE, found by T2 | 1 | Agents report any doc conflict instead of choosing silently. T2 did this well. |
| P5 | Caller contract left implicit (hold events must be validated in `effectiveAt` order) | T3, which flagged it | 1 | Brief template: "list the contracts your caller must honour" in the hand-back |

## Rules added before they were needed (CLAUDE.md: rules over prose)

- A vocabulary check: banned synonyms fail lint in `src/core`, `src/db` and `src/app`. `src/providers` is exempt because it uses the providers' own words.
- Every `src/core` module must have its own `tests/unit/<name>.test.ts`.
- Root config files (`*.config.ts`) are checked for comments too. This closed a gap where `drizzle.config.ts` and `next.config.ts` had comments that were never caught.

## Done well, so keep asking for it

- Table-driven transitions (`EDGES`), exhaustive `never` checks, results returned as values.
- Property tests for real invariants (debit at most once, hold released at most once, captured + released ≤ placed).
- Hand-backs that list choices the brief didn't make, with the reasoning.
