# Shiba: 5-minute demo video script

Draft. Target runtime 4:50. Spoken narration is about 680 words, which fits 5:00 at a normal pace.

Each beat has:
- **SHOW**: what is on screen and what to click.
- **SAY**: the narration.
- **POINT OUT**: what to hover over or circle on screen while you talk.

---

## Before recording

- **Two browser windows side by side.** Left: ops (`ops-alice`). Right: owner (`owner@shiba.test`) in a private window. Both roles stay on screen together, so you never have to sign out on camera.
- **Mochi Bakery starts clean at $500 available, $500 recorded.** It is the seeded test business that `owner@shiba.test` owns, so the scenario runner and the owner home show the same numbers. If earlier runs left activity on it, re-seed it first.
- **Pre-record the Increase dashboard clips** (inbound $500 ACH; settling and then returning the outbound payment) and cut them in. Waiting on the sandbox live costs time.
- **Pre-record a fresh sign-up**, or do it first, so the account opens at $0.00.
- Zoom the browser to about 125% so the figures are readable.
- Have `docs/DECISIONS.md`, `README.md` and `evidence/` open in a tab for the closing beat.

---

## 0:00–0:20 · Intro

**SHOW:** The sign-in page with the mascot. Then the README "Live vs simulated" table for a moment.

**SAY:**
> "This is Shiba, a sandbox business bank for the Neobank track. An owner funds an account, spends by card and sends ACH payments. An operations reviewer explains every number and finds differences against the provider records. Cards run live on the Lithic sandbox and ACH runs live on the Increase sandbox. Anything we simulate carries a label in the app."

**POINT OUT:** The LIVE and SIMULATED badges. They come back on every screen.

---

## 0:20–1:00 · Workflow 1: open an account and receive funds

**SHOW:**
1. `/sign-up`: business name, handle, password. Point at the **SIMULATED KYB** callout. Submit.
2. Land on `/app`: Available **$0.00**, with the LIVE badge next to it.
3. Click **Get paid** to open `/app/account`: the Increase routing and account number, and the **When money becomes available** card.
4. Cut to the Increase dashboard clip: a $500 inbound ACH credit to that account number.
5. Refresh `/app`: Recorded **$500.00**, Available **$500.00**.

**SAY:**
> "Signing up opens a real Increase deposit account. We skip identity checks, and the page says so. The account starts at zero. These are live ACH details. This card shows our availability rule. Money pushed to us is available as soon as it settles. A pull from the owner's own bank is recorded at settlement but stays under Arriving for two more banking days, because it can still bounce. I'll send five hundred dollars from the Increase sandbox, and after a refresh it is both recorded and available."

**POINT OUT:** The four steps on the availability card, and the **Arriving** tile on the home page, which is where a pull would wait with its "available on" date.

---

## 1:00–2:25 · Workflows 2 and 4: the test scenario

Ops on the left, owner on the right. Run **Mochi Bakery** in the scenario runner.

### 1:00 · Set up

**SHOW:** Left: `/ops` overview (Open breaks, Needs attention, Duplicates ignored, Deliveries, Businesses). Click **Scenario runner** and open **Mochi Bakery**. Five balance tiles, all at $500 / $500.

**SAY:**
> "Here's the scenario you'll test. The business has five hundred dollars available. I'm running it from the ops scenario runner, with the owner's view on the right."

### 1:10 · $80 hold

**SHOW:** **Authorise a card purchase**, $80. Left: Available **$420**, Recorded **$500**. Right: refresh the owner home. The Card holds tile shows −$80, and **In progress** lists the hold with "Released by … if not settled".

**SAY:**
> "An eighty-dollar card purchase. Lithic asks our own endpoint whether to approve it, and we decide against our available balance, not Lithic's. Available drops to four-twenty. Recorded stays at five hundred, because no money has moved yet. A hold only promises money."

**POINT OUT:** The formula line under the owner's balance, *Available = Recorded − Card holds − Payments in progress − Arriving*, and the **Where your recorded balance is** bar.

### 1:30 · Two days later, settles for $65

**SHOW:** **Move the clock** forward 2 days (SIMULATED badge). **Clear an authorisation**: pick the $80 authorisation and enter $65. Left: Recorded **$435**, Available **$435**, Held $0.

**SAY:**
> "I move this test account's clock forward two days. The merchant settles for sixty-five. Sixty-five leaves the recorded balance, the other fifteen goes back, and both figures read four-thirty-five."

### 1:45 · Same settlement sent twice (idempotency)

**SHOW:** **Send settlement again**: pick the clearing event. The outcome table shows **duplicate** and the balances stay at $435. Open `/ops/events`: **Duplicates ignored** went up by one. Click that delivery to open the event trail.

**SAY:**
> "The same settlement again. This is Lithic's resend API delivering the real webhook a second time with the same event ID. We store every event behind a unique database constraint, so the second delivery is logged as a duplicate and nothing is applied. The business is charged once."

**POINT OUT:** The trail's six steps: Provider event, Our decision, Holds, Journal entries, Balances after, Evidence. The Evidence table lists both deliveries, the first marked *applied* and the second *duplicate*.

### 2:05 · Reverse the charge

**SHOW:** **Reverse a settled charge**, $65. Left: back to **$500 / $500**. Scroll to **Outcome and balances after every step**: $500 → $420 → $435 → $435 → $500.

**SAY:**
> "Finally the merchant reverses the charge, and we're back to five hundred. This table answers the question you'll ask: the balance and available funds after every step."

---

## 2:25–3:05 · The owner's side of the same story

**SHOW (right window):**
1. Owner home. Click **Explain** to open `/app/balance`, "How your balance adds up": each figure with the rows under it and the running sum card.
2. `/app/activity`: the subtitle reads "Originals are never edited".
3. Open the card purchase: the **Progress** timeline (Authorised $80 → Cleared $65 → Reversed $65), the **Why was $80 held but $65 charged?** card and the **Linked entries** card (original charge kept, reversal).

**SAY:**
> "The owner sees the same thing in plain language. Explain breaks every figure into the entries behind it, and the page refuses to render if they don't add up. In activity, the purchase shows every step. It explains why eighty was held and sixty-five charged. The reversal is a new entry linked to the original, and the original charge is kept."

**POINT OUT:** Click one of the home tiles (for example Card holds). Each one jumps to its section on the Explain page.

---

## 3:05–3:45 · Workflow 3: outbound payment

**SHOW (right window):**
1. Click **Send** to open `/app/payments`. Fill in $25.00, a payee name, routing `110000000` and any account number. Point at **What happens next**.
2. Submit. A notice appears on Home. The item appears under **In progress** and the payment shows in Activity as pending.
3. Cut to the Increase clip that settles the transfer. Activity shows **Completed**.
4. Cut to the Increase clip that returns it. Activity shows **Returned**: the original debit is kept and a linked credit is added. Available goes back up.

**SAY:**
> "Now an ACH payment. We set the amount aside first, so it leaves available. Once we submit it to Increase, it leaves the recorded balance. Completion only changes the status, because ACH can still come back. When Increase returns it, the original stays and a linked credit puts the money back. A repeated submit with the same idempotency key returns the stored result, so the owner can't pay twice."

**POINT OUT:** The Progress timeline on the payment's detail page, where the Returned step is red. The **Recent payments** list on the Send page.

---

## 3:45–4:35 · Workflow 5: reconciliation

**SHOW (left window, Mochi Bakery scenario page):**
1. **SIMULATED FAULT switches**: arm **Drop next webhook**.
2. Authorise $20 and clear $20. The clearing never reaches the ledger, so the balances don't change.
3. Open `/ops/breaks` and click **Run recon now**. A **Missing in our ledger** break appears, showing the provider's record next to "Unmatched" on our side.
4. Click **Replay**. The break closes and the balances catch up.
5. Arm **Skew next amount** with $1.00, then authorise and clear. Run recon. An **Amount mismatch** break appears and stays open.
6. Open `/ops/timeline` for Mochi Bakery: every delivery in order, with the balances after each one.

**SAY:**
> "Ops compares our ledger with Lithic and Increase records, transaction by transaction. I'll drop the next webhook on purpose. This switch only works on test accounts. The provider settled the charge but our ledger never heard about it. Reconciliation finds it as missing in our ledger. Replay applies the real provider event, and the break closes. If I skew an amount by a dollar, recon flags a mismatch. That one stays open on purpose. Correcting it with a two-person review was the cut I made. The account timeline shows every delivery for this business with the balances after each one."

**POINT OUT:** The **Needs attention** count on `/ops` and in the Event inbox, and the other outcomes it lists: *parked* (arrived before its parent), *stale* and *conflict* (same ID, different payload), each of which changes nothing. If time allows, open an authorisation link to show **every provider event for one card authorisation**.

---

## 4:35–4:55 · Wrap-up

**SHOW:** README "Live vs simulated" table, then `docs/DECISIONS.md` scrolled to the two cuts, then the `evidence/` folder.

**SAY:**
> "To sum up, cards and ACH are live on the sandboxes. Identity checks, the test clock and the fault switches are simulated and labelled. I cut two-person corrections and payment step-up security to keep the five core workflows solid, and the decision log explains why. Sandbox evidence for every workflow is in the repo. Thanks for watching."

---

## Coverage checklist

Tick each one off when you edit, so no feature goes unexplained.

| Feature | Beat |
|---|---|
| Sign-up, SIMULATED KYB | 0:20 |
| Live Increase deposit account and routing details | 0:20 |
| Availability rules (push at settlement, pull +2 banking days, Arriving tile) | 0:20 |
| Inbound $500 ACH (LIVE) | 0:20 |
| Ops overview counters | 1:00 |
| Scenario runner: create and fund, five balance tiles | 1:00 |
| Card authorisation decided by our ASA endpoint (LIVE) | 1:10 |
| Recorded vs available, card holds, hold expiry | 1:10 |
| Owner home: formula, In progress, "Where your recorded balance is" | 1:10 |
| Move clock forward (SIMULATED) | 1:30 |
| Partial settlement, $15 released | 1:30 |
| Duplicate settlement, idempotency, Event inbox, event trail | 1:45 |
| Settled charge reversed, balances after every step | 2:05 |
| Explain page, tiles linking into it | 2:25 |
| Activity: originals never edited, progress timeline, held vs charged, linked entries | 2:25 |
| Outbound ACH: reserve → submit → completed → returned, idempotency key | 3:05 |
| Drop next webhook → Missing in our ledger → Replay | 3:45 |
| Skew → Amount mismatch (left open, the cut) | 3:45 |
| Account timeline, authorisation view, parked/stale/conflict outcomes | 3:45 |
| Live vs simulated, decision log, evidence | 4:35 |

Not shown in the app, and mentioned only by name if at all: funding pull initiation (there is no owner button; the Account card and Arriving tile explain it), the cron poller that catches missed Increase webhooks, the curl idempotency check from the README.
