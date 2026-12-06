# Shiba

https://shiba-bank.vercel.app

A sandbox business bank where an owner funds an account, spends by card, and sends ACH, and ops can explain every number and surface differences against Lithic and Increase sandbox records.

All money is fictional. Sandbox API keys only. USD only.

## Live vs simulated

| Piece | Status |
| --- | --- |
| Identity / KYB at sign-up | SIMULATED (skipped, labelled on `/sign-up`) |
| Increase deposit account + inbound / outbound ACH | LIVE (Increase sandbox) |
| Lithic virtual card + ASA + clearing / return | LIVE (Lithic sandbox) |
| Owner Cards page (`/app/cards`): debit card named after the business, reveal details, purchase / clear / refund | Card activity triggered with Lithic sandbox simulate endpoints; decisions by our live ASA; results through the real webhook pipeline (a refund is parked: Lithic does not link it to the purchase). Details shown in sandbox only |
| Recorded vs available, holds, entry links | Our ledger |
| Ops scenario runner (create business, auth, clear, reverse, resend) | Effects through the real pipeline; fakes when the scenario API synthesises events |
| Drop next webhook / skew next amount | SIMULATED FAULT (test businesses only) |
| Test-account clock (forward and back) | SIMULATED |
| Maker-checker corrections queue | **Cut** — see [docs/DECISIONS.md](docs/DECISIONS.md) |
| Payment defence + TOTP | **Cut** — see [docs/SECURITY.md](docs/SECURITY.md) |

Full matrix: [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md).

## Demo credentials

Passwords equal handles on purpose.

| Role | Handle | Password | Entry |
| --- | --- | --- | --- |
| Owner | `owner@shiba.test` | `owner@shiba.test` | https://shiba-bank.vercel.app/sign-in → `/app` |
| Ops | `ops-alice` | `ops-alice` | `/ops` |
| Ops | `ops-bob` | `ops-bob` | `/ops` |

Prefer **public sign-up** for workflow 1 (open a business). Seeded `owner@shiba.test` is a backup login for Mochi Bakery.

## Five workflows (cold path)

Do these on production. Owner and ops use different sessions (two browsers or sign-out between roles).

### 1. Open account and incoming funds

1. Open https://shiba-bank.vercel.app/sign-up.
2. Create a business (unique handle). Note the SIMULATED KYB callout.
3. Land on `/app`: LIVE deposit routing, Available `$0.00`.
4. Push `$500` inbound ACH in the Increase sandbox against that account (steps in [docs/INCREASE-WALKTHROUGH.md](docs/INCREASE-WALKTHROUGH.md)).
5. Refresh `/app`: Recorded and Available `$500.00`. Open any figure's explain drawer if asked "how did you get this number?".

Funding-pull "spendable on…" demos use an ops **test** business and the scenario clock — not a self-serve signup (`is_test=false`).

### 2. Card hold through settlement

**Fast path (ops UI, no Lithic dashboard):**

1. Sign in as `ops-alice` → Scenario runner → open **Mochi Bakery** (or Create and fund a test business with `$500`).
2. Authorise `$80.00` → Available `$420`, hold visible on the scenario page and on the owner home for that business.
3. Clear `$65.00` → Recorded and Available `$435`; hold gone.
4. Optional LIVE Lithic ASA path: [docs/LITHIC-WALKTHROUGH.md](docs/LITHIC-WALKTHROUGH.md).

**Owner path (Cards page):** as the owner, open **Cards** → purchase → **Clear** → **Refund**. Steps in [docs/LITHIC-WALKTHROUGH.md](docs/LITHIC-WALKTHROUGH.md#owner-cards-page).

### 3. Outbound payment (pending → completed → returned)

1. As owner of a funded business (signup from workflow 1, or seed owner after funding), open **Send** (`/app/payments`).
2. Amount in cents (e.g. `2500`), payee name, routing `110000000`, any account number.
3. Submit. Activity shows the outbound item; Available drops while reserved, then Recorded drops on submit.
4. In Increase sandbox, settle then return the transfer ([docs/INCREASE-WALKTHROUGH.md](docs/INCREASE-WALKTHROUGH.md) outbound notes / ops trail). Activity moves toward Completed, then Returned with the original debit kept and a linked credit.

Idempotency (curl, after signing in and copying the session cookie):

```bash
BASE=https://shiba-bank.vercel.app
KEY=$(uuidgen)
# same key + body → stored 201; change amount → 422 key_conflict
curl -sS -X POST "$BASE/api/app/payments" \
  -H "Cookie: $COOKIE" \
  -H "Idempotency-Key: $KEY" \
  -F amount_cents=2500 -F payee_name='Demo Payee' \
  -F routing_number=110000000 -F account_number=123456789 \
  -F idempotency_key="$KEY"
```

### 4. Reversed card charge

1. On the same scenario business after workflow 2, **Reverse** `$65.00`.
2. Recorded and Available return to `$500`.
3. Owner activity keeps the `$65` debit and shows the linked credit (`entry_links`). Ops trail shows both entries.

### 5. Ops reconciliation break

1. As `ops-alice`, open the test business in Scenario runner.
2. **Drop next webhook** → Clear a new authorisation (or clear under drop).
3. **Breaks** → **Run recon now** → open break `missing internally` (recon compares our ledger with the provider's own records: Increase and Lithic list APIs, or the scenario's fake provider).
4. **Replay** → break clears; balances catch up.
5. Optional: **Skew next amount** `$1.00` → clear → recon → `amount mismatch` (left open; maker-checker cut).

## Curl smoke (roles)

```bash
./scripts/smoke-auth.sh https://shiba-bank.vercel.app
curl -sS https://shiba-bank.vercel.app/api/health
```

## Docs

| Doc | What it is |
| --- | --- |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Dated decision log |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Ledger, pipeline, invariants |
| [docs/VERIFICATION.md](docs/VERIFICATION.md) | Risks → checks → evidence |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model and cuts |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | LIVE vs SIMULATED matrix + sandbox findings |
| [docs/LITHIC-WALKTHROUGH.md](docs/LITHIC-WALKTHROUGH.md) | Card workflows on Lithic |
| [docs/INCREASE-WALKTHROUGH.md](docs/INCREASE-WALKTHROUGH.md) | Sign-up + ACH |
| [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md) | Commit stack C1–C12 |

## Evidence pointers

| Proof | Where |
| --- | --- |
| Auth / role gate on prod | [`evidence/P0-smoke-prod.txt`](evidence/P0-smoke-prod.txt) |
| Webhook apply + duplicate | [`evidence/P1-webhook-bridge.log`](evidence/P1-webhook-bridge.log) |
| ASA decide (~120ms), decline, funded clear | [`evidence/P2-lithic.log`](evidence/P2-lithic.log) |
| Cold sign-up + inbound `$500` | [`evidence/P3-signup-increase.log`](evidence/P3-signup-increase.log) |
| Outbound ACH + idempotent replay / 422 | [`evidence/P4-outbound.log`](evidence/P4-outbound.log), [`evidence/P4-P5-live-proof.log`](evidence/P4-P5-live-proof.log) |
| Drop → `missing_internally` on prod | [`evidence/P5-recon.log`](evidence/P5-recon.log), [`evidence/P4-P5-live-proof.log`](evidence/P4-P5-live-proof.log) |
| Recon on live provider lists: returned `$500` inbound credit → `missing_internally`, Lithic clearings / returns | [`evidence/P7-live-recon.log`](evidence/P7-live-recon.log) |
| New frontend on prod: sign-up, ACH in/out, real card ASA, recon replay | [`evidence/P6-live-frontend.log`](evidence/P6-live-frontend.log) |
| Early sandbox smoke | [`evidence/smoke-*.log`](evidence/) |

## Develop locally

```bash
pnpm install
pnpm test:db          # local Docker Postgres
pnpm test:db:migrate
pnpm check            # typecheck, lint, tests
```

Never `source .env`. Use `node --env-file=.env` or project scripts. Production deploys are manual: `pnpm dlx vercel --prod --yes` from a clean tree.
