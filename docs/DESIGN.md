# Design

The product is called **Shiba**. It is calm and precise. It is light mode only, desktop only, and favours polish over breadth. There are two surfaces: the **owner app** (spacious, plain language) and the **ops console** (dense, every detail).

The layout follows Revolut Business, because its shell keeps a dense banking product legible: a fixed white sidebar, white cards on a warm page, one hero balance, pill buttons and round action buttons. The colours and type below stay our own.

## Colour

The palette follows the reference brand's own tokens: warm off-white surfaces, near-black ink, and an orange accent that is used sparingly. The values below were taken from the reference brand's stylesheets on 2026-12-04.

| Token | Value | Use |
|---|---|---|
| `page` | `#fffaf7` | Page background |
| `surface` | `#ffffff` | Cards, tables |
| `surface-group` | `#f2ece7` | Grouped areas, table header, hover |
| `surface-inline` | `#eee8e3` | Pills, tabs |
| `border` | `#e9e4df` | Card and table borders |
| `border-row` | `#e8e3de` | Row dividers |
| `border-strong` | `#d4cec9` | Inputs |
| `ink` | `#272625` | Primary text |
| `ink-muted` | `#716f6d` | Secondary text |
| `ink-subtle` | `#898582` | Captions, timestamps |
| `ink-disabled` | `#9b9793` | Disabled |
| `button` / `button-hover` | `#2a2928` / `#4b4947` | Primary buttons (dark, as on the reference site) |
| `accent` | `#ff5c00` | Focus ring, the sandbox marker, small highlights |
| `link` | `#c44800` | Links (accessible orange on `page`) |
| `emphasis` | `#a84209` | Emphasised text on light orange |
| `dark` | `#191918` | Rare dark panels: the sign-in panel, the stored payload |
| `surface-muted` | `#faf6f2` | Inset notes and summary rows inside cards |
| `accent-soft` | `#fff1e8` | Owner avatar, the row an event created |

### Status chips

Every status is one `StatusChip` with a tone. Colour is never the only signal: the chip always carries words.

| Tone | Means |
|---|---|
| `held` | Money set aside, or a delivery parked |
| `done` | Settled, received, applied |
| `arriving` | On its way, or informational (duplicate ignored, live sandbox) |
| `problem` | Returned, conflict, break, rejected |
| `neutral` | Finished with no money effect: released, expired, reversed, test |

### What money colours mean

These rules work the way Revolut's do.

| Meaning | Look |
|---|---|
| Money in | Green, with a `+` sign: `#0f7a4f` (darkened from the source palette's `#00bb7f` so it is legible as text) |
| Money out | Ink, with a `−` sign (U+2212). Not red: spending is normal. |
| Held | Orange stripes on a `#fff1e8` tint, with orange text |
| Arriving | Slate `#5b6472`, with a dashed outline |
| Problem (failed, returned, break, rejected) | Red `#bf000f`. This is the only use of red. |

## Type

- **Geist** everywhere, as on the reference site. Amounts use `font-variant-numeric: tabular-nums` so columns line up. Provider IDs and hashes use Geist Mono.
- Urbanist was considered and dropped: its digits vary in width (checked from the font file), so amounts in columns would not line up.
- Type scale: 13 / 14 / 16 / 20 / 28 / 40 px. Headings use slight negative tracking (−0.015em), as the reference site does.

## Shell and density

One `Shell` serves both surfaces: a 248px sidebar with the mascot, the nav as filled pills, and the role at the bottom. The surface sets `data-density` on the shell, and cards, rows and controls read their padding and height from CSS variables, so owner and ops share every component and differ only in spacing (`comfortable` 24px cards and 44px controls; `compact` 16px and 36px).

Owner pages use a two-column grid, a primary card and a right rail. Ops pages run KPI strip → filter pills → table → detail.

## Sandbox marker

A sandbox marker sits at the very top of every page, in the style of Lithic and Increase:

- a 2px `accent` line runs across the full width;
- a small tab hangs from its centre, 18px tall, reading "Sandbox · no real money" in 11px medium type;
- it is fixed to the top and does not scroll away.

The ops console adds "Ops" to the left of its header so it is never mistaken for the owner app.

## Owner app (spacious)

- The home page shows the available balance in large type, with smaller cents, then the four figures it is made from. Each figure links to the Balance page, which lists the entries, holds and arriving money behind it.
- The right rail shows what is in progress and one bar that splits the money into available, held (striped) and arriving (dashed).
- Activity is a list grouped by day. Each row shows the merchant or payee, a plain status chip (Held, Settled, Returned) and the signed amount. A held amount is muted, because it is not in the recorded balance yet.
- A transaction's detail page shows a three-step progress line, for example Authorised → Settled, or Sent → Settled. Owners never see event IDs, entries or ledger accounts.

## Ops console (dense): the audit trail is the centrepiece

The demo story is that **we can trace every cent, step by step**. An auditor can choose any transaction and replay its whole life on one page, the **transaction trail**.

Each stage is one row on a vertical timeline, oldest first. Each row shows:

1. **What happened outside.** The provider event (type, provider ID, `occurredAt`), how it reached us (webhook, ASA or poll), when (`receivedAt`), the signature result, and any duplicate deliveries folded underneath.
2. **What we decided.** The state change from one state to the next, or "stale, ignored", or "parked: reason". Inferred catch-up steps are labelled "inferred", with the event that caused them.
3. **What the money did.** The hold placed, captured or released. Each journal entry is shown with its lines (account, debit or credit, amount); every entry balances to zero.
4. **Balances after.** The recorded and available balance of the business after this stage, with the change from the stage before.
5. **Evidence.** The raw payload's sha256, a link to view the stored payload, and our own row IDs (entry ID, event ID). Rows are append-only, and the page says so.

The trail can also be viewed in these ways:

- **Filters** for gaps and problems: parked events, inferred steps, reconciliation breaks.
- **A cross-check** that sums the trail's entries and compares the total with the provider's view, showing either "matches" or the break.
- **Export** as JSON, so an auditor can keep a copy.

Every amount, ID and timestamp on the trail links to its source. This means an auditor can start from a balance, find the entries behind it, go from an entry to its event, and from the event to its raw payload.

## Scope

- In scope: the owner home, activity and transaction detail pages, and the ops overview, transaction trail, parked events and reconciliation pages.
- Out of scope: dark mode, mobile layouts, and the activity timeline chart.
