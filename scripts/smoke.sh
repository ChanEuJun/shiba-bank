#!/usr/bin/env bash
# Sandbox smoke test for Lithic (cards) and Increase (ACH).
# Uses fictional data and sandbox keys from .env. Prints summaries only:
# card numbers, CVVs and account numbers are never printed.
# Output is also saved to evidence/smoke-<timestamp>.log (submission item 5).
#
#   ./scripts/smoke.sh            # both providers
#   ./scripts/smoke.sh increase   # one provider
#   ./scripts/smoke.sh lithic
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] || { echo "No .env found. Copy .env.example to .env and add your sandbox keys."; exit 1; }
# Parse KEY=VALUE lines without executing the file; tolerate spaces and quotes.
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in ''|\#*) continue ;; esac
  key=$(printf '%s' "${line%%=*}" | tr -d '[:space:]')
  val=$(printf '%s' "${line#*=}" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//; s/^"(.*)"$/\1/; s/^'"'"'(.*)'"'"'$/\1/')
  case "$key" in LITHIC_API_KEY|LITHIC_ENV|INCREASE_API_KEY|INCREASE_ENV) export "$key=$val" ;; esac
done < .env

ONLY=${1:-all}
mkdir -p evidence
OUT="evidence/smoke-$(date -u +%Y%m%dT%H%M%SZ).log"
exec > >(tee "$OUT") 2>&1

LITHIC=https://sandbox.lithic.com
INCREASE=https://sandbox.increase.com

redact() {
  jq 'walk(if type=="object" then with_entries(if (.key|test("^(pan|cvv|account_number|exp_month|exp_year)$")) then .value="[redacted]" else . end) else . end)' 2>/dev/null || cat
}

# call <lithic|increase> <METHOD> <path> [json-body]  -> prints response body; non-zero on HTTP >= 400
call() {
  local p=$1 m=$2 path=$3 body=${4:-} url auth resp code
  if [ "$p" = lithic ]; then url=$LITHIC$path; auth="Authorization: $LITHIC_API_KEY"
  else url=$INCREASE$path; auth="Authorization: Bearer $INCREASE_API_KEY"; fi
  if [ -n "$body" ]; then
    resp=$(curl -sS -X "$m" "$url" -H "$auth" -H 'Content-Type: application/json' --data "$body" -w $'\n%{http_code}')
  else
    resp=$(curl -sS -X "$m" "$url" -H "$auth" -w $'\n%{http_code}')
  fi
  code=${resp##*$'\n'}; resp=${resp%$'\n'*}
  if [ "$code" -ge 400 ]; then
    echo "  ✗ $m $path -> HTTP $code" >&2
    echo "$resp" | redact >&2
    return 1
  fi
  printf '%s' "$resp"
}

step()  { echo; echo "── $*"; }
ok()    { echo "  ✓ $*"; }
probe_fail() { echo "  ⚠ PROBE: $* (recorded as a finding, continuing)"; }

echo "Shiba Bank sandbox smoke test — $(date -u +%Y-%m-%dT%H:%M:%SZ)"

# ───────────────────────────── Increase ─────────────────────────────
if [ "$ONLY" = all ] || [ "$ONLY" = increase ]; then
  : "${INCREASE_API_KEY:?INCREASE_API_KEY missing in .env}"
  echo; echo "════ INCREASE (ACH) ════"
  EXT_ROUTING=101050001   # fictional counterparty (Increase sandbox example values)
  EXT_ACCOUNT=987654321

  step "I1 Create business account"
  r=$(call increase POST /accounts '{"name":"Shiba smoke test (fictional business)"}')
  ACCOUNT_ID=$(jq -r .id <<<"$r"); ok "account $ACCOUNT_ID status=$(jq -r .status <<<"$r")"

  step "I2 Create account number (for inbound ACH)"
  r=$(call increase POST /account_numbers "{\"account_id\":\"$ACCOUNT_ID\",\"name\":\"smoke inbound\"}")
  ACCOUNT_NUMBER_ID=$(jq -r .id <<<"$r"); ok "account_number $ACCOUNT_NUMBER_ID"

  step "I3 Simulate inbound ACH credit \$500 (push funding)"
  r=$(call increase POST /simulations/inbound_ach_transfers "{\"account_number_id\":\"$ACCOUNT_NUMBER_ID\",\"amount\":50000}")
  ok "inbound $(jq -r .id <<<"$r") status=$(jq -r .status <<<"$r") amount=$(jq -r .amount <<<"$r")"

  new_ach() { # amount(cents, negative = debit) descriptor
    call increase POST /ach_transfers "{\"account_id\":\"$ACCOUNT_ID\",\"amount\":$1,\"routing_number\":\"$EXT_ROUTING\",\"account_number\":\"$EXT_ACCOUNT\",\"company_name\":\"Shiba Smoke Co\",\"individual_name\":\"Fictional Counterparty LLC\",\"company_entry_description\":\"$2\",\"standard_entry_class_code\":\"corporate_credit_or_debit\"}"
  }
  sim() { call increase POST "/simulations/ach_transfers/$1/$2" "${3:-}"; }
  status() { jq -r .status <<<"$(call increase GET "/ach_transfers/$1")"; }

  step "I4 Funding pull: ACH debit \$100 → submit → settle"
  r=$(new_ach -10000 "FUNDING"); PULL_A=$(jq -r .id <<<"$r"); ok "created $PULL_A status=$(jq -r .status <<<"$r")"
  sim "$PULL_A" submit >/dev/null; ok "submitted → $(status "$PULL_A")"
  sim "$PULL_A" settle >/dev/null && ok "settled → $(status "$PULL_A")" || probe_fail "settle not available for debits"
  step "I4b PROBE: return the pull AFTER settlement with R01 (our design's 'spent, then bounced')"
  sim "$PULL_A" return '{"reason":"insufficient_fund"}' >/dev/null && ok "returned after settle → $(status "$PULL_A")" \
    || probe_fail "return after settlement rejected"

  step "I5 Funding pull B: ACH debit \$40 → submit → return R01 (before settlement)"
  r=$(new_ach -4000 "FUNDING"); PULL_B=$(jq -r .id <<<"$r"); ok "created $PULL_B"
  sim "$PULL_B" submit >/dev/null; ok "submitted"
  sim "$PULL_B" return '{"reason":"insufficient_fund"}' >/dev/null && ok "returned → $(status "$PULL_B")" \
    || probe_fail "return before settlement rejected"

  step "I6 Outbound payment: ACH credit \$50 → submit → settle"
  r=$(new_ach 5000 "PAYMENT"); OUT_A=$(jq -r .id <<<"$r"); ok "created $OUT_A status=$(jq -r .status <<<"$r")"
  sim "$OUT_A" submit >/dev/null; ok "submitted → $(status "$OUT_A")"
  sim "$OUT_A" settle >/dev/null && ok "settled → $(status "$OUT_A")" || probe_fail "settle not available for credits"
  step "I6b PROBE: return the outbound payment AFTER settlement with R03 (no account)"
  sim "$OUT_A" return '{"reason":"no_account"}' >/dev/null && ok "returned after settle → $(status "$OUT_A")" \
    || probe_fail "return after settlement rejected"

  step "I7 Reconciliation sources: transactions, pending transactions, events, balance"
  r=$(call increase GET "/transactions?account_id=$ACCOUNT_ID&limit=50")
  jq -r '.data[] | "  · txn \(.id) \(.amount) \(.source.category // "?") — \(.description // "")"' <<<"$r"
  r=$(call increase GET "/pending_transactions?account_id=$ACCOUNT_ID&limit=50") \
    && jq -r '.data[] | "  · pending \(.id) \(.amount) \(.status) \(.source.category // "?")"' <<<"$r" || probe_fail "pending_transactions list"
  r=$(call increase GET "/events?limit=30")
  jq -r '.data[] | "  · event \(.id) \(.category) → \(.associated_object_id)"' <<<"$r"
  r=$(call increase GET "/accounts/$ACCOUNT_ID/balance")
  ok "provider balance: current=$(jq -r .current_balance <<<"$r") available=$(jq -r .available_balance <<<"$r")"
fi

# ───────────────────────────── Lithic ─────────────────────────────
if [ "$ONLY" = all ] || [ "$ONLY" = lithic ]; then
  : "${LITHIC_API_KEY:?LITHIC_API_KEY missing in .env}"
  echo; echo "════ LITHIC (cards) ════"
  pause() { sleep 1.2; }   # sandbox allows ~1 write per second
  txn() {
    call lithic GET "/v1/transactions/$1" | jq -r '"  · txn \(.token) status=\(.status) result=\(.result) amount=\(.amount // .amounts.cardholder.amount // "?") settled=\(.settled_amount // "?")\n" + ([.events[]? | "      event \(.type) amount=\(.amount // .amounts.cardholder.amount // "?") result=\(.result)"] | join("\n"))'
  }

  step "L1 Create virtual card"
  r=$(call lithic POST /v1/cards '{"type":"VIRTUAL","memo":"Shiba smoke test (fictional)"}')
  CARD=$(jq -r .token <<<"$r"); PAN=$(jq -r .pan <<<"$r")
  ok "card $CARD last_four=$(jq -r .last_four <<<"$r") state=$(jq -r .state <<<"$r")"
  [ "$PAN" != null ] || { echo "  ✗ sandbox did not return a PAN; cannot simulate"; exit 1; }
  pause

  step "L2 Scenario: authorise \$80"
  r=$(call lithic POST /v1/simulate/authorize "{\"amount\":8000,\"descriptor\":\"SMOKE TEST MERCHANT\",\"pan\":\"$PAN\"}")
  T1=$(jq -r .token <<<"$r"); ok "authorisation $T1"; pause; txn "$T1"

  step "L3 Scenario: clear for \$65 (less than the hold)"
  call lithic POST /v1/simulate/clearing "{\"token\":\"$T1\",\"amount\":6500}" >/dev/null; ok "cleared"; pause; txn "$T1"

  step "L4 Scenario: reverse the settled charge (simulate return \$65)"
  r=$(call lithic POST /v1/simulate/return "{\"amount\":6500,\"descriptor\":\"SMOKE TEST MERCHANT\",\"pan\":\"$PAN\"}")
  T_RET=$(jq -r .token <<<"$r"); ok "return transaction $T_RET (check: is it linked to $T1, or standalone?)"; pause; txn "$T_RET"

  step "L5 PROBE: two clearings on one authorisation (split shipment, B1)"
  r=$(call lithic POST /v1/simulate/authorize "{\"amount\":3000,\"descriptor\":\"SMOKE SPLIT SHIP\",\"pan\":\"$PAN\"}")
  T2=$(jq -r .token <<<"$r"); pause
  call lithic POST /v1/simulate/clearing "{\"token\":\"$T2\",\"amount\":1000}" >/dev/null; ok "first clearing \$10"; pause
  call lithic POST /v1/simulate/clearing "{\"token\":\"$T2\",\"amount\":1000}" >/dev/null && ok "second clearing \$10" \
    || probe_fail "second clearing on the same authorisation rejected"
  pause; txn "$T2"

  step "L6 Authorisation void before settlement (B4)"
  r=$(call lithic POST /v1/simulate/authorize "{\"amount\":2000,\"descriptor\":\"SMOKE VOID\",\"pan\":\"$PAN\"}")
  T3=$(jq -r .token <<<"$r"); pause
  call lithic POST /v1/simulate/void "{\"token\":\"$T3\",\"amount\":2000}" >/dev/null && ok "voided" || probe_fail "void rejected"
  pause; txn "$T3"

  step "L7 Reconciliation source: events list"
  r=$(call lithic GET "/v1/events?page_size=20") \
    && jq -r '.data[] | "  · event \(.token) \(.event_type) \(.created)"' <<<"$r" \
    || probe_fail "events list (may need an event subscription first)"
  unset PAN
fi

echo; echo "Done. Log saved to $OUT"
