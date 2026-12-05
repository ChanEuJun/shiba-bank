# Increase walkthrough (workflow 1)

How-to for demoing public sign-up and inbound funds on https://shiba-bank.vercel.app.

## Open a business

1. Open `/sign-up`.
2. Enter a business name, unique handle, and password.
3. Read the callout: identity verification is skipped and labelled SIMULATED.
4. Submit. You land on `/app` signed in as owner.
5. Confirm Deposit account shows routing (and account number when the Increase key can fetch it) with a LIVE label.
6. Confirm Available is $0.00.

Self-serve businesses are `is_test=false`. Clock demos stay on ops scenario businesses.

## Push inbound credit ($500)

1. From the Increase sandbox, simulate an inbound ACH credit against the account number created at sign-up (`POST /simulations/inbound_ach_transfers`).
2. Wait for the webhook to https://shiba-bank.vercel.app/api/webhooks/increase (or poll if delivery lags).
3. Refresh owner home. Recorded and Available should both show $500.00. Push funds are spendable at settlement.

## Funding pull availability

1. Originate a funding pull (ACH debit) against the linked external account, then submit and settle in the sandbox.
2. Our ledger posts at settle. Recorded rises immediately. Available stays lower until settlement plus two banking days.
3. On owner home, open "Which deposits are not yet spendable?" The pull line shows Spendable with the release instant.
4. Do not advance the clock on a self-serve business. Use an ops scenario (`is_test=true`) business if you need "two days later" on camera.

## Outbound payment (workflow 3)

1. On a funded owner session, open `/app/payments`.
2. Submit an ACH credit (amount in cents, payee, routing `110000000`, account number).
3. Settle then return the transfer in the Increase sandbox (`/simulations/ach_transfers/.../settle` and `.../return`).
4. Owner activity shows Returned; original debit remains with a linked credit.

## Optional return after spend

If time allows, spend from pull funds then simulate return R01. Available can go negative and ops can inspect the trail. Prefer a test business for that path.

## Screens to read aloud

- `/sign-up` SIMULATED KYB callout
- `/app` LIVE deposit routing and balances
- Ops deliveries for the Increase event id after the push
- Owner explain drawer for "spendable on" after a pull
