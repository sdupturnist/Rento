# Code changes — 15 Sept 2026

This is a companion to `newchanges14sept.md` (which covers the 14 Sept session, `v2.8.0` →
`v2.13.4`). This file covers everything done in **today's session**, released as `v2.14.0`
(main repo commit `afd6dd2`, `RENT_CRON` commit `e154257`, both pushed to `origin/main`).

**Context**: after the 14 Sept session's work was committed, a dedicated final sweep was run —
three parallel read-only audits (business logic/calculation, security, consistency/missed-spots)
covering every file touched across `v2.8.0`–`v2.13.4`. They found **3 Critical, 6 High, 8 Medium,
and 6 Low** issues. This document covers the fixes for all of them except a handful of
deliberate business-policy items that were left alone on purpose (listed at the end, Section 9).

**No new database columns or schema changes in this batch** — every fix here is a query/logic
correction using columns that already exist (either from before, or from the 14 Sept
`sql_changes.sql` migration). If you already applied that migration in your other SaaS instance,
nothing further is needed schema-wise for this batch.

---

## 1. CRITICAL — invoice totals were wrong for every non-VEHICLE line type

### 1a. The core bug: `quantity × unitPrice` was never correct except for VEHICLE

**Files**: `src/app/api/invoices/route.js` (POST, create), `src/app/api/invoices/[id]/route.js`
(PUT, edit-save).

Both routes have two code paths: a "client posts pre-built `items`" path (used by literally every
real save, since `InvoiceForm.jsx` always populates `items` from the preview endpoint and never
lets the user skip it) and a "no `items` in the body, derive everything from the timesheet"
fallback path (correct, but essentially unreachable from the UI). The client-items path did:

```js
// BEFORE — wrong for BUNDLE/MATERIAL/LABOUR/OPERATOR, only ever "worked" for VEHICLE
const billingQty = (item.blockType === "VEHICLE" && billedHours != null) ? billedHours : qty;
const total = billingQty * price;
```

This silently under-billed BUNDLE (needs `days × price`, not `1 × price`), MATERIAL/LABOUR
(needs `quantity × days × price`), and OPERATOR (needs `regularHours×rate +
overtimeHours×rate×otMultiplier + holidayHours×rate×holidayMultiplier`, not a flat multiply).

**Fix**: added a new shared, exported helper to `src/app/lib/invoice-helpers.js`:

```js
export function computeInvoiceItemTotal(item, { overtimeMultiplier = 1.5, holidayMultiplier = 2.0 } = {}) {
    const price = Number(item.unitPrice || 0);
    const qty = Number(item.quantity || 0);
    const days = Number(item.days || 0) || 1;
    const regularHours = Number(item.regularHours || 0);
    const overtimeHours = Number(item.overtimeHours || 0);
    const holidayHours = Number(item.holidayHours || 0);
    const billedHoursRaw = item.billedHours != null ? Number(item.billedHours) : null;
    const billedHours = (billedHoursRaw != null && Number.isFinite(billedHoursRaw) && billedHoursRaw >= 0)
        ? billedHoursRaw : null;

    switch (item.blockType) {
        case "BUNDLE":
            return days * price;
        case "MATERIAL":
        case "LABOUR":
            return qty * days * price;
        case "OPERATOR":
            return (regularHours * price)
                + (overtimeHours * price * overtimeMultiplier)
                + (holidayHours * price * holidayMultiplier);
        case "VEHICLE":
        default:
            // VEHICLE (and legacy/blank blockType, which has always meant VEHICLE): under Daily
            // billing a short worked day still bills a full day's rent, so billedHours (already
            // day-rate-floored) is what unitPrice must multiply against — falls back to quantity
            // only when billedHours isn't present.
            return (billedHours != null ? billedHours : qty) * price;
    }
}
```

Both routes now call this instead of the inline formula. `unitPrice` stays the one thing a user
can legitimately edit on the invoice form before saving (`InvoiceForm.jsx`'s "Review and adjust
unit prices" feature) — everything else (which hours/days factor into the multiplication) is
re-derived, not trusted from a raw client `total`.

**Also fixed**: `billedHours` itself is now bounds-checked (must be a finite, non-negative
number) before being used, so a bad/negative/`NaN` value can't silently corrupt a total.

**Where the multipliers come from**: both routes already load the timesheet's own
`overtimeMultiplier`/`holidayMultiplier` (fallback 1.5/2.0) — this was previously only computed
inside the "no items" branch; hoisted it above the if/else so both paths use it. In
`invoices/route.js`, the client-items branch now looks like:

```js
const overtimeMultiplier = Number(timesheet.overtimeMultiplier || 1.5);
const holidayMultiplier = Number(timesheet.holidayMultiplier || 2.0);

if (body.items && Array.isArray(body.items) && body.items.length > 0) {
    for (const item of body.items) {
        const qty = Number(item.quantity || 0);
        const price = Number(item.unitPrice || 0);
        const billedHoursRaw = item.billedHours != null ? Number(item.billedHours) : null;
        const billedHours = (billedHoursRaw != null && Number.isFinite(billedHoursRaw) && billedHoursRaw >= 0)
            ? billedHoursRaw : null;
        const total = computeInvoiceItemTotal(
            { ...item, quantity: qty, unitPrice: price, billedHours },
            { overtimeMultiplier, holidayMultiplier }
        );
        // ... push to invoiceItemsData as before
    }
}
```

`invoices/[id]/route.js`'s PUT (edit-save) didn't previously fetch the timesheet or its
multipliers at all — it now does (via `invoice.timesheetId`) before its own client-items loop,
using the same `computeInvoiceItemTotal()` call.

**Real-world impact confirmed**: verified against a real production database copy — for line
types other than VEHICLE, the old formula silently dropped the days/OT/holiday factor on every
single invoice using them.

### 1b. `fallbackRate` was unreachable — a NULL `rateSnapshot` silently zeroed a line

**Files**: `src/app/api/invoices/route.js`, `src/app/api/invoices/preview/route.js` (the "no
items" / preview branches, both have this same pattern independently).

```js
// BEFORE
rateSnapshot: Number(line.rateSnapshot || 0),   // NULL -> 0
// ...later...
const basePrice = g.rateSnapshot != null ? Number(g.rateSnapshot) : fallbackRate;
// 0 != null is TRUE, so fallbackRate can never be selected
```

**Fix**: preserve a genuine NULL as `null` instead of coercing to `0`:

```js
// AFTER
rateSnapshot: line.rateSnapshot != null ? Number(line.rateSnapshot) : null,
```

Now `g.rateSnapshot != null ? ... : fallbackRate` actually reaches the intended fallback
(vehicle's `baseRentAmount` / operator's `hourlyRate`) whenever a line was generated with no
rate snapshot (e.g. a legacy pre-snapshot row).

### 1c. Project report multiplied a per-day/per-month rent amount by *hours worked*

**File**: `src/app/api/reports/project/route.js`.

```sql
-- BEFORE
SUM(COALESCE(dtl.workedHours,0) * COALESCE(dtl.rateSnapshot,0)) as hoursCost
```

`rateSnapshot` for a VEHICLE row is the vehicle's `baseRentAmount`, whose *unit* depends on
`baseRentType` (could be a per-day or per-month figure, not necessarily per-hour) — this line
multiplied raw hours by that figure with zero unit conversion. A DAILY vehicle at 800/day
working 8h/day for 29 days (232 total hours) showed `232 × 800 = 185,600` instead of the correct
`29 days × 800 = 23,200` — an **8× overstatement**, confirmed against real data.

**Fix**: added a per-row unit-aware `CASE`, joining `vehicles` to get `baseRentType`, and pulled
in `fullDayHours`/`overtimeMultiplier`/`holidayMultiplier` (project override falling back to
company settings, same resolution order used everywhere else):

```sql
LEFT JOIN `vehicles` v ON v.id = dtl.vehicleId
-- ...
SUM(COALESCE(dtl.workedHours,0) * (CASE
    WHEN dtl.blockType = 'VEHICLE' OR dtl.blockType IS NULL THEN (CASE v.baseRentType
        WHEN 'DAILY' THEN COALESCE(dtl.rateSnapshot,0) / ?      -- fullDayHours
        WHEN 'MONTHLY' THEN COALESCE(dtl.rateSnapshot,0) / 30 / ?  -- fullDayHours
        ELSE COALESCE(dtl.rateSnapshot,0)
    END)
    ELSE COALESCE(dtl.rateSnapshot,0)
END)) as hoursCost,
-- ...
SUM(COALESCE(dtl.operatorRegularHours,0) * COALESCE(dtl.operatorRateSnapshot,0)
    + COALESCE(dtl.operatorOvertimeHours,0) * COALESCE(dtl.operatorRateSnapshot,0) * ?  -- overtimeMultiplier
    + COALESCE(dtl.operatorHolidayHours,0) * COALESCE(dtl.operatorRateSnapshot,0) * ?) as operatorHoursCost  -- holidayMultiplier
```

(params bound in this exact left-to-right order:
`[fullDayHours, fullDayHours, overtimeMultiplier, holidayMultiplier, ...assignmentIds, ...dateParams]`)

Also fixed in the same pass: `operatorHoursCost` previously did a flat
`workedHours × operatorRateSnapshot` with no OT/holiday premium — now correctly splits into
regular/OT/holiday using the already-available `operatorRegularHours`/`operatorOvertimeHours`/
`operatorHolidayHours` columns (from the 14 Sept work), matching how every other cost site in
the app applies the multiplier.

**Verified against real data**: block with `baseRentType=DAILY`, `rateSnapshot=800`, 232 total
worked hours (29 days × 8h) — old formula gave `185,600`, new formula gives `23,200` (exactly
`29 × 800`). Confirmed by running both the old and new SQL side-by-side against a real copy of
production data.

---

## 2. HIGH

### 2a. RENT_CRON had no lazy-migration guard — could silently drop a day's logs

**Repo**: `RENT_CRON` (separate git repo, gitignored from the main app, deployed as a sibling
process). **New file**: `RENT_CRON/columns.js`. **Changed**: `RENT_CRON/jobs/timeLogGenerator.js`.

The Next.js app lazily adds new `daily_time_logs` columns the first time a route that needs them
runs (`src/app/lib/daily-time-log-columns.js`'s `ensureDailyTimeLogColumns()`). RENT_CRON is a
separate standalone daemon that writes those same columns
(`operatorRegularHours`/`operatorOvertimeHours`/`operatorHolidayHours`/`operatorIsHoliday`, plus
`operatorRateSnapshot`/`isTimedShift`/`shiftStartAt`) on every generation run, but had **no
migration guard of its own**. Against a tenant DB that hadn't yet had the app-side migration
triggered, the INSERT would throw `Unknown column ... in 'field list'` and the whole day's
auto-generated logs for that tenant would silently fail — with nobody watching, since this is a
background daemon.

`RENT_CRON/columns.js` (new, CommonJS, mirrors the app-side helper exactly):

```js
const { db } = require("./db");

async function ensureDailyTimeLogColumns() {
    const [rows] = await db.query(  // db.query = pool.query, not the prepared-statement db() — matches how the app-side helper runs DDL
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'daily_time_logs'
           AND COLUMN_NAME IN ('operatorRateSnapshot', 'isTimedShift', 'shiftStartAt',
                                'operatorRegularHours', 'operatorOvertimeHours', 'operatorHolidayHours', 'operatorIsHoliday')`
    );
    const existingColumns = new Set((rows || []).map((row) => row.COLUMN_NAME));
    if (!existingColumns.has("operatorRateSnapshot"))
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorRateSnapshot` DECIMAL(10,2) NULL");
    if (!existingColumns.has("isTimedShift"))
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `isTimedShift` TINYINT(1) NOT NULL DEFAULT 0");
    if (!existingColumns.has("shiftStartAt"))
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `shiftStartAt` DATETIME(3) NULL");
    if (!existingColumns.has("operatorRegularHours"))
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorRegularHours` DECIMAL(6,2) NULL");
    if (!existingColumns.has("operatorOvertimeHours"))
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorOvertimeHours` DECIMAL(6,2) NULL");
    if (!existingColumns.has("operatorHolidayHours"))
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorHolidayHours` DECIMAL(6,2) NULL");
    if (!existingColumns.has("operatorIsHoliday"))
        await db.query("ALTER TABLE `daily_time_logs` ADD COLUMN `operatorIsHoliday` TINYINT(1) NULL");
}
module.exports = { ensureDailyTimeLogColumns };
```

`jobs/timeLogGenerator.js`: added `const { ensureDailyTimeLogColumns } = require("../columns");`
and, as the very first line of `generateDailyTimeLogs()`: `await ensureDailyTimeLogColumns();`

### 2b. Three reports had the same missing guard — one request from a hard 500

**Files**: `src/app/api/reports/monthly-summary/route.js`, `src/app/api/reports/detour/route.js`,
`src/app/api/reports/project/route.js`.

These read the new `operator*Hours` columns via `COALESCE(d.operatorOvertimeHours, 0)` — which
does **not** protect against a genuinely missing column (MySQL raises `Unknown column` at parse
time regardless of `COALESCE`). Only `api/reports/operator-overtime/route.js` had the guard.
Added the identical guard to all three:

```js
import { ensureDailyTimeLogColumns } from "@/app/lib/daily-time-log-columns";
// ...inside the GET handler, right after the permission check:
await ensureDailyTimeLogColumns();
```

### 2c. Operator Report's OT threshold and holiday handling had drifted from every write path

**File**: `src/app/api/reports/operator-overtime/route.js`.

Two separate bugs in the same `computeHourSplit` function:

1. **OT threshold**: only fell back to the global `overtimeStartsAfter` setting, never to a
   project's own `fullDayHours` when that project had no explicit `overtimeStartsAfter` override
   — every real write path (`timeLogGenerator.js`, `time-logs/route.js`,
   `admin/generate-missing-logs/route.js`, etc.) resolves `overtimeStartsAfter ?? fullDayHours`
   at both the project and global level; this report stopped one level short.
2. **Holiday flag**: derived "is this a holiday" purely from `weekendDays` settings, ignoring the
   stored `isHoliday`/`operatorIsHoliday` flag entirely — a manually-flagged holiday on a
   non-weekend day was invisible to this report.

```js
// AFTER — computeHourSplit signature gained an isHolidayFlag param
const computeHourSplit = (workedHours, dateValue, projFullDayHours, projOvertimeStartsAfter, isHolidayFlag) => {
    let otLimit = globalOvertimeStartsAfter;
    if (projOvertimeStartsAfter !== null && projOvertimeStartsAfter !== undefined) otLimit = Number(projOvertimeStartsAfter);
    else if (projFullDayHours !== null && projFullDayHours !== undefined) otLimit = Number(projFullDayHours);

    const dayName = format(new Date(dateValue), "EEEE");
    const isWeekend = weekendDays.includes(dayName);
    const isHoliday = !!isHolidayFlag;
    const effectiveWeekendTreatedAs = isHoliday ? "HOLIDAY" : weekendTreatedAs;

    const { regularHours, overtimeHours, holidayHours } = splitOperatorHours(workedHours, {
        isWeekend: isHoliday || isWeekend, weekendTreatedAs: effectiveWeekendTreatedAs, otLimit
    });
    return { regularHours, overtimeHours, holidayHours, isWeekend };
};
```

The raw SQL SELECT gained `dtl.isHoliday, dtl.operatorIsHoliday`, and the call site picks the
right column per row's blockType:

```js
// A VEHICLE row's own isHoliday always describes the vehicle (never holiday, by design), so
// the riding operator's real holiday flag lives in operatorIsHoliday instead.
const rowIsHoliday = r.blockType === "VEHICLE" ? r.operatorIsHoliday : r.isHoliday;
const split = computeHourSplit(workedHours, r.date, r.projFullDayHours, r.projOvertimeStartsAfter, rowIsHoliday);
```

### 2d. Invoice line grouping now splits by rate — mid-period rate changes no longer blend wrong

**Files**: `src/app/api/invoices/route.js`, `src/app/api/invoices/preview/route.js`.

A VEHICLE/OPERATOR group's `unitPrice` was only ever taken from the *first* line encountered for
that resource, but `billedHours`/hours were summed across the *whole* group — if a vehicle or
operator's rate changed mid-timesheet-period, the group blended two different rates into one
wrong unit price. Fix: fold the line's `rateSnapshot` into the group key, so a rate change starts
a new group (and thus a new, correctly-priced invoice line) instead of being silently averaged:

```js
// A group's unitPrice/baseRentType are only ever taken from the FIRST line seen for that key —
// folding rateSnapshot into VEHICLE/OPERATOR keys means a mid-period rate change starts a new
// group instead of silently averaging a blended total against a stale unitPrice.
const rateKey = line.rateSnapshot != null ? Number(line.rateSnapshot) : "null";
// ...
} else if (bt === "VEHICLE" || !line.blockType) {
    const vc = line.vehicleCode || line.resourceNameSnapshot || "N/A";
    key = `V-${line.vehicleId || vc}-${rateKey}`;
    // ...
} else if (bt === "OPERATOR") {
    key = `OP-${line.operatorId}-${rateKey}`;
    // ...
```

### 2e. Stored XSS via attachment/document URLs — closed across 7 schemas

**Files**: `src/app/api/assignments/route.js`, `src/app/api/assignments/[id]/route.js`,
`src/app/api/clients/route.js`, `src/app/lib/customer-schema.js`,
`src/app/api/operators/route.js`, `src/app/api/operators/[id]/route.js`,
`src/app/api/vehicles/route.js`, `src/app/api/vehicles/[id]/route.js`. **New helper**:
`isSafeUploadUrl()` in `src/app/lib/file-storage.js`.

Attachment/document `url` fields accepted any client-supplied string with no validation
(`z.string().min(1)`), then got rendered later in a plain `<a href={f.url}>` (in
`src/app/Components/common/Overview.jsx`'s `FileList`). A `javascript:`/`data:` URL saved as an
"attachment" would execute in whoever's browser clicked it — and became more reachable this
session, since the new Assignment quick-view popup (wired into two Dashboard cards) renders the
same unsanitized `FileList`. Every legitimate attachment URL in the app is generated by
`buildUploadUrl()` and always looks like `/api/uploads/...` (relative, same-origin), regardless
of local-disk vs S3 storage — so that's the exact shape to validate against:

```js
// src/app/lib/file-storage.js — new export
export function isSafeUploadUrl(url) {
    return typeof url === "string" && /^\/api\/uploads\//.test(url);
}
```

Applied as a zod `.refine()` on every attachment/document schema's `url` field, e.g.:

```js
import { isSafeUploadUrl } from "@/app/lib/file-storage";
// ...
const attachmentSchema = z.object({
    name: z.string().min(1),
    url: z.string().min(1).refine(isSafeUploadUrl, "Invalid attachment URL"),
    remarks: z.string().optional().nullable(),
});
```

(Same pattern applied to each of the 7 files' own local schema, whether the field is called
`attachmentSchema` or `documentSchema`, and whether the URL is required via `.min(1)` or bare
`z.string()`.)

### 2f. Dashboard's Assignment card had no permission gate

**File**: `src/app/Components/dashboard/AssignmentsEndingSoon.jsx`.

The Dashboard's `/api/dashboard/metrics` endpoint only checks a coarse `"Dashboard"`/`"View"`
permission — not per-widget module permissions. Its sibling card
(`ApprovedUninvoicedTimesheets.jsx`) already client-side-gates on `can("Timesheet", "View")`
before rendering; this card had no equivalent, meaning a user without Assignment visibility could
still see (and, via the quick-view popup, download attachments from) assignment data just from
generic dashboard access. Added the same pattern:

```js
import { usePermissions } from "@/app/Components/auth/PermissionsProvider";
// ...
export function AssignmentsEndingSoon({ data = [] }) {
    const [quickViewAssignmentId, setQuickViewAssignmentId] = useState(null);
    const { can } = usePermissions();
    if (!can("Assignment", "List View")) return null;
    // ...
```

---

## 3. MEDIUM

### 3a. Invoice preview/create never ran the lazy-migration helper for `timesheet_lines`

**Files**: `src/app/api/invoices/preview/route.js` (GET), `src/app/api/invoices/route.js` (the
"no items" branch).

Both read `line.billedHours` from `timesheet_lines` via `SELECT l.*` without ever calling
`ensureTimesheetLineColumns()` first — on a DB where that column hadn't been migrated yet, the
preview would silently fall back to `regularHours` (looking fine, but wrong) rather than error,
while the actual invoice-create path (elsewhere in the same file) *does* migrate first — so
preview and actual-charge could show two different numbers on a fresh DB. Fixed by adding the
same guard both places:

```js
import { ensureTimesheetLineColumns } from "@/app/lib/timesheet-line-columns";
// ...
await ensureTimesheetLineColumns();
```

### 3b. Legacy `billedHours` fallback dropped holiday hours to 0

**Files**: `src/app/api/invoices/route.js`, `src/app/api/invoices/preview/route.js`.

```js
// BEFORE
g.billedHours += (line.billedHours != null ? Number(line.billedHours) : Number(line.regularHours || 0));
```

For a pre-`billedHours`-column-era VEHICLE line on a holiday, `aggregateLogsIntoLines` stores the
worked hours in `holidayHours` and leaves `regularHours = 0` — so this fallback contributed `0`
billed hours for that day instead of the real worked hours.

```js
// AFTER
g.billedHours += (line.billedHours != null
    ? Number(line.billedHours)
    : Number(line.regularHours || 0) + Number(line.overtimeHours || 0) + Number(line.holidayHours || 0));
```

### 3c. Assignment-range invoice preview used the wrong field for the rate-unit decision

**File**: `src/app/api/invoices/preview/route.js` (the POST handler — a separate,
assignment-block-based preview flow feeding a different UI, `InvoiceGenerator.jsx`, from the
timesheet-based GET preview).

```js
// BEFORE — used the assignment BLOCK's billingCycle (a different concept: how time logs are
// cycled) to decide whether the VEHICLE's rate needs /fullDayHours conversion
const unitPrice = block.billingCycle === "DAILY" ? rentAmount / fullDayHours
               : (block.billingCycle === "MONTHLY" ? rentAmount / 30 / fullDayHours : rentAmount);
```

```js
// AFTER — baseRentType (the unit vehicles.baseRentAmount is actually stored in) is the right
// field, matching every other cost site in the app
const unitPrice = block.baseRentType === "DAILY" ? rentAmount / fullDayHours
               : (block.baseRentType === "MONTHLY" ? rentAmount / 30 / fullDayHours : rentAmount);
```

Also, every item this POST route builds gained an explicit `blockType` field (`"VEHICLE"`,
`"OPERATOR"`, `"MATERIAL"`, `"LABOUR"`, `"BUNDLE"`) — previously none of them set it at all, so
if these items ever flowed into `/api/invoices`, they'd fall through the default (VEHICLE-shaped)
branch of `computeInvoiceItemTotal()` regardless of actual resource type. (Side note: while
tracing this, found `InvoiceGenerator.jsx` — the one UI component that calls this route — isn't
rendered by any page in the app; it's dead/unused code. Left in place, not deleted, since it's a
large enough feature-shaped file that removing it should be a deliberate call, not an
incidental one.)

### 3d. Timesheet PDF dropped `billedHours` for detour-grouped lines

**File**: `src/app/lib/timesheet-pdf.js`.

```js
// BEFORE
entry.calculatedAmount += Number(line.calculatedAmount || 0);
const isDuplicateVehicleHours = line.blockType === "VEHICLE"
    && pairedVehicleDaysInDetours.has(`${new Date(line.date).getTime()}-${line.vehicleId}`);
if (isDuplicateVehicleHours) continue;   // <-- skips the line below entirely
entry.regularHours += Number(line.regularHours || 0);
// ...
entry.billedHours += (line.billedHours != null ? Number(line.billedHours) : 0);
```

`billedHours` only ever lives on the VEHICLE line (every other blockType stores `null`) — but the
duplicate-hours skip (which exists to avoid double-counting regular/OT/holiday between a paired
VEHICLE+OPERATOR combo) was skipping the VEHICLE line *before* its `billedHours` got added,
zeroing it out for every detour group and then rendering a bogus `(bill 0.0)` suffix. Fixed by
moving the `billedHours` accumulation *before* the skip:

```js
// AFTER
entry.calculatedAmount += Number(line.calculatedAmount || 0);
entry.billedHours += (line.billedHours != null ? Number(line.billedHours) : 0);   // moved up
const isDuplicateVehicleHours = line.blockType === "VEHICLE"
    && pairedVehicleDaysInDetours.has(`${new Date(line.date).getTime()}-${line.vehicleId}`);
if (isDuplicateVehicleHours) continue;
entry.regularHours += Number(line.regularHours || 0);
// ...
```

### 3e. Leftover hyperlink on the Timesheets list's own identifier column

**File**: `src/app/Components/timesheets/TimesheetTable.jsx`.

The 14 Sept session de-linked the primary-identifier column on 5 list pages
(Vehicles/Operators/Customers/Projects/Assignments) but never touched this file's own
`timesheetCode` column (it only added the Assignment-column popup that day). For consistency:

```jsx
// BEFORE
<Link href={`/timesheets/${item.id}`} className="hover:underline">
    {item.timesheetCode}
</Link>
// AFTER
<span>{item.timesheetCode}</span>
```

### 3f. Permission-check ordering nit in timesheet PATCH

**File**: `src/app/api/timesheets/[id]/route.js`.

`ensureTimesheetColumns()` (a DDL call) ran unconditionally before the permission check — moved
it to run *after* `verifySessionPermission`, since it doesn't depend on the request body (the
permission check itself does, since it branches on `body.action`, so the body parse couldn't move
below it).

---

## 4. Also fixed / cleaned up while in the area

- **Deleted `src/app/Components/dashboard/ExpiryTrackerCard.jsx`** — confirmed zero callers
  anywhere in `src/` (the live dashboard card is `ExpiryOverview`, a different component).
- **Clamped `src/app/api/reports/daily-time-logs/route.js`'s `perPage`** to `[1, 100]` (was
  unbounded), matching the pattern already used in `api/invoices/route.js`.
- **Normalized `src/app/api/invoices/preview/route.js`'s POST** to use `verifySession()` instead
  of `getSession()`, matching its own GET sibling (both are gated by `verifySessionPermission`
  either way, so purely a consistency fix, not a security one).
- **Added `src/app/lib/invoice-helpers.test.js`** — 9 new unit tests directly covering
  `computeInvoiceItemTotal()` for every blockType (BUNDLE/MATERIAL/LABOUR/OPERATOR incl. holiday
  multiplier/VEHICLE with and without `billedHours`/legacy blank blockType/negative-or-NaN
  `billedHours` rejection). This code path had zero test coverage before.

`npm run lint`, all unit tests (111/111), and `npm run build` all clean throughout.

---

## 5. Full file change list

**New files:**
- `src/app/lib/invoice-helpers.test.js`
- `RENT_CRON/columns.js`

**Deleted:**
- `src/app/Components/dashboard/ExpiryTrackerCard.jsx`

**Changed (main repo):**
- `src/app/Components/dashboard/AssignmentsEndingSoon.jsx`
- `src/app/Components/timesheets/TimesheetTable.jsx`
- `src/app/api/assignments/[id]/route.js`
- `src/app/api/assignments/route.js`
- `src/app/api/clients/route.js`
- `src/app/api/invoices/preview/route.js`
- `src/app/api/invoices/route.js`
- `src/app/api/operators/[id]/route.js`
- `src/app/api/operators/route.js`
- `src/app/api/reports/daily-time-logs/route.js`
- `src/app/api/reports/detour/route.js`
- `src/app/api/reports/monthly-summary/route.js`
- `src/app/api/reports/operator-overtime/route.js`
- `src/app/api/reports/project/route.js`
- `src/app/api/timesheets/[id]/route.js`
- `src/app/api/vehicles/[id]/route.js`
- `src/app/api/vehicles/route.js`
- `src/app/lib/customer-schema.js`
- `src/app/lib/file-storage.js`
- `src/app/lib/invoice-helpers.js`
- `src/app/lib/timesheet-pdf.js`

**Changed (`RENT_CRON` repo):**
- `RENT_CRON/jobs/timeLogGenerator.js`

---

## 6. Verification methodology

1. Three parallel read-only Explore-agent audits (business logic/calculation, security,
   consistency/missed-spots) covering every file touched in the 14 Sept session — findings
   deduplicated, ranked by severity, each with an exact file:line and a concrete failure
   scenario before any fix was made.
2. Every fix implemented directly against the finding's exact reproduction scenario.
3. `npm run lint`, `npm run test:unit` (111/111, up from 102 — 9 new), and `npm run build` all
   run clean after the full batch.
4. The two highest-risk fixes (Project report's unit-conversion CASE, and the invoice total
   formula) were additionally verified by executing the exact SQL / calling the exact function
   against a real, isolated local copy of the production database — not simulated data — and
   confirming the corrected numbers matched hand-calculated expected values (e.g. `185,600` →
   `23,200`, exactly the predicted 8×).
5. `RENT_CRON/columns.js` and the edited `jobs/timeLogGenerator.js` were syntax-checked
   (`node -c`) and require-loaded standalone to confirm no load-time errors, since that repo has
   no test suite of its own.
6. Separately (not part of this code batch, but done the same day): extracted and diagnosed a
   real copy of the production database to find actual data-quality issues — see
   `newchanges14sept.md`/session notes for that analysis; it surfaced real findings (all
   operators had `hourlyRate = 0`, some vehicles had `baseRentAmount = 0`, and 89 legacy
   `daily_time_logs` rows had non-flat VEHICLE hours) but those are **data issues in one specific
   deployment's database**, not code to port into another SaaS instance — nothing in that
   diagnostic work is reflected in this file.

---

## 7. Deliberately left unchanged (business-policy calls, not bugs to blindly fix)

These were raised by the audit but intentionally NOT changed, since the "correct" answer depends
on a business decision this document can't make for you:

- **Two timed shifts on the same vehicle/day under Daily billing each bill a full day's rent** —
  could be intentional (two genuinely separate bookings) or a double-charge; not touched.
- **`TimesheetQuickViewDialog`'s header hours vs its own line-items table** — the header
  correctly shows deduped totals (no double-counting a paired VEHICLE+OPERATOR combo), while the
  table intentionally shows every raw line separately for detail; they can show slightly
  different sums. Cosmetic, not a money bug — the header is the correct number.
- **Multi-project customer timesheets use the company-wide `fullDayHours`** setting for the whole
  timesheet, rather than each line's own project's setting — a policy question about how mixed-
  project timesheets should be billed.
- **The operator-hours backfill script stays a manual, untracked one-off** (`scripts/backfill-
  operator-hours.js`) — no automatic trigger was added, since deciding when it's safe to run a
  one-time data-correcting script against live data is an operational decision, not something to
  silently automate.
