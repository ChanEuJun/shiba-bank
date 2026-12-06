#!/usr/bin/env bash
set -euo pipefail
pattern='npg_[A-Za-z0-9]|sk_(live|test)_|whsec_[A-Za-z0-9]|neon\.tech|postgres(ql)?://[^ "]*@'
allowed='postgres://postgres:postgres@localhost|postgres://u:p@localhost|postgres://x:y@h|postgres://user:hunter2secret@127\.0\.0\.1'
hits=$(git diff --cached -U0 | grep -E '^\+' | grep -E "$pattern" | grep -vE "$allowed" || true)
if [ -n "$hits" ]; then
  echo "staged changes look like they contain a secret; nothing printed. Inspect with: git diff --cached | grep -nE '$pattern'"
  exit 1
fi
if git diff --cached --name-only | grep -E '(^|/)(\.env[^/]*|SPEC\.md|prod\.env|demo-credentials\.env)$' | grep -qvE '(^|/)\.env\.example$'; then
  echo "a secrets or private file is staged"
  exit 1
fi
echo "secret scan ok"
