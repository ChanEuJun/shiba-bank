# Shiba Bank

## Guiding principle: rules and patterns over prose

When something must be true of the code, enforce it before you write it down. In order of preference:

1. A type that makes the wrong thing impossible to write.
2. A database constraint or trigger.
3. A lint rule in `scripts/check-conventions.mts` or `biome.json`.
4. A test, preferably a property test.
5. A shared helper that makes the right pattern the easy one.
6. Only then, a sentence in `docs/`. Docs record *why*, never what the code already says.

## Working rules

- `pnpm check` (typecheck, lint, tests) must pass before any commit.
- No comments in code. Names, types and tests carry the meaning.
- `docs/CONVENTIONS.md` lists the rules and vocabulary. `docs/REVIEW_LOG.md` tracks review mistakes: the second time a mistake appears, it becomes a rule.
- Work written by agents is verified (lint, conventions, invariants, full suite) before it is committed.
- Never `source .env` in a shell: a parse error echoes the values. Load it with `node --env-file=.env` or the project scripts.
- Integration tests run on a local Postgres in Docker, never on Neon: `pnpm test:db` creates it fresh, `pnpm test:db:migrate` applies a new migration to it, `pnpm test:integration:fresh` checks a commit on a separate fresh database.
- Every commit runs `scripts/scan-staged.sh` (installed as the git pre-commit hook: `ln -s ../../scripts/scan-staged.sh .git/hooks/pre-commit` on a fresh clone). It prints no matches, only that one was found.
- Next.js specifics: see `AGENTS.md`.
