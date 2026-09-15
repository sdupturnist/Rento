# Code changes — 15 Sept 2026, part 2: multi-timesheet invoices

Companion to `changesincode15sept.md` (the final-sweep bugfix batch, `v2.14.0`) and
`newchanges14sept.md` (the 14 Sept session). This file covers one feature added on top of that:
**selecting multiple approved timesheets at once and combining them into a single invoice.**

**Schema change**: one new table, `invoice_timesheets` — see `sql_changes15sept.sql` for the exact
DDL (tested against a fresh baseline schema, confirmed idempotent).

---

## 1. What changed, in one sentence

Where "Create Invoice" used to force picking exactly **one** approved timesheet (Customer →
Project → single Timesheet dropdown), it now lets you check **one or more** timesheets from that
same already-filtered list, and combines them into a single invoice — merging same-vehicle/
same-operator usage across the selected periods into correctly-priced line items, and listing
every included timesheet's code + period on the PDF.

## 2. Why this was safe to add without breaking anything

The existing UI already scopes the Timesheet dropdown to one Customer then one Project before you
ever see a timesheet to pick — so "select several" can never accidentally mix timesheets from
different customers or projects. That meant the whole feature could be built without touching the
Customer/Project selection logic at all, and without any cross-project line-grouping complexity
(a vehicle/operator's rate, fullDayHours, and OT/holiday multipliers are all resolved the same way
regardless of which of the selected timesheets a line came from, since they're all the same
project).

The other thing that made this low-risk: invoice line items are grouped by **resource** (vehicle/
operator/material/labour, further split by rate — see the 15 Sept sweep's H5 fix), never by
timesheet. So "combine 3 timesheets" and "generate 1 invoice from a longer date range" turned out
to already be the *same code path* once the underlying line-fetch became `WHERE timesheetId IN
(...)` instead of `WHERE timesheetId = ?` — no new aggregation logic needed, just a wider `IN`
clause feeding the exact same grouping/pricing logic that was already correct.

## 3. Schema — `invoice_timesheets`

```sql
CREATE TABLE IF NOT EXISTS `invoice_timesheets` (
    `id` INT NOT NULL AUTO_INCREMENT,
    `invoiceId` INT NOT NULL,
    `timesheetId` INT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`),
    UNIQUE KEY `invoice_timesheets_timesheetId_key` (`timesheetId`),
    KEY `invoice_timesheets_invoiceId_idx` (`invoiceId`),
    CONSTRAINT `invoice_timesheets_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `invoices` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `invoice_timesheets_timesheetId_fkey` FOREIGN KEY (`timesheetId`) REFERENCES `timesheets` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
```

**`invoices.timesheetId`** (the pre-existing single-column FK, with its own UNIQUE constraint) is
**unchanged and not deprecated** — every invoice, single- or multi-timesheet, still has it set to
its "primary" (first selected) timesheet. This is deliberate: it's what keeps every existing
report, query, or integration that reads `invoice.timesheetId` working with zero changes. The
*full* set of linked timesheets (1 or more) lives in the new table instead.

The `UNIQUE KEY` on `timesheetId` in the new table enforces, at the database level, that a
timesheet can never belong to more than one invoice — matching the existing business rule (a
timesheet's `status` flips to `INVOICED` and it becomes locked).

**No backfill needed**: every read path falls back to `invoices.timesheetId` directly whenever a
given invoiceId has no rows in `invoice_timesheets` yet, so pre-existing invoices keep working
unchanged, forever, without ever needing a row inserted for them. `sql_changes15sept.sql` includes
an optional backfill INSERT in a comment, only for anyone who specifically wants old invoices to
also have an explicit row here.

The app also creates this table lazily and automatically (`ensureInvoiceTimesheetsTable()` in
`src/app/lib/invoice-schema.js`, called at the top of every route that touches it) — running the
SQL file by hand is only useful if you want the table to exist ahead of a deploy.

## 4. New shared helper: `fetchAndAggregateTimesheetLines`

**File**: `src/app/lib/invoice-helpers.js` (new export, ~200 lines).

Before this change, the exact same ~200-line timesheet-lines-into-invoice-items aggregation logic
was duplicated verbatim between `api/invoices/route.js`'s POST (the "no `body.items`" fallback
branch) and `api/invoices/preview/route.js`'s GET. Since both needed to become
multi-timesheet-aware anyway, this was the moment to extract it once:

```js
export async function fetchAndAggregateTimesheetLines(timesheetIds, { fullDayHours, overtimeMultiplier, holidayMultiplier }) {
    const ids = Array.isArray(timesheetIds) ? timesheetIds : [timesheetIds];
    const placeholders = ids.map(() => "?").join(",");
    const [lines] = await dbTenant(`
        SELECT l.*, v.vehicleCode, ... 
        FROM \`timesheet_lines\` l
        LEFT JOIN \`vehicles\` v ON l.vehicleId = v.id
        -- ...same joins as before...
        WHERE l.timesheetId IN (${placeholders})
        ORDER BY l.date ASC
    `, ids);
    // ...exact same grouping/pricing logic as the old single-timesheet version...
    return { invoiceItemsData, totalInvoiceAmount };
}
```

The **only** change from the old single-timesheet logic is `WHERE l.timesheetId = ?` becoming
`WHERE l.timesheetId IN (...)` — literally everything downstream (grouping by resource+rate,
per-blockType pricing, the day-rate floor, bundle handling) is byte-for-byte the same code that
was already correct. This is why multi-timesheet support didn't need new business logic, just a
wider fetch feeding the same logic.

**Both callers were updated to use it:**
- `api/invoices/route.js`'s POST (no-`body.items` branch) — was previously ~200 inline lines,
  now a single call.
- `api/invoices/preview/route.js`'s GET — same.

## 5. Backend changes, file by file

### `src/app/api/invoices/route.js` (POST — create)

- Accepts `timesheetIds` (an array) as the primary input, falling back to the legacy singular
  `timesheetId` wrapped in a one-element array — so any existing direct API caller (e.g. an
  external integration using `x-api-key`) that still sends the old shape keeps working unchanged.
- New validation (all fire before any DB write): every id must exist; none can be internal; none
  can already be `INVOICED`; all must be approved (`approvedAt` set); **all must share the same
  `customerId` AND `projectId`** — this last one can only actually fire from a direct/malformed
  API call, since the UI's own cascading Customer → Project → Timesheet filter makes it
  structurally impossible to select two timesheets from different projects in the first place.
- `fullDayHours`/`overtimeMultiplier`/`holidayMultiplier` are resolved from the **primary**
  (first-selected) timesheet — safe because every selected timesheet is now guaranteed to share
  the same project, so these should already agree.
- The invoice's own `periodStart`/`periodEnd` become the **min/max** across every selected
  timesheet's own period, computed once via `Array.reduce`.
- Inside the create transaction: locks every selected timesheet row (`SELECT ... WHERE id IN
  (...) FOR UPDATE`, so two concurrent invoice-create requests can't race for the same timesheet),
  inserts one row per selected id into `invoice_timesheets`, and flips every one of them to
  `INVOICED` in a single `UPDATE ... WHERE id IN (...)` (previously a single-row `UPDATE ... WHERE
  id = ?`).
- `sendInvoiceNotification` (the auto-email-on-create feature) now looks up every linked
  timesheet via `invoice_timesheets` (falling back to the legacy single id) and, if
  "attach timesheet PDF" is enabled, attaches **one PDF per linked timesheet** — a multi-timesheet
  invoice doesn't merge the underlying timesheets' own PDFs into one, each stays its own document.

The GET (list) handler also now does one extra batched query per page (not per-invoice — no N+1)
to fetch every invoice's full `invoice_timesheets` set, exposed as a new `timesheets` array
alongside the existing singular `timesheet` field.

### `src/app/api/invoices/preview/route.js` (GET)

- Accepts `timesheetIds` as a **comma-separated query string** (`?timesheetIds=12,13,14`),
  falling back to the legacy singular `?timesheetId=`.
- Delegates the actual line-fetch/aggregation to the new shared helper (see §4) — this handler
  shrank from ~230 lines to about 30.
- Response gained a `timesheets` array (each entry's own `id`/`timesheetCode`/`periodStart`/
  `periodEnd`) and top-level `periodStart`/`periodEnd` reflecting the combined range —
  `InvoiceForm.jsx` uses these to render the summary card and the confirmation dialog.

(The separate assignment-block-based POST handler in this same file — a different, currently
unused preview flow, see `changesincode15sept.md` §3c — was not touched by this feature; it has no
timesheet concept at all.)

### `src/app/api/invoices/[id]/route.js`

- **GET**: now also fetches every linked timesheet via `invoice_timesheets` (falling back to the
  legacy single id) and returns it as `timesheets`, alongside the still-present singular
  `timesheet`.
- **DELETE**: previously unlocked exactly one timesheet
  (`UPDATE timesheets SET status='EXPORTED' WHERE id = ?`, using `invoice.timesheetId` alone).
  Now fetches every linked id from `invoice_timesheets` first and unlocks **all** of them in one
  `UPDATE ... WHERE id IN (...)`. The `invoice_timesheets` rows themselves don't need explicit
  deletion — the table's `invoiceId` foreign key is `ON DELETE CASCADE`, so they disappear
  automatically when the invoice row is deleted.
- **PUT** (edit-save): unchanged — editing an existing invoice's items/adjustments/attachments
  never touched which timesheet(s) it's linked to, and still doesn't; that's intentionally out of
  scope (see §8).

### `src/app/api/invoices/[id]/send/route.js` (manual "resend invoice email")

Same shape of fix as `sendInvoiceNotification` above: now resolves every linked timesheet via
`invoice_timesheets` (fallback to the legacy single id), passes the full set to the PDF generator
as `invoice.timesheets`, and loops to attach one timesheet PDF per linked timesheet instead of
just one.

### `src/app/lib/invoice-schema.js`

New `ensureInvoiceTimesheetsTable()` export (see §3) — called at the top of every route above that
touches the table, following this codebase's existing lazy-migration convention (same pattern as
`ensureInvoiceColumns`/`ensureTimesheetLineColumns`/etc.).

## 6. Frontend changes

### `src/app/Components/invoices/InvoiceForm.jsx`

- Zod schema: `timesheetId: z.string().min(1)` → `timesheetIds: z.array(z.string()).min(1,
  "Select at least one timesheet")`.
- The Timesheet field is no longer a `<Select>` — it's now a `Popover`-based dropdown (a
  `SelectTrigger`-styled button with a `ChevronDown`) that opens a scrollable checkbox list
  (reusing the existing `Checkbox` component) on click, each row showing `TS-XXXX (period)`, still
  filtered by the same Customer → Project cascade as before. Disabled entirely in edit mode, same
  as the old dropdown was. See §10 for the same-day follow-up that turned this from an
  always-visible list into an actual closed-by-default dropdown, and fixed a filtering bug found
  along the way.
- The preview-fetch `useEffect` now depends on a stable comma-joined string of the selected ids
  (`selectedTimesheetIdsKey`) rather than a single id, and calls
  `/api/invoices/preview?timesheetIds=...`.
- `selectedTimesheet` (singular) is kept as a convenience alias for "the first selected one" —
  used by the few UI spots that only need *a* representative timesheet (e.g. the confirm dialog's
  general phrasing); a new `selectedTimesheets` (plural) array backs everything that needs the
  full set.
- The summary card above the line-items table now shows a "Combined Period" (min/max across
  selections) instead of a single timesheet's period when more than one is selected, plus a new
  "Timesheets (N)" row listing every selected code — both only render when `selectedTimesheets.length
  > 1`, so the single-timesheet case looks identical to before.
- The confirmation dialog and the amber "Important" warning box both pluralize correctly
  ("LOCK the timesheets (TS-001, TS-002)" vs. the original "LOCK the timesheet (TS-001)").
- Submit payload: `timesheetId: parseInt(...)` → `timesheetIds: values.timesheetIds.map(Number)`.

### `src/app/Components/invoices/InvoiceList.jsx`

Both the mobile card and desktop table's Timesheet column now render every linked timesheet as
its own clickable code (comma-separated), each still opening the same `TimesheetQuickViewDialog`
popup from the 14 Sept session — unchanged for a single-timesheet invoice, a real list for a
multi-timesheet one.

### `src/app/Components/invoices/InvoiceTemplate.jsx` (the on-screen invoice detail view)

The "Timesheet: TS-XXXX" line becomes "Timesheets: TS-001, TS-002" (pluralized label) when there's
more than one.

### `src/app/(protected)/invoices/[id]/page.jsx` and `.../[id]/edit/page.jsx`

Both are server components that independently query the database directly (rather than calling
the API route) to build their `initialData` prop — both now also fetch the full `invoice_timesheets`
join and expose a `timesheets` array on the invoice object they pass down, alongside the
still-present singular `timesheet`. The edit page's version additionally nests the same
`customer`/`project` shape onto each entry that the singular `timesheet` already had, since
`InvoiceForm.jsx`'s summary card reads that off whichever timesheet entry it's displaying.

## 7. PDF — both the timesheet code AND date now show, per timesheet

**File**: `src/app/lib/pdfGenerator.js`.

```js
// Before: always exactly one line, if any
if (invoice.timesheet?.timesheetCode) {
    doc.text(`Timesheet: ${invoice.timesheet.timesheetCode}`, 196, rightY, { align: "right" });
    rightY += 4;
}

// After: 1 timesheet -> same single line as before; 2+ -> a "Timesheets:" header
// followed by one line per timesheet, each with its own code AND period
const invoiceTimesheets = invoice.timesheets?.length > 0 ? invoice.timesheets : (invoice.timesheet ? [invoice.timesheet] : []);
if (invoiceTimesheets.length === 1) {
    doc.text(`Timesheet: ${invoiceTimesheets[0].timesheetCode}`, 196, rightY, { align: "right" });
    rightY += 4;
} else if (invoiceTimesheets.length > 1) {
    doc.text("Timesheets:", 196, rightY, { align: "right" });
    rightY += 4;
    for (const ts of invoiceTimesheets) {
        const periodStr = (ts.periodStart && ts.periodEnd)
            ? ` (${formatPDFDate(ts.periodStart, "dd MMM yyyy")} - ${formatPDFDate(ts.periodEnd, "dd MMM yyyy")})`
            : "";
        doc.text(`${ts.timesheetCode}${periodStr}`, 196, rightY, { align: "right" });
        rightY += 4;
    }
}
```

The existing "Period: ..." line just above this (the invoice's own combined period) is untouched
and still shows — this new block is in addition to it, giving the reader both the overall combined
range at a glance AND the ability to trace exactly which timesheets (and their individual date
ranges) make up that total.

## 8. Deliberately out of scope for this change

- **Editing which timesheets are attached to an already-created invoice.** The edit flow
  (`PUT /api/invoices/[id]`) only ever touched line items/adjustments/attachments, never
  `timesheetId` — that stays true here. Once an invoice is created, its timesheet set is fixed;
  to change it, delete the invoice (which unlocks every linked timesheet, per §5) and recreate it.
- **Cross-project combining.** Never implemented, and structurally impossible through the UI as
  designed — see §2. If ever wanted, it would need real new complexity (which project's
  `fullDayHours`/multipliers win, whether line descriptions should show which project each line
  came from) that this change deliberately didn't take on.
- **Backfilling `invoice_timesheets` for pre-existing invoices.** Not needed (every read path
  falls back correctly), and not done automatically — see §3's optional manual `INSERT`.

## 9. Verification

Given a `Frame with ID 0 is showing error page` issue in the browser automation tool during this
session (confirmed via `curl` to be a tool-level connectivity problem, not a real server error —
the actual app responded correctly to every request), full click-through UI verification wasn't
possible. Verified instead by minting a real, validly-signed session token with the app's own JWT
code and exercising the actual backend end-to-end via direct HTTP calls against the real local
dev database:

1. Temporarily approved two real timesheets (same customer, same project, consecutive periods,
   20 real timesheet_lines each) to have genuine multi-timesheet test data.
2. `GET /api/invoices/preview?timesheetIds=2,3` — confirmed the response correctly **merged** a
   vehicle and its riding operator that appeared in *both* timesheets into two single line items
   with correctly summed hours (112 regular + 88 OT = 200h combined) and correctly counted 20
   distinct days, with the right combined period and a correct `timesheets` array.
3. `POST /api/invoices` with `timesheetIds: [2, 3]` — created a real invoice; confirmed via direct
   SQL that `invoice_timesheets` got exactly 2 rows, `invoice_items` matched the preview exactly,
   and **both** timesheets flipped to `INVOICED`.
4. `GET /api/invoices/4` and `GET /api/invoices` (list) — confirmed both the legacy singular
   `timesheet` and the new `timesheets` array are populated correctly.
5. `DELETE /api/invoices/4` — confirmed **both** timesheets correctly unlocked back to `EXPORTED`,
   the invoice row deleted, and `invoice_timesheets` rows cascade-deleted automatically (0 orphaned
   rows).
6. Restored the two test timesheets to their original `DRAFT`/unapproved state afterward, and
   confirmed via `git status` that no test artifacts were left in the repository.

`npm run lint`, all 111 unit tests, and `npm run build` all pass. The PDF's new per-timesheet
listing code (§7) was reviewed carefully but not visually rendered in this session (would have
required either the broken browser tool or triggering a real customer email send, which wasn't
authorized) — it follows the exact same `formatPDFDate`/coordinate-increment pattern as the line
directly above it in the same function, which has been in production use for the invoice PDF's
entire lifetime.

## 10. Same-day follow-up: Customer-only filter leak + checkbox-list → dropdown

After the initial build above, live use turned up two related problems in
`src/app/Components/invoices/InvoiceForm.jsx`, both in the Timesheet field:

**a) Filtering bug** — `filteredTimesheets` treated an unset Project as "match everything":

```js
// Before — an empty projectId ("" — not yet chosen) makes !projectId true, so every
// timesheet for the selected customer matches, across every one of that customer's projects,
// before the Project field has narrowed anything at all.
const matchProject = !projectId || projectId === "all" || t.projectId?.toString() === projectId;

// After — a project must be explicitly selected (not just "not yet chosen", and not the
// literal "all" placeholder) before any timesheet can match.
const matchProject = !!projectId && projectId !== "all" && t.projectId?.toString() === projectId;
```

This bug actually predates today's feature — the original single-`<Select>` design had the exact
same logic — but was invisible there because the dropdown started collapsed, so nobody saw the
wrong candidate set until they opened it (by which point they'd usually already picked a project
too). It only became visibly wrong once the field became an always-visible list (see below),
which is what surfaced it: selecting a customer alone immediately showed every timesheet across
every one of that customer's projects, mixed together.

**b) UX: list → dropdown** — the initial build's checkbox list (§6) was always visible once a
customer was picked, which is both what exposed bug (a) and not what was wanted: it should stay
closed until picked, and should not offer anything until both Customer and Project are chosen.
Replaced the always-visible bordered `<div>` with a `Popover`/`PopoverTrigger`/`PopoverContent`
structure:

- The trigger is a closed-by-default button styled like the app's other `SelectTrigger` fields
  (border, height, disabled state), with a `ChevronDown` icon, showing one of: "Select Customer
  First" → "Select Project First" → "Select Timesheet(s)" (once both are picked but nothing is
  checked yet) → the selected timesheet code(s), or "N timesheets selected" once more than 2 are
  checked.
- The checkbox list itself (unchanged internally — same `field.value`/`field.onChange` array
  logic) now lives inside `PopoverContent`, opened only on click.
- Still disabled entirely in edit mode, same as before.

No backend/API/schema changes — this was purely a client-side filtering-logic and rendering fix
in `InvoiceForm.jsx`. `npm run lint` and `npm run build` both clean.
