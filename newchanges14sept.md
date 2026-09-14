# Changes — 14 Sept 2026 session (for porting to the other SaaS app)

This document is a complete technical record of everything changed in this session, in the
order it was done, with exact formulas, schema changes, file paths, and reasoning — written so
it can be replicated in the other (SaaS/multi-tenant) codebase without re-deriving any of the
design decisions.

App versions covered: `2.8.0` → `2.13.0` (`2.7.7` was the pre-existing baseline version when
today's session began, not itself a change — see this repo's `README.md` History table for the
per-version entries this file consolidates).

---

## 0. Domain model recap (for context)

- **Assignment** → has one or more **assignment_blocks** (`blockType`: `VEHICLE`, `OPERATOR`,
  `MATERIAL`, `LABOUR`, `DETOUR`). A `VEHICLE` block can optionally carry a riding operator
  (`withOperator` + `operatorId`).
- Each block auto-generates one **daily_time_logs** (DTL) row per day
  (`timeLogGenerator.js` / `RENT_CRON/jobs/timeLogGenerator.js`, the cron mirror).
- DTL rows are aggregated into **timesheet_lines** on a **Timesheet**
  (`aggregateLogsIntoLines` in `timesheet-helpers.js`).
- A Timesheet becomes an **Invoice** (`invoice_items`, one per resource group).
- Global settings: `company_settings` (`fullDayHours`, `overtimeStartsAfter`,
  `overtimeMultiplier`, `holidayMultiplier`, `weekendTreatedAs`, `weekendDays`). Projects can
  override `fullDayHours`/`overtimeStartsAfter` per-project.

---

## 1. Root-cause fix: "VEHICLE blockType always 100% regularHours" bug

### The bug

A vehicle's own rent is correctly flat (no overtime concept — `regularHours = workedHours`,
`overtimeHours = 0`, `holidayHours = 0`, always, regardless of weekend/holiday). **But** when a
`VEHICLE` block carries a riding operator (`withOperator=true`), that operator's *own* real
overtime/holiday hours were never stored anywhere — the single row's hour-split columns only
ever represented the vehicle's flat billing. This exact "VEHICLE → 100% regular, full stop" rule
was **duplicated in 5 separate write paths**, guaranteeing drift:

1. `src/app/services/timeLogGenerator.js` (main daily cron-triggered generator)
2. `src/app/api/admin/generate-missing-logs/route.js` (manual backfill endpoint)
3. `src/app/api/time-logs/route.js` `POST` (manual time-log creation)
4. `src/app/api/time-logs/[id]/route.js` `PUT` (manual time-log edit)
5. `RENT_CRON/jobs/timeLogGenerator.js` (separately-deployed CommonJS cron daemon, mirrors #1
   because it can't import from the Next.js app's `src/` tree)

A 6th place had the *same formula* duplicated for a different reason:
`src/app/lib/timesheet-helpers.js`'s `aggregateLogsIntoLines()` — the function that turns raw
DTL rows into billable `timesheet_lines` — independently recomputes the operator's split from
`workedHours`/`isWeekend` (never trusts the stored DTL columns), in **two branches** (the
VEHICLE-with-operator "combo" branch and the standalone-OPERATOR branch).

**Important nuance verified during this work**: because `aggregateLogsIntoLines` never reads
the buggy stored columns, **actual invoices were already correct** for an operator riding a
VEHICLE block — the bug only corrupted the *stored* `daily_time_logs` columns themselves and
any report that read those raw columns directly.

### The fix — one shared helper

New file: `src/app/lib/hour-split.js`

```js
/**
 * Single source of truth for turning a worked-hours figure into a regular/overtime/holiday
 * split. A vehicle's own rent is always flat (no overtime concept) — this only ever applies
 * to an OPERATOR's hours, whether riding a VEHICLE block, staffing a standalone OPERATOR
 * block, or covering a DETOUR service block.
 */
export function splitOperatorHours(workedHours, { isWeekend, weekendTreatedAs, otLimit }) {
    const worked = Number(workedHours || 0);

    if (isWeekend && weekendTreatedAs === "HOLIDAY") {
        return { regularHours: 0, overtimeHours: 0, holidayHours: worked, isHolidayFlag: 1 };
    }
    if (isWeekend && weekendTreatedAs === "OVERTIME") {
        return { regularHours: 0, overtimeHours: worked, holidayHours: 0, isHolidayFlag: 0 };
    }
    // weekday, or weekend treated as NORMAL
    return {
        regularHours: Math.min(worked, otLimit),
        overtimeHours: Math.max(0, worked - otLimit),
        holidayHours: 0,
        isHolidayFlag: 0,
    };
}

/**
 * Resolves fullDayHours/overtimeStartsAfter limits: project overrides win, falling back to
 * global company_settings. Mirrors: project.overtimeStartsAfter ?? project.fullDayHours ??
 * global.overtimeStartsAfter.
 */
export function resolveDayHourLimits({ projectFullDayHours, projectOvertimeStartsAfter, globalFullDayHours, globalOvertimeStartsAfter }) {
    let fullDayLimit = Number(globalFullDayHours);
    let otLimit = Number(globalOvertimeStartsAfter ?? globalFullDayHours);

    if (projectFullDayHours !== null && projectFullDayHours !== undefined) {
        fullDayLimit = Number(projectFullDayHours);
        otLimit = Number(projectFullDayHours);
    }
    if (projectOvertimeStartsAfter !== null && projectOvertimeStartsAfter !== undefined) {
        otLimit = Number(projectOvertimeStartsAfter);
    }

    return { fullDayLimit, otLimit };
}
```

All 6 sites above now import and call `splitOperatorHours` instead of hand-rolling the
if/else ladder. `RENT_CRON/jobs/timeLogGenerator.js` gets the function **inlined** (copy-pasted,
commented as mirroring `hour-split.js`) since it's a separate CommonJS process that can't
`import` from the Next app.

### New schema: operator-hours columns on `daily_time_logs`

Added via the existing lazy-migration helper `src/app/lib/daily-time-log-columns.js`
(`ensureDailyTimeLogColumns()`, called at the top of every route that touches this table):

```sql
ALTER TABLE `daily_time_logs` ADD COLUMN `operatorRegularHours`  DECIMAL(6,2) NULL;
ALTER TABLE `daily_time_logs` ADD COLUMN `operatorOvertimeHours` DECIMAL(6,2) NULL;
ALTER TABLE `daily_time_logs` ADD COLUMN `operatorHolidayHours`  DECIMAL(6,2) NULL;
ALTER TABLE `daily_time_logs` ADD COLUMN `operatorIsHoliday`     TINYINT(1)   NULL;
```

**Semantics**: populated **only** on `blockType='VEHICLE'` rows that have a riding operator
(`operatorId IS NOT NULL`). The vehicle's own `regularHours`/`overtimeHours`/`holidayHours`
columns are untouched (stay flat). For every other blockType (`OPERATOR`, `MATERIAL`,
`LABOUR`), these 4 new columns stay `NULL` forever — that blockType's own
`regularHours`/`overtimeHours`/`holidayHours` already **are** the operator's real split, so
there's nothing to duplicate.

In each of the 5 write sites, the logic added is (pseudocode, exact per-site variable names
differ slightly):

```js
if (blockType === "VEHICLE") {
    regularHours = workedHours;   // unchanged: vehicle's own billing stays flat
    overtimeHours = 0;
    holidayHours = 0;
    if (operatorId) {             // withOperator
        const opSplit = splitOperatorHours(workedHours, { isWeekend, weekendTreatedAs, otLimit });
        operatorRegularHours = opSplit.regularHours;
        operatorOvertimeHours = opSplit.overtimeHours;
        operatorHolidayHours = opSplit.holidayHours;
        operatorIsHoliday = opSplit.isHolidayFlag;
    }
} else if (blockType === "OPERATOR") {
    const opSplit = splitOperatorHours(workedHours, { isWeekend, weekendTreatedAs, otLimit });
    regularHours = opSplit.regularHours;
    overtimeHours = opSplit.overtimeHours;
    holidayHours = opSplit.holidayHours;
    isHoliday = opSplit.isHolidayFlag;
}
```

`aggregateLogsIntoLines` was refactored to call `splitOperatorHours` too (both branches),
**behavior-preserving** (verified with unit tests before/after) — it still recomputes fresh
from `workedHours`/`isWeekend` at billing time rather than trusting the new stored columns,
since it independently needs to reflect whatever settings are current *at billing time*, not
frozen at generation time.

### Historical data backfill

One-off script: `scripts/backfill-operator-hours.js` (idempotent, safe to re-run). Two steps:

1. **Normalize legacy non-flat VEHICLE rows.** While backfilling, discovered a *second*,
   older, unrelated latent bug: rows generated by an even earlier version of the generator
   (before the "vehicle is always flat" rule was enforced at all) had **non-flat**
   `overtimeHours`/`holidayHours` baked into the vehicle's own columns (e.g. a weekend day
   showing `regularHours=0, overtimeHours=10` on the *vehicle itself*). The script finds and
   resets these:
   ```sql
   UPDATE daily_time_logs
   SET regularHours = workedHours, overtimeHours = 0, holidayHours = 0, isHoliday = 0
   WHERE blockType = 'VEHICLE' AND (overtimeHours > 0 OR holidayHours > 0 OR isHoliday = 1);
   ```
   Confirmed **cost-neutral**: `aggregateLogsIntoLines`'s vehicle line recomputes cost fresh
   from `workedHours` and never reads these columns; a vehicle's rate has no OT/holiday
   multiplier anyway. This step is a prerequisite for step 2 — otherwise summing the new
   operator columns alongside the vehicle's own (still-wrong) columns would double-count in
   reports.
2. **Populate operator-hours columns** for every `VEHICLE` row with `operatorId IS NOT NULL`,
   using that row's own stored `isWeekend` flag (frozen at generation time) plus **current**
   project/global `fullDayHours`/`overtimeStartsAfter`/`weekendTreatedAs` settings (i.e.
   exactly what re-running today's generator against that historical row would produce).

Purely additive — never touches `regularHours`/`overtimeHours`/`holidayHours`/`workedHours`
on rows that are already flat, so it cannot alter any already-issued invoice or approved
timesheet (`timesheet_lines`/`invoice_items` are separate frozen snapshots).

### Reports updated to surface the new columns

Reports that summed raw `daily_time_logs` columns directly were blind to operator OT/holiday
on VEHICLE rows. Fixed by adding the new columns **into the OT/holiday sums only** (never into
`regularHours`, to avoid double-counting the same hours under two different resource lenses):

- **`src/app/api/reports/monthly-summary/route.js`**:
  ```sql
  SUM(COALESCE(d.regularHours, 0)) as regularHours,
  SUM(COALESCE(d.overtimeHours, 0) + COALESCE(d.operatorOvertimeHours, 0)) as overtimeHours,
  SUM(COALESCE(d.holidayHours, 0) + COALESCE(d.operatorHolidayHours, 0)) as holidayHours,
  ```
- **`src/app/api/reports/detour/route.js`**: same pattern, added to the existing
  `overtimeHours` `SUM(CASE WHEN blockType IN ('VEHICLE','OPERATOR') ...)`.
- **`src/app/api/reports/project/route.js`**: two places —
  - The per-block `dtlBlockRows` query gained `SUM(dtl.operatorRegularHours)`,
    `SUM(dtl.operatorOvertimeHours)`, `SUM(dtl.operatorHolidayHours)`, and
    `SUM(workedHours * operatorRateSnapshot)` as `operatorHoursCost`.
  - **New**: for a VEHICLE block with a riding operator, the operator is now *also* pushed as
    its own entry into the `operators[]` array (previously only visible buried inside the
    vehicle block's own `actual` object, with the operator's real hours completely invisible
    unless you already knew to look there). The synthetic entry carries a `viaVehicle:
    <vehicleCode>` marker field and its own `estimatedCost` (flat `workedHours ×
    operatorRateSnapshot`, matching the precision level already used elsewhere in this report).
  - The assignment-level `dtlAssignmentRows` aggregate query got the same
    `overtimeHours`/`holidayHours` sum treatment as monthly-summary/detour.
  - **Known remaining gap, flagged but not fixed** (separate issue): even with correct hours,
    a riding operator's cost was already invisible in the `operators[]` array before this
    fix's synthetic-entry addition closed exactly that gap for the *hours*; a wider
    reconciliation between this report's numbers and Timesheet-based numbers was not
    attempted (they're fundamentally different accounting views — see the Operator Report
    section below for the "recompute live vs. trust snapshot" distinction).
- **`src/app/(protected)/reports/daily-time-logs/page.jsx`** (+ its API route reads via
  `SELECT d.*`, no backend change needed): added an "OT / Holiday" column showing, per row:
  - `blockType === "OPERATOR"` → that row's own `overtimeHours`/`holidayHours`.
  - `blockType === "VEHICLE" && operatorId` → the new `operatorOvertimeHours`/
    `operatorHolidayHours` columns.
  - else → nothing (`—`).
  Also added matching `_otHours`/`_holidayHours` fields to the PDF/Excel export.

**Not affected** (verified, no change needed): `vehicle-utilization`, `operator-utilization`,
`labour`, `material` reports — none of them split hours, only sum `workedHours`/`quantity`.

---

## 2. Billing Cycle inheritance fix (Assignment → Block fallback gap)

### The bug

Three "Billing Cycle" fields exist, meant to cascade:

| Field | Lives on | What it does |
|---|---|---|
| `projects.billingCycle` | Project | Pre-fills the Assignment form (real cascade, UI-only). |
| `assignments.billingCycle` | Assignment | Shown prominently, used as placeholder text
("Default (DAILY)") on the block's own override field — **but never actually consulted by any
cost calculation**. |
| `assignment_blocks.billingCycle` | Each VEHICLE block | Real override, but only if
explicitly set. Left blank, it should fall back to the assignment's setting (per the UI's own
placeholder text) — but instead fell straight through to... |
| `vehicles.defaultRentCycle` | Vehicle master record | The vehicle's own default — **this
is what a blank block field actually fell back to**, silently skipping the assignment level
entirely. |

Confirmed against real data: an assignment set to `HOURLY` (correctly inherited from its
project) had a VEHICLE block left blank, whose vehicle's own `defaultRentCycle='DAILY'` —
meaning that block silently billed **Daily** despite the assignment saying **Hourly**, with
nothing in the UI indicating this had happened.

### The fix

`src/app/lib/timesheet-helpers.js`:

1. `buildDTLQuery()`'s `SELECT` gained `a.billingCycle as assignment_billingCycle` (previously
   `assignments` was joined only for status filtering — this column was never selected at all).
2. In `aggregateLogsIntoLines()`, **both** VEHICLE branches' fallback chain became:
   ```js
   // Block override wins if set; otherwise the assignment's own billingCycle is the
   // real default (what the "Default (DAILY)" placeholder promises) — only fall back to
   // the vehicle's own master-record default if even the assignment never had one set.
   const effectiveCycle = log.block_billingCycle || log.assignment_billingCycle || log.defaultRentCycle;
   ```

This only changes which VEHICLE-line cost **formula** (`aggregateLogsIntoLines` picks between
flat day-rate-with-overage vs. straight `workedHours × hourlyRate`) applies going forward for a
block that left the field blank — **not** retroactive; already-generated timesheets keep
whatever formula produced their frozen `calculatedAmount`.

Two new regression tests added to `timesheet-helpers.test.js`: assignment-wins-over-vehicle
-default, and vehicle-default-still-reachable-when-assignment-also-unset.

---

## 3. Operator Report — Daily/Period toggle, OT-cost fix, filters, timed-shift support

File: `src/app/api/reports/operator-overtime/route.js` (backend) +
`src/app/(protected)/reports/operator-overtime/page.jsx` (frontend). This report shows, per
operator, Regular/OT/Holiday hours and estimated cost, grouped either by **Period** (one row
per assignment) or **Daily** (one row per assignment per day worked).

### 3a. Daily/Period toggle

- New `reportType` query param (`"period"` | `"daily"`), a UI toggle — **not** tied to the
  From/To date-range filter (which stays a pure period filter regardless of toggle state).
- Backend switches SQL grouping between `(assignmentId)` with `MIN/MAX/COUNT(date)` (period)
  and `(assignmentId, date)` with the raw `date` (daily).
- **Gotcha fixed**: React Query keeps the *previous* query's data on screen while a
  toggle-triggered refetch is in flight. Deriving the table's column layout from the
  `reportType` **control** (rather than the actual shape of the fetched rows) would, for one
  render, apply daily-shaped columns to still-on-screen period-shaped rows (or vice versa) and
  crash on `format(new Date(undefined))`. Fixed: `isDaily` is derived from
  `assignments[0].date !== undefined`, not from the control.
- Also: removed the redundant `"(N)"` row-count suffix from any PDF section literally titled
  "Summary" in the shared `generateMultiTableReportPDF` (`src/app/lib/export-utils.js`) — e.g.
  `"Summary (15)"` → `"Summary"` (a Summary section is a fixed metrics list, not a row count).

### 3b. OT/cost calculation fix

Was: `estimatedCost = workedHours * hourlyRate` (flat, ignoring OT/holiday premium entirely).
Fixed to fetch `overtimeMultiplier`/`holidayMultiplier` from `company_settings` and apply:

```js
const estimateCost = (regularHours, overtimeHours, holidayHours) =>
    regularHours * hourlyRate
  + overtimeHours * hourlyRate * overtimeMultiplier
  + holidayHours * hourlyRate * holidayMultiplier;
```

matching the same formula already used in `invoices/route.js`.

### 3c. Project/Assignment filters

Two new dropdowns, **cascading** (Project → Assignment), derived **client-side** from the
already-fetched `assignments` array (neither `/api/projects` nor `/api/assignments` can filter
server-side by `operatorId`, since operator association lives on the child
`assignment_blocks` table). Filtering is a pure client `.filter()`, no extra network request.

- The Summary cards and the exported "Summary" section are recomputed from the **filtered**
  rows (`effectiveSummary`) whenever a filter is active — otherwise a PDF would show a filtered
  table under a Summary block still claiming the unfiltered totals.
- **Removed from Period mode entirely** (kept Daily-only): the Project filter, once user
  feedback flagged a real precision caveat — in Period mode, summing `daysWorked` across
  multiple assignments matched by a Project filter could overcount a day two assignments both
  covered. Rather than ship the imprecision with a caveat, the Project dropdown is now gated
  behind `{isDaily && (...)}`, and switching back to Period resets `projectFilter` to `"all"`.
  The Assignment filter is unaffected in both modes (picking one specific assignment is always
  exact).

### 3d. Fool-proof Reg/OT/Holiday regardless of block type + timed-shift support

Original bug: the report trusted the stored `regularHours`/`overtimeHours`/`holidayHours`/
`isWeekend`/`isHoliday` DTL columns directly via SQL `SUM()` — which (see Section 1) meant an
operator riding a VEHICLE block always showed **zero** OT, even on a long/weekend day, while
the exact same hours on a standalone OPERATOR block showed real OT.

Full rewrite: the route now fetches **raw, ungrouped** per-row data (no SQL-level
`GROUP BY`/`SUM`) — `assignmentId, date, blockType, workedHours, detourBlockId, isTimedShift,
shiftStartAt`, plus enough context (per-project `fullDayHours`/`overtimeStartsAfter` override)
— and recomputes the split **in JS, uniformly, regardless of blockType**, using
`splitOperatorHours` (see Section 1) fed by **live/current** settings rather than the stored
snapshot:

```js
const dayName = format(new Date(dateValue), "EEEE");
const isWeekend = weekendDays.includes(dayName);
const { regularHours, overtimeHours, holidayHours } = splitOperatorHours(workedHours, { isWeekend, weekendTreatedAs, otLimit });
```

This is a **deliberate** design choice: the report always reflects *today's* settings, not
whatever was true at generation time — a row can read differently today than the day it was
generated if someone has since changed the weekend/OT rules. Day-of-week itself never changes,
only which bucket a weekend day's hours land in.

Then grouped in JS into assignment-level (Period) or assignment+date-level (Daily) rows via a
`Map`, tracking `blockTypes`/`vehicleCodes`/`dates`/`timedDates` Sets, `hasDetour`, `isWeekend`.
The Summary Totals are built from these same recomputed rows via distinct-date/assignment/
project `Set`s (not a separate SQL summary query, which would have reintroduced the exact bug
being fixed).

**Timed-shift display**: every row now shows a `shiftLabel` — `"22:00 (10.0h)"` for a timed
shift, `"Full Day (8.0h)"` otherwise. In Period mode, an assignment mixing timed-shift and
full-day work across its date range previously collapsed to a bare, uninformative `"Mixed"` —
fixed by tracking a `timedDates` Set per assignment group and computing an exact count:
`"Mixed (1 Timed / 2 Full Day)"`. Daily mode was already exact (one row = one day) and
unaffected.

**Also added**: a per-row "Weekend" badge in Daily mode, and a `"(Detour)"` suffix on the Type
column when the row came through a detour service's child block.

Later (Section 4's `hour-split.js` extraction), this route's inline `computeHourSplit` was
replaced with a direct call to the shared `splitOperatorHours`, removing yet another duplicate
of the same formula while preserving the "recompute live" behavior exactly.

---

## 4. Actual vs Billed Hours (Daily-billing short-day visibility) + a critical invoice bug fix

### The scenario this addresses

Under Daily billing, a vehicle still bills a **full day's rent** even on a shorter actual
worked day (e.g. 4h worked still costs a full 8h day) — this cost calculation is correct and
untouched. But the `timesheet_lines` row's own `regularHours`/`totalHours` only ever showed the
**real** 4h, so anywhere those hours were displayed, the billed reality (8h-equivalent) was
invisible, and on the Invoice creation form specifically, `Qty(4) × UnitPrice ≠ Total`
(Total was correctly the day-rate amount) — a visible, confusing arithmetic contradiction on
one row.

### New column: `billedHours`

Added to **both** `timesheet_lines` and `invoice_items` (nullable `DOUBLE`), via their existing
lazy-migration helpers:

- `src/app/lib/timesheet-line-columns.js` (`ensureTimesheetLineColumns`):
  `ALTER TABLE timesheet_lines ADD COLUMN billedHours DOUBLE NULL DEFAULT NULL`.
- `src/app/lib/invoice-schema.js` (`ensureInvoiceColumns`):
  `ALTER TABLE invoice_items ADD COLUMN billedHours DOUBLE NULL DEFAULT NULL`.

**Convention**: `billedHours` is **VEHICLE-only**. It's always populated for a VEHICLE line
(equal to actual hours in the non-floored/Hourly case, or the floored value in the Daily
-short-day case) and **NULL** for OPERATOR/MATERIAL/LABOUR lines and BUNDLE items, whose billed
and actual hours never diverge. Every downstream consumer's gate is simply:
`billedHours != null && billedHours !== totalHours` (or the Reg+OT+Hol sum, for invoice items
which have no separate `totalHours` field).

### Computation — `aggregateLogsIntoLines` (`timesheet-helpers.js`)

Computed **once**, reusing the exact same day-rate-floor condition that already computes
`vehicleCost` — never a second, independently-derived condition (that's exactly the kind of
drift Section 1 fixed elsewhere):

```js
let vehicleCost = 0;
let billedHrs = 0;
if (totalHrs === 0) {
    vehicleCost = 0;
    billedHrs = 0;                       // do NOT floor a zero-hours day to fullDayHours
} else if (effectiveCycle === "DAILY") {
    const dailyRate = vHourlyRate * fullDayHours;
    if (totalHrs <= fullDayHours) {
        vehicleCost = dailyRate;
        billedHrs = fullDayHours;         // the floor
    } else {
        vehicleCost = dailyRate + (totalHrs - fullDayHours) * vHourlyRate;
        billedHrs = totalHrs;             // already over the floor — equals actual
    }
} else {
    vehicleCost = totalHrs * vHourlyRate;
    billedHrs = totalHrs;                 // Hourly never floors
}
vehicleEntry.calculatedAmount += vehicleCost;
vehicleEntry.billedHours += billedHrs;    // accumulated per-day, same as calculatedAmount
```

Applied identically in **both** the VEHICLE-with-operator combo branch and the standalone
-VEHICLE branch (the seed object for the shared VEHICLE/OPERATOR/MATERIAL/LABOUR branch uses
`billedHours: null`, only ever assigned inside the `if (blockType === "VEHICLE")` arm via
`entry.billedHours = (entry.billedHours ?? 0) + billedHrs`).

### Persistence — `insertTimesheetLines`

Added `billedHours` to the INSERT column list/params (right after `totalHours`, which is
itself still derived exactly as before: `regularHours + overtimeHours + holidayHours` —
**untouched**).

### Display

1. **Timesheet detail screen** (`TimesheetDetail.jsx`): a small "(billed Xh)" sub-label under
   the Total cell, shown only when `billedHours` differs from `totalHours`. Carried correctly
   through the VEHICLE+OPERATOR row merge in Detailed view (the merge spreads the VEHICLE line
   as its base object and only overwrites `regularHours`/`overtimeHours`/`holidayHours` from
   the paired OPERATOR line — `billedHours`, being VEHICLE-only, survives untouched since it's
   never one of the overwritten fields). **Also fixed**: the `GROUP_BY_RESOURCE` and
   `GROUP_BY_DETOUR` view modes' group-seed objects (`{...line, regularHours: 0, ...}`) needed
   `billedHours: 0` added explicitly, or the spread would leak the *first* line's raw
   `billedHours` into the whole group unreset; then accumulate per line:
   `entry.billedHours += (line.billedHours != null ? Number(line.billedHours) : 0)`.
2. **Timesheet PDF** (`timesheet-pdf.js`, both `generateTimesheetPDF` and
   `generateTimesheetPDFBuffer` — they share the `formatPDFRow`/`buildDetailedRows`/
   `applyViewMode` module-scope helpers, so one edit covers both): kept as an **in-cell suffix**
   on the existing Total column (`"4.0 (bill 8.0)"`) rather than a new table column, since
   `buildTotalsFooterRow`'s `parseFloat()` stops at the first non-numeric character — the
   footer/summary totals sum correctly with **zero** changes needed there. Same
   `GROUP_BY_RESOURCE`/`GROUP_BY_DETOUR` seed fix as the screen component.
3. **Invoice creation form** (`InvoiceForm.jsx`): a small sub-label under the **Reg** cell
   (deliberately *not* near Total/Unit Price, where an "8h" next to a 4h-derived-looking Total
   would read as broken math) — plus a one-line explanatory footnote shown only when at least
   one item actually diverges: *"A 'billed' figure under Reg means that vehicle bills a full
   day's rent under Daily billing despite a shorter actual worked day — the Total above is
   already calculated from that day-rate rule, not from the Reg hours shown."*
   The **Invoice's own PDF/detail view was deliberately left untouched** — it has no hours
   breakdown at all (`Description | Days | Amount` only), so there's nothing there for a toggle
   to control; this sub-label is a create-time-only aid.

### Visibility control — per-record checkbox, not a global setting

**Design iteration, worth noting**: the first implementation put an opt-in toggle at the
`company_settings` (global) level. This was reverted once it became clear the Timesheet page
*already* had exactly the right existing infrastructure for this — three checkboxes
(`Include Vehicle Details in PDF` / `Include Operator in PDF` / `Include Shift Time in PDF`)
each backed by a per-timesheet column **and** a global default in a *different* settings table
(`timesheet_settings.defaultInclude…InPdf`, resolved once at generation time and copied onto
the new timesheet row). The final design mirrors this exactly instead of inventing a new
pattern:

- New `timesheets.includeBilledHoursInPdf` (`TINYINT(1) NOT NULL DEFAULT 0`), in
  `src/app/lib/timesheet-schema.js` (`ensureTimesheetColumns`).
- New `timesheet_settings.defaultIncludeBilledHoursInPdf` (`TINYINT(1) NOT NULL DEFAULT 0`), in
  `src/app/lib/timesheet-settings-schema.js` (`ensureTimesheetSettingsColumns`).
- `src/app/api/timesheets/generate/route.js`: resolves the default at generation time exactly
  like the other three, and includes it in the `INSERT INTO timesheets` column list.
- `src/app/api/timesheets/[id]/route.js`'s `update-pdf-preferences` PATCH action: extended to
  also accept/persist `includeBilledHoursInPdf`.
- `src/app/api/settings/timesheet/route.js` + `src/app/Components/settings/
  TimesheetSettings.jsx`: new "Include Billed Hours in PDF" default toggle under Settings →
  Timesheet → "PDF Display Defaults", alongside the other three.
- `TimesheetDetail.jsx`: new `includeBilledHoursInPdf` state + checkbox, threaded into
  `handlePdfPreferencesChange` (now a 4-arg function) and into the `generateTimesheetPDF(...)`
  call (5th positional arg). `generateTimesheetPDF`/`generateTimesheetPDFBuffer` in
  `timesheet-pdf.js` both gained a new trailing `includeBilledHours = false` parameter,
  threaded down into `formatPDFRow`'s existing `showBilledHours` parameter.

**Explicit additional requirement**: the checkbox only **renders at all** when the timesheet
actually has something for it to control — computed once from the raw (unfiltered,
view-mode-independent) `timesheet.lines`:

```js
const hasBilledHoursDivergence = useMemo(() => (timesheet.lines || []).some((line) =>
    (line.blockType || "VEHICLE") === "VEHICLE" && line.billedHours != null
    && Math.abs(Number(line.billedHours) - Number(line.totalHours || 0)) > 0.001
), [timesheet.lines]);
```
The checkbox JSX is wrapped in `{hasBilledHoursDivergence && (...)}`. A timesheet with no
Daily-cycle short days shows no checkbox at all — no clutter for the common case.

**Invoice side has no toggle at all** (per explicit direction) — the sub-label there always
shows unconditionally when relevant, since there's no separate Invoice PDF/detail display to
gate.

### Critical bug found and fixed while verifying this live

While manually testing the whole chain end-to-end (real assignment → real timed-shift block →
real generated log → real timesheet → real invoice), discovered that the **actual invoice
total was wrong**: a vehicle line that should have billed `1500.00` (day-rate floor) was
instead billed `750.00`.

**Root cause** (pre-existing, **not** introduced by this session's earlier work — just made
empirically catchable by having `billedHours` available to compare against): both
`api/invoices/route.js`'s create path and `api/invoices/[id]/route.js`'s edit-save path
compute a line's `total` as:

```js
const qty = Number(item.quantity || 0);      // the ACTUAL worked hours, as posted by the client
const price = Number(item.unitPrice || 0);
const total = qty * price;                   // WRONG for a Daily-floored short day
```

`InvoiceForm.jsx` always posts the *actual* hours as `quantity` (it never had a separate
"billed quantity" concept before this session) — so for a Daily-cycle short day, this
recomputation silently threw away the day-rate floor that the **preview** endpoint
(`api/invoices/preview/route.js`) had correctly computed (`total: g.totalAmount`, a
per-day-summed value that already has no over/under-flooring problem). This has been
**silently under-billing every Daily-cycle vehicle with a shorter-than-full-day worked day, on
every real invoice, for as long as this code path has existed** — a real, financially-material
bug, unrelated to and predating everything else in this document.

**Fix**, identical in both routes: prefer `billedHours` as the multiplier for a VEHICLE item,
falling back to the actual `quantity` only when `billedHours` isn't present (pre-migration
legacy data):

```js
const billedHours = item.billedHours != null ? Number(item.billedHours) : null;
const billingQty = (item.blockType === "VEHICLE" && billedHours != null) ? billedHours : qty;
const total = billingQty * price;
```

`quantity` itself is still stored/displayed as the real actual hours (unchanged) — only the
`total` calculation changed. `InvoiceForm.jsx`'s posted payload gained a `billedHours` field
(previously entirely absent from the POST/PUT body, which is *why* the backend had no way to
know about the floor).

**Verified live**: deleted and recreated the same real test invoice after the fix —
`invoice_items` row now correctly reads `quantity=4.00, unitPrice=187.50, billedHours=8,
total=1500.00`, and the invoice detail page's rolled-up VEHICLE+operator display amount
correctly reads `1,588.00`, matching the original (always-correct) preview exactly.

**Action item for the other codebase**: audit for the same `qty * price` pattern in whatever
invoice-creation/edit code exists there — if it has any equivalent of a "Daily billing floors a
short day to a full day" rule, it almost certainly has this exact same latent bug, independent
of whether it has anything like `billedHours` yet.

---

## 5. Full schema change list (for a migration script in the other app)

```sql
-- Section 1: operator-hours split on daily_time_logs (VEHICLE-with-operator rows only)
ALTER TABLE `daily_time_logs` ADD COLUMN `operatorRegularHours`  DECIMAL(6,2) NULL;
ALTER TABLE `daily_time_logs` ADD COLUMN `operatorOvertimeHours` DECIMAL(6,2) NULL;
ALTER TABLE `daily_time_logs` ADD COLUMN `operatorHolidayHours`  DECIMAL(6,2) NULL;
ALTER TABLE `daily_time_logs` ADD COLUMN `operatorIsHoliday`     TINYINT(1)   NULL;

-- Section 4: billed-vs-actual hours (VEHICLE-only rows)
ALTER TABLE `timesheet_lines` ADD COLUMN `billedHours` DOUBLE NULL DEFAULT NULL;
ALTER TABLE `invoice_items`   ADD COLUMN `billedHours` DOUBLE NULL DEFAULT NULL;

-- Section 4: per-timesheet + global-default "show billed hours" toggle
ALTER TABLE `timesheets`         ADD COLUMN `includeBilledHoursInPdf`         TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE `timesheet_settings` ADD COLUMN `defaultIncludeBilledHoursInPdf`  TINYINT(1) NOT NULL DEFAULT 0;
```

No schema change was needed for Section 2 (billing cycle) or Section 3 (Operator Report) —
those are pure query/computation-logic fixes.

---

## 6. Full file change list

**New files:**
- `src/app/lib/hour-split.js` — `splitOperatorHours()`, `resolveDayHourLimits()`.
- `scripts/backfill-operator-hours.js` — one-off historical backfill (normalize legacy
  non-flat VEHICLE rows, then populate operator-hours columns).

**Write paths (Section 1 — shared formula + operator-hours columns):**
- `src/app/services/timeLogGenerator.js`
- `src/app/api/admin/generate-missing-logs/route.js`
- `src/app/api/time-logs/route.js`
- `src/app/api/time-logs/[id]/route.js`
- `RENT_CRON/jobs/timeLogGenerator.js` (mirrored `splitOperatorHours`, inlined)
- `src/app/lib/timesheet-helpers.js` (`aggregateLogsIntoLines`, `insertTimesheetLines`,
  `buildDTLQuery`)
- `src/app/lib/daily-time-log-columns.js` (schema)

**Reports (Section 1 + Section 3):**
- `src/app/api/reports/monthly-summary/route.js`
- `src/app/api/reports/detour/route.js`
- `src/app/api/reports/project/route.js`
- `src/app/(protected)/reports/daily-time-logs/page.jsx`
- `src/app/api/reports/operator-overtime/route.js`
- `src/app/(protected)/reports/operator-overtime/page.jsx`
- `src/app/lib/export-utils.js` (Summary section PDF heading fix)

**Billing cycle (Section 2):** `src/app/lib/timesheet-helpers.js` only (`buildDTLQuery`,
`aggregateLogsIntoLines`'s two `effectiveCycle` fallback chains).

**Billed-hours feature + invoice bug fix (Section 4):**
- `src/app/lib/timesheet-helpers.js` (`aggregateLogsIntoLines`, `insertTimesheetLines`)
- `src/app/lib/timesheet-line-columns.js` (schema: `timesheet_lines.billedHours`)
- `src/app/lib/invoice-schema.js` (schema: `invoice_items.billedHours`)
- `src/app/lib/timesheet-schema.js` (schema: `timesheets.includeBilledHoursInPdf`)
- `src/app/lib/timesheet-settings-schema.js` (schema:
  `timesheet_settings.defaultIncludeBilledHoursInPdf`)
- `src/app/api/timesheets/generate/route.js` (seed default onto new timesheet)
- `src/app/api/timesheets/[id]/route.js` (`update-pdf-preferences` PATCH action)
- `src/app/api/settings/timesheet/route.js` + `src/app/Components/settings/
  TimesheetSettings.jsx` (new global default toggle)
- `src/app/Components/timesheets/TimesheetDetail.jsx` (state, checkbox, gating, PDF call)
- `src/app/lib/timesheet-pdf.js` (`formatPDFRow`, both generator functions, both view-mode
  group-seed fixes)
- `src/app/Components/invoices/InvoiceForm.jsx` (sub-label, footnote, posted payload field)
- `src/app/api/invoices/preview/route.js` (sum `billedHours` into the VEHICLE group)
- `src/app/api/invoices/route.js` (sum + **the billing-total bug fix**)
- `src/app/api/invoices/[id]/route.js` (**the billing-total bug fix**, edit-save path)

**Tests added/extended:**
- `src/app/lib/timesheet-helpers.test.js` — billing-cycle fallback-chain cases (Section 2);
  `billedHours` computation cases for both aggregation branches, a zero-hours edge case, and an
  OPERATOR/MATERIAL/LABOUR-stays-null case (Section 4).
- `src/app/lib/timesheet-pdf.test.js` — `billedHours` survives the VEHICLE+OPERATOR
  detail-row merge untouched (Section 4).

---

## 7. Verification methodology (repeat this in the other app before trusting the port)

Every change above was verified against **real data created through the app's own UI**, not
simulated:

1. Created a real assignment with a Daily billing cycle (inherited from its project), a
   VEHICLE+operator timed-shift block (a real short day, e.g. 4h of an 8h `fullDayHours`).
2. Generated its `daily_time_logs` row via the real "Generate Missing Logs" action.
3. Generated a real Timesheet from it; confirmed the Timesheet Detail screen and its exported
   PDF both show the operator's real OT (Section 1/3) and the billed-hours sub-label (Section
   4) correctly, and that the sub-label/checkbox are correctly absent when there's nothing to
   show.
4. Created a real Invoice from that timesheet; confirmed the correct (post-fix) total, then
   deleted-and-recreated it to prove the fix, comparing byte-for-byte against the always
   -correct preview endpoint's numbers.
5. Deleted all test data afterward via the app's own delete flows (never raw SQL deletes) and
   confirmed 0 rows remaining in every affected table.

`npm run lint`, `npm run test:unit` (98 → 102 passing), and `npm run build` all clean
throughout.

---

## 8. List-page UI cleanup: de-linking primary identifiers + quick-view popups

A separate, later batch of changes (`v2.13.0`), unrelated to Sections 1–4 above except that it
touches some of the same list pages.

### 8a. Removed the hyperlink (and its color) from 5 list pages' primary-identifier column

Every list page below already has a working "Eye" view-icon button in its row's Actions column
that navigates to the same detail page — so removing the identifier cell's own link loses no
functionality, it just stops implying that specific text is clickable when the rest of the row
already handles that. In each file, both the desktop `<TableCell>` and the mobile card version
were changed identically: `<Link href={...} className="...text-primary...">{text}</Link>` →
plain `<span className="...">{text}</span>` with the `text-primary` (and `hover:underline`)
classes dropped entirely — **not** just un-linked, the color was explicitly removed too (a
mid-task correction from the initial ask, which had said to keep the color).

| Page | Component | Column de-linked |
|---|---|---|
| Vehicles | `src/app/Components/vehicles/VehicleList.jsx` | ID (vehicle code) |
| Operators | `src/app/Components/operators/OperatorList.jsx` | Name |
| Customers | `src/app/Components/clients/ClientList.jsx` (note: **not** `CustomerList.jsx` — that file doesn't exist; the component is named `ClientList`) | Company Name |
| Projects | `src/app/Components/projects/ProjectList.jsx` | Project Name |
| Assignments | `src/app/Components/assignments/AssignmentList.jsx` | Project (the assignment's linked project, both desktop and mobile) |

The `Link` import stays in every one of these files — still used by the Eye/Edit action icons,
just no longer by the identifier cell.

### 8b. Fixed a real broken link: Invoices list → Timesheet

**Bug**: `src/app/Components/invoices/InvoiceList.jsx` linked to
`` `/timesheets/${invoice.timesheet.timesheetCode}` `` (e.g. `/timesheets/TS-00001`) in both the
desktop table cell and the mobile card. But the timesheet detail route
(`src/app/(protected)/timesheets/[id]/page.jsx`) and its API
(`src/app/api/timesheets/[id]/route.js`) both do `parseInt(params.id)` — expecting the row's
**numeric database id**, not the human-readable code. `parseInt("TS-00001")` → `NaN` →
`getTimesheetById(NaN)` finds nothing → `notFound()`. This link has never worked.

**Fix**: the numeric id was already available and unused. `src/app/api/invoices/route.js`'s
`SELECT` already pulls `i.*` (which includes the invoice row's own `timesheetId` FK column) —
the bug was purely in how the response got mapped: `timesheet: i.timesheet_timesheetCode ?
{ timesheetCode: i.timesheet_timesheetCode } : null` never attached that id. Changed to:
```js
timesheet: i.timesheet_timesheetCode ? { id: i.timesheetId, timesheetCode: i.timesheet_timesheetCode } : null,
```
**Action item for the other codebase**: if it has an equivalent Invoices→Timesheet (or any
other cross-entity) link built from a human-readable code instead of the target route's actual
id param, check it the same way — this exact mistake (code-as-id in an href) is easy to make
and won't error at build time, only at click time.

### 8c. Timesheet/Assignment links converted to "quick view" popups instead of full navigation

Per request: rather than just fixing the Invoices→Timesheet link to navigate correctly, turn it
(and, for consistency, the Assignment column on the Timesheets list and the Daily Time Logs
list) into a read-only popup — see it without leaving the current list.

**Two new reusable dialog components**, both following the same shape:

- `src/app/Components/timesheets/TimesheetQuickViewDialog.jsx` — props `timesheetId`, `open`,
  `onOpenChange`. Fetches `GET /api/timesheets/[id]` (the same endpoint the full detail page
  uses) via `useQuery`, gated `enabled: open && !!timesheetId` so it only fires once the dialog
  is actually opened, not on every render. Displays: status badge, billing cycle, customer
  (or "Internal"), project, period, a `totalAmount` computed client-side by summing
  `timesheet.lines[].calculatedAmount` (the route itself doesn't return a pre-summed total —
  and unlike hours, which need vehicle/operator-pair dedup to avoid double-counting, summing
  every line's own cost is always correct, since each line is an independent billable amount),
  Regular/OT/Holiday hour totals (which the route *does* already return, pre-deduped), and each
  linked assignment code as a small badge.
- `src/app/Components/assignments/AssignmentQuickViewDialog.jsx` — same shape, fetches
  `GET /api/assignments/[id]`. Displays: status, billing cycle, customer/project, period, and
  each top-level resource block (`assignment.blocks[]`) as a row with a blockType icon
  (`Truck`/`User`/`Package`/`HardHat`/`Route` for VEHICLE/OPERATOR/MATERIAL/LABOUR/DETOUR) and
  its resource name/code.

Both dialogs share the same structure, built on the existing shadcn `Dialog` primitive
(`src/app/Components/ui/dialog.jsx`, which already auto-injects a top-right `X` close button on
`DialogContent`):
```jsx
<Dialog open={open} onOpenChange={onOpenChange}>
  <DialogContent className="sm:max-w-lg max-h-[85vh] flex flex-col">
    <DialogHeader><DialogTitle>...</DialogTitle></DialogHeader>
    <div className="flex-1 overflow-y-auto pr-1 space-y-4">
      {/* loading / error / content states */}
    </div>
    <DialogFooter>
      <Button variant="outline" asChild><Link href={fullDetailUrl}>View Full ...</Link></Button>
      <Button onClick={() => onOpenChange(false)}>Close</Button>
    </DialogFooter>
  </DialogContent>
</Dialog>
```
This is the "fixed header/footer, only the body scrolls" convention already used elsewhere in
this codebase for tall dialogs (confirmed by reading `TimesheetGenerator.jsx`'s existing modal)
— the alternative convention (`max-h-[90vh] overflow-y-auto` on `DialogContent` itself, making
the *whole* dialog scroll as one unit, as in `DetourTemplateForm.jsx`) was considered but not
used here, since keeping the header/footer pinned reads better for a short summary popup.

**Wiring changes, one per list page:**

1. **`InvoiceList.jsx`**: new `quickViewTimesheetId` state; both the desktop `<TableCell>` and
   mobile card's `<Link>` became a `<button type="button" onClick={() =>
   setQuickViewTimesheetId(invoice.timesheet.id)}>` (same visual styling as the old link);
   `<TimesheetQuickViewDialog timesheetId={quickViewTimesheetId} open={!!quickViewTimesheetId}
   onOpenChange={(open) => !open && setQuickViewTimesheetId(null)} />` rendered once at the
   component's root, alongside the existing delete `AlertDialog`.
2. **`TimesheetTable.jsx`** (Timesheets list): the Assignment column previously showed a single
   truncated plain-text string (`item.assignmentCodes`, a `GROUP_CONCAT`-joined string — a
   timesheet can span multiple assignments). Needed real per-assignment ids to link each one
   individually, so:
   - `src/app/lib/services/timesheet-service.js`'s assignment-codes query changed from a
     grouped `GROUP_CONCAT(a.assignmentCode)` string fetch to an **ungrouped** per-row fetch
     (`SELECT ta.timesheetId, a.id as assignmentId, a.assignmentCode ... ORDER BY
     a.assignmentCode ASC`, no `GROUP BY`), then grouped in JS into both a structured
     `assignments: [{id, assignmentCode}]` array (new) **and** the original joined
     `assignmentCodes` string (kept, unchanged shape, since `reports/project/page.jsx` reads it
     too — but that report has its own separate, already-array-shaped `assignmentCodes`
     computation in `api/reports/project/route.js`, untouched).
   - New local component `AssignmentCodeLinks({ assignments, onSelect })` in
     `TimesheetTable.jsx` — renders each assignment's code as its own `<button>`, comma
     -separated, replacing the old single truncated string in both the desktop cell and mobile
     card.
   - New `quickViewAssignmentId` state + `<AssignmentQuickViewDialog>` rendered at the
     component's root (the component's `return` was already `<>...</>`-wrapped for the existing
     delete `AlertDialog`, so no structural change needed there).
3. **`TimeLogList.jsx`** (Daily Time Logs list): the Assignment column previously showed a
   plain-text badge-styled `<span>{log.assignment?.assignmentCode || "-"}</span>` (both desktop
   and mobile). The API deliberately never selected the assignment's id — confirmed via a
   comment in `src/app/api/time-logs/route.js` explaining `daily_time_logs` is the one
   unbounded-growth table in this query and FK id columns were intentionally left out since "no
   caller reads them." That's now false for `assignmentId` specifically, so:
   - Added `a.id as assignment_id` to the raw `SELECT` (aliased since `dtl.id` is already
     selected under the plain name `id`), and updated the comment to note the new exception.
   - Changed the response mapping from an always-non-null `assignment: { assignmentCode:
     row.assignmentCode }` to `assignment: row.assignment_id ? { id: row.assignment_id,
     assignmentCode: row.assignmentCode } : null` (matches the `null`-when-absent pattern
     already used for `vehicle`/`customer`/`project` a few lines below it in the same mapping).
   - Both desktop and mobile Assignment cells became a `<button onClick={() =>
     setQuickViewAssignmentId(log.assignment.id)}>` when `log.assignment` is present, falling
     back to the original plain "-" span when it isn't.
   - New `quickViewAssignmentId` state. This component's top-level `return` was a bare
     `<Card>...</Card>` (no fragment), so it had to be changed to `<>...</>`-wrapped to add the
     `<AssignmentQuickViewDialog>` as a sibling after `</Card>`.

**Verified live in the browser** (not just lint/build): confirmed each de-linked identifier
column now renders as plain, uncolored text with the Eye icon still functioning; confirmed the
previously-broken Invoices→Timesheet link now opens a popup showing the correct timesheet, and
that popup's "View Full Timesheet" button correctly navigates to `/timesheets/10` (a real
numeric id, not a 404); confirmed the Timesheets list's Assignment popup and the Daily Time
Logs list's Assignment popup both open with correct data (including a DETOUR-type assignment,
to confirm the blockType icon mapping and that only top-level blocks are shown, not the
detour's material/labour children).

### 8d. Full file list for this section

**New files:**
- `src/app/Components/timesheets/TimesheetQuickViewDialog.jsx`
- `src/app/Components/assignments/AssignmentQuickViewDialog.jsx`

**Changed:**
- `src/app/Components/vehicles/VehicleList.jsx`
- `src/app/Components/operators/OperatorList.jsx`
- `src/app/Components/clients/ClientList.jsx`
- `src/app/Components/projects/ProjectList.jsx`
- `src/app/Components/assignments/AssignmentList.jsx`
- `src/app/Components/invoices/InvoiceList.jsx`
- `src/app/Components/timesheets/TimesheetTable.jsx`
- `src/app/Components/time-logs/TimeLogList.jsx`
- `src/app/api/invoices/route.js` (the broken-link fix)
- `src/app/lib/services/timesheet-service.js` (structured `assignments` array)
- `src/app/api/time-logs/route.js` (expose `assignment.id`)

No schema changes in this section — every field needed (`invoices.timesheetId`,
`assignments.id`) already existed; this was purely a query/response-shaping and UI change.

### 8e. Follow-up (`v2.13.1`): expanded the two quick-view popups to match their full pages

Request: "make that popup, little more detail, in fact like that full page." Both dialogs were
widened (`sm:max-w-2xl lg:max-w-3xl max-h-[90vh]`, up from `sm:max-w-lg max-h-[85vh]`) and given
substantially more of what their full detail pages show — everything except edit actions,
status-change controls, and the Activity Log tab, which stay reachable only via the existing
"View Full ⟶" footer button.

- **`TimesheetQuickViewDialog.jsx`**: added a "Line Items" table below the existing summary,
  one row per raw `timesheet_lines` record returned by `/api/timesheets/[id]` (via
  `fetchTimesheetLines()` in `timesheet-helpers.js`, which already joins in `vehicleCode`,
  `modelName`, `operatorName`, `materialName`, `labourTypeName`, `detourTemplateName` — no new
  query needed). Columns: Date, Type (blockType badge), Resource (a new `lineResourceLabel(line)`
  helper picks the right joined name per blockType, with the riding operator's name shown as a
  small sub-line under a VEHICLE row's resource cell), Regular/OT/Holiday hours (or Quantity for
  MATERIAL/LABOUR), and Amount — with a small amber "billed Xh" sub-label under Amount on any
  VEHICLE line whose `billedHours` diverges from `totalHours` by more than 0.001 (reusing the
  v2.12.0 Actual-vs-Billed-Hours `billedHours` column/feature, gate condition copied from
  `TimesheetDetail.jsx`'s own divergence check).
  **Deliberately not replicated**: `TimesheetDetail.jsx`'s own line table does two extra passes
  before rendering — pairing an OPERATOR line into its matching VEHICLE row's own line (so a
  riding operator's hours don't get a separate row), and grouping a DETOUR block's child lines
  into one summarized parent row. Both are business logic built specifically for the PDF-export
  layout's row count/format, not needed for a read-only glance at the data — the quick-view table
  intentionally shows one row per raw line instead, which is simpler and cannot drift out of sync
  with any future PDF-layout change.
- **`AssignmentQuickViewDialog.jsx`**: each block's card gained the fields the full page's Blocks
  tab shows that the original quick-view summary skipped: `quantity` for MATERIAL/LABOUR blocks,
  a per-block "Auto Time Logs: Enabled/Disabled" line + "Planned OT: N hrs/day" when enabled, a
  billing-cycle-override badge when `block.billingCycle` differs from the assignment's own, and —
  for DETOUR blocks — the nested `detourChildren` resource slots (each shown as "Slot #N (TYPE):
  resource", reusing the `detourChildren` array `/api/assignments/[id]` already returns per
  top-level DETOUR block). Also added an **Attachments** section below the blocks list, reusing
  the existing `FileList` component (`src/app/Components/common/Overview.jsx`) unchanged — the
  exact same list/download-link UI the full assignment page's Attachments tab already renders,
  fed from the `attachments` array the API route already returns.

No API or schema changes — both `/api/timesheets/[id]` and `/api/assignments/[id]` already
returned every field the expanded dialogs use; this was purely a frontend rendering change in
the two dialog components.

**Verified live in the browser**: Invoices list → Timesheet popup on a real multi-line timesheet
(TS-01010, 60 lines) shows the full line-items table scrolling correctly inside the dialog's
fixed-header/footer layout, with correct per-line dates/types/resources/hours/amounts. Timesheets
list → Assignment popup on ASG-1019 (a MATERIAL block + a LABOUR block, no vehicle) correctly
shows both blocks' quantity, Auto Time Logs status, and Planned OT per block.

**Files changed**: `src/app/Components/timesheets/TimesheetQuickViewDialog.jsx`,
`src/app/Components/assignments/AssignmentQuickViewDialog.jsx` — no other files.

### 8f. Follow-up (`v2.13.2`): same de-linking treatment on the Timesheet detail page itself

Request: "in the timesheet view page, remove hyperlink of vehicle, operator, etc etc." This is
the full Timesheet detail page (`src/app/Components/timesheets/TimesheetDetail.jsx`, rendered at
`/timesheets/[id]`), not a list page or a quick-view popup — its own "Timesheet Lines" table had
3 more resource hyperlinks that section 8a's sweep didn't touch (that sweep only covered the 5
list pages). Same treatment as 8a (remove both the `<Link>` and its `text-primary hover:underline`
color, not just the link):
- Resource column, VEHICLE rows: vehicle code (`line.vehicle.vehicleCode`) — was linked to
  `/vehicles/${line.vehicle.id}`.
- Resource column, OPERATOR-blockType rows: operator name — was linked to
  `/operators/${line.operator.id}`.
- Operator column, VEHICLE rows with a riding operator: operator name — separately linked to
  `/operators/${line.operator.id}` (this is a different cell than the one above — a VEHICLE row
  shows the vehicle in Resource and, if `withOperator`, that operator in its own Operator column).

All three became plain `<span>`s. MATERIAL/LABOUR resource cells were already plain text (no
link existed there to begin with). The page's one remaining `Link` import usage is the
back-arrow icon button in the header (`<Link href="/timesheets">`) — pure navigation, not a
resource identifier, left unchanged. Verified live on `/timesheets/10`: "VEH-1004" and "Rajesh
Sharma" both render as plain, uncolored, non-underlined text.

**Files changed**: `src/app/Components/timesheets/TimesheetDetail.jsx` only.

### 8g. Follow-up (`v2.13.3`): Dashboard's "Approved Timesheets" links → same quick-view popup

Request: "in dashioard, approved timesheet, hyperlink, timesheet, make it popup." The Dashboard
(`src/app/(protected)/page.jsx`, served at `/`) has an "Approved Timesheets (Pending Invoicing)"
card, `src/app/Components/dashboard/ApprovedUninvoicedTimesheets.jsx`, listing every APPROVED,
not-yet-invoiced timesheet. It had 4 links all pointing at `` `/timesheets/${ts.timesheetCode}` ``
(mobile card's timesheet-code link + its "View" link, desktop table's code cell + its "View"
action button) — **the exact same broken-link shape root-caused and fixed for the Invoices list
in section 8b**: the timesheet detail route does `parseInt(params.id)`, so a code string like
`"TS-01013"` always resolves to `NaN` and 404s. This dashboard card was an untouched instance of
the same bug, not previously found.

Fix: added `useState` + `TimesheetQuickViewDialog` (the same reusable component from 8c/8d,
unchanged) to this component. All 4 links became `<button onClick={() =>
setQuickViewTimesheetId(ts.id)}>` (the row already carries `ts.id` — it's used unchanged by the
adjacent "Create Invoice" link, `/invoices/new?timesheetId=${ts.id}`), keeping their existing
styling (`text-primary hover:underline` for the code, ghost `Button` for "View"). The dialog
renders once at the component root, requiring the component's top-level `return` to become
`<>...</>`-wrapped (it was a bare `<Card>` before). The "Create Invoice" link was deliberately
left untouched — it navigates to a different page (invoice creation), not a timesheet view, so
converting it to a popup wouldn't make sense.

**Verified live in the browser**: on the Dashboard, clicking "TS-01013" opened the popup showing
that timesheet's correct summary and full 28-row line-items table — confirming the fix both
converts the link to a popup and, as a side effect, fixes a link that would previously have
404'd.

**Files changed**: `src/app/Components/dashboard/ApprovedUninvoicedTimesheets.jsx` only.

### 8h. Follow-up (`v2.13.4`): same treatment for Dashboard's "Assignment Ending This Week" card

Follow-up question/request: "in dashboard, Assignment ending this week, is there any hyperlink?"
→ yes, then "yes" to converting it. `src/app/Components/dashboard/AssignmentsEndingSoon.jsx` had
3 Assignment links (mobile card's code link, desktop table's code cell, desktop table's "View"
action), all pointing at `` `/assignments/${a.id}` ``. **Important difference from 8g**: unlike
the Dashboard's Timesheet links, these already used the correct numeric `a.id`, not a code
string — so there was no broken-link bug here, purely a UX request to match the popup pattern
already applied elsewhere.

Same mechanical change as 8g: added `useState` + the existing `AssignmentQuickViewDialog`
(unchanged, from 8c/8d), converted the 3 links to buttons calling
`setQuickViewAssignmentId(a.id)`, wrapped the component's top-level `return` in a fragment, and
rendered the dialog once at the root. The card's "View All" button (→ `/assignments`, the list
page — not a per-record link) was left untouched.

No live assignment in the current dev dataset happened to fall within the next-7-days window at
verification time (card showed "0 Assignments"), so this one wasn't click-verified live the way
the others were — the wiring is mechanically identical to the just-verified 8g pattern and reuses
the already-extensively-tested `AssignmentQuickViewDialog` component unchanged, so risk is low,
but flagging this as the one exception to "verified live" in this session's UI work.

**Files changed**: `src/app/Components/dashboard/AssignmentsEndingSoon.jsx` only.
