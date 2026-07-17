# Project Report — Changes (2026-07-17)

This documents changes made to the **Project Report** so the same changes can be
replicated in another instance of this codebase.

Files touched:
- `src/app/api/reports/project/route.js`
- `src/app/(protected)/reports/project/page.jsx`

## What changed (behavior)

1. **Project selector now supports "All Projects"**, not just a single project.
   - Customer dropdown still filters the Project dropdown's options (unchanged).
   - The Project dropdown now has an `All Projects` item at the top, in addition to
     individual projects. Selecting it reports on every project matching the current
     customer filter (or truly all projects if customer is also "All Customers").
   - Selecting a specific project behaves exactly as before (single-project report).

2. **API contract changed** (`GET /api/reports/project`):
   - `projectId` now also accepts the literal string `"all"`.
   - New optional query param `customerId` — only read when `projectId=all`, to scope
     which projects are included (omitted or `"all"` = no customer scoping).
   - Response shape changed from a flat single-project object to:
     ```json
     {
       "mode": "single" | "all",
       "projects": [
         { "project": {...}, "assignments": [...], "timesheets": [...], "invoices": [...], "expenses": [...], "summary": {...} },
         ...
       ],
       "grandSummary": { "totalProjects": 0, "totalAssignments": 0, "totalTimesheets": 0, "totalInvoiced": 0, "totalExpenses": 0, "totalActualHours": 0, "totalEstimatedCost": 0 }
     }
     ```
     Even in `single` mode, `projects` is an array (with 0 or 1 entries) for a
     uniform frontend contract. 404 is still returned only for the single-project,
     not-found case; `all` mode with zero matching projects returns `200` with an
     empty `projects` array.

3. **Expenses section is now conditional.** If a project has zero expenses, the
   Expenses table/section is not rendered at all (previously it always rendered an
   empty "No expenses found" table). Other sections (Assignments/Timesheets/Invoices)
   still render with an empty-state row when empty — only Expenses is hidden.

4. **Assignments show more operational detail**, sourced from `daily_time_logs`
   (the resource-level actuals table — see `CLAUDE.md` §5.3/5.6):
   - Per assignment: `billingCycle`, `isInternal` badge, and an **Actual Hours**
     column (`Nd · X.Xh reg +Y.Yh OT`, or "No logs yet") derived from
     `SUM/COUNT(DISTINCT date)` over `daily_time_logs` grouped by `assignmentId`.
   - Per resource block (vehicle/operator/material/labour), when expanded: billing
     cycle, block `status`, and — when DTLs exist — actual days worked, actual hours
     (or delivered quantity for material/labour), OT hours, and an estimated cost
     (`SUM(workedHours * rateSnapshot)` for hour-based blocks, `SUM(quantity *
     rateSnapshot)` for quantity-based blocks), all computed from `daily_time_logs`
     grouped by `assignmentBlockId`.
   - Fixed a pre-existing gap where `billingCycle` was queried from
     `assignment_blocks` but never actually returned for vehicle/operator resources.

5. **Timesheets show more detail**, sourced from `timesheet_lines` and
   `timesheet_assignments`:
   - Per timesheet: linked assignment codes (via `timesheet_assignments`), line
     count, and Regular/Overtime/Holiday/Total hours + total calculated amount
     (aggregated from `timesheet_lines` grouped by `timesheetId`). Previously the
     timesheet table only showed code/period/status/generated date with no
     hours or amounts at all.

6. **New summary metrics**: each project's `summary` (and the combined
   `grandSummary` in "all projects" mode) now includes `totalActualHours` and
   `totalEstimatedCost`, computed by aggregating `daily_time_logs` for the
   project/selection. These give an at-a-glance operational-cost read that wasn't
   available before (previously the report only surfaced planned/invoiced figures,
   not what was actually logged/worked).

7. **"All Projects" mode produces ONE combined report, not separate per-project
   sections.** When exactly one project is in scope, the page looks and behaves
   exactly as before (project overview card + its own Assignments/Timesheets/
   Invoices/Expenses tables). When more than one project is in scope:
   - A "Projects Included" card replaces the single-project overview card — it
     lists every project in scope (code + name) and the customer(s) involved.
   - All assignments/timesheets/invoices/expenses from every included project are
     **merged into single tables**, each row tagged with a small `Project` column
     (project code, with the full name as a tooltip), and sorted chronologically
     across the whole set (assignments by start date ascending; timesheets/
     invoices/expenses by date descending) — not grouped/stacked by project.
   - The summary tiles above the tables show the combined totals across all
     included projects (via `grandSummary` from the API), not per-project totals.
   - This was a deliberate revision from an earlier version of this feature that
     stacked a full separate report per project — that made "All Projects" read as
     N separate reports concatenated, not one combined review. Do not reintroduce
     per-project stacking.

## Implementation notes for re-applying elsewhere

- Backend: the single-project query logic was refactored into a `buildProjectReport(pid, startDate, endDate)`
  helper that the route calls once per project ID (one ID in `single` mode, N IDs in
  `all` mode — resolved via `SELECT p.id FROM projects WHERE ... customerId = ?`
  when `projectId=all`). All per-project queries were **batched** (one query per
  project for blocks, one for DTL-by-block, one for DTL-by-assignment, one for
  timesheet lines, one for timesheet↔assignment links) rather than looped per
  assignment/timesheet, to avoid N+1 query blowup — this matters more now since
  "all projects" mode can invoke `buildProjectReport` many times in one request.
  The API still returns a `projects` array (one entry per project, each with its
  own `assignments`/`timesheets`/`invoices`/`expenses`/`summary`) plus a
  `grandSummary` — the **merging into one combined report happens entirely on the
  frontend**, not the API.
- Frontend: a single `ReportBody` component renders the Assignments/Timesheets/
  Invoices/Expenses `SectionCard`s and takes a `showProject` flag. In single-project
  mode it's called once with that project's raw arrays and `showProject={false}`
  (no Project column). In multi-project mode, the page flattens all projects'
  arrays with `Array.prototype.flatMap`, tags each row with `projectCode`/
  `projectName` (see `withProjectTag`), sorts the combined arrays, and calls
  `ReportBody` **once** with `showProject={true}` and `summary={grandSummary}`.
  `AssignmentRow` also takes `showProject` to render/hide its Project cell and
  adjust the expanded-row `colSpan` accordingly. `ProjectOverviewCard` (single) vs
  `ProjectsIncludedCard` (multi) are two separate small components swapped at the
  top of the page based on `projects.length`.
- No new DB columns/migrations were needed — all additions read existing columns
  (`daily_time_logs`, `timesheet_lines`, `timesheet_assignments`, plus a few
  already-existing columns on `assignments`/`assignment_blocks`/`projects` that
  weren't previously selected).
- **PDF/Excel export now contains full detail, not just the summary metrics.**
  The original export only ever wrote a "Metric/Value" summary table — it did not
  include the actual assignment/timesheet/invoice/expense rows shown on screen,
  which made the export effectively useless for review purposes. This was fixed
  by adding two new generic utilities to `src/app/lib/export-utils.js`:
  - `generateMultiTableReportPDF(title, sections, filename)` — one jsPDF doc with
    a heading + `autoTable()` per section, chained via `doc.lastAutoTable.finalY`
    (same idiom already used in `src/app/lib/timesheet-pdf.js`), landscape A4,
    page-break-aware between sections. Sections with zero rows are skipped.
  - `generateMultiSheetReportExcel(title, sections, filename)` — one XLSX workbook
    with **one sheet per section** (via repeated `XLSX.utils.book_append_sheet`),
    sheet names de-duplicated/truncated to the 31-char XLSX sheet-name limit.
  - Both take the same `sections` shape: `[{ heading, headers, rows }, ...]`.
  - The original single-table `generateReportPDF`/`generateReportExcel` were left
    unchanged (other report pages still use them) — these are additive exports.
  - `project/page.jsx` now has a `buildExportSections({ projects, grandSummary,
    combined, currencySymbol })` helper that builds **Summary, Assignments,
    Resources, Timesheets, Invoices, Expenses** sections from the same data the
    on-screen tables use (single-project raw arrays, or the flattened/sorted
    `combined` arrays with a Project column when multiple projects are in scope).
    The `Resources` section is new to the export only — it flattens every
    vehicle/operator/material/labour/detour block across all assignments (one row
    each) with billing cycle, status, planned qty, actual days/hours/qty, OT
    hours, and estimated cost, since that per-resource detail is only visible in
    the UI by expanding each assignment row.

---

# Assignment Report — Bug Fix (2026-07-17)

Unrelated to the Project Report work above — found while testing it.

File touched: `src/app/(protected)/reports/assignments/page.jsx`

**Bug**: `handleExportPDF`/`handleExportExcel` crashed with `TypeError: Cannot
read properties of null (reading 'companyName')` whenever the assignment list
included an **internal assignment** (`isInternal = true`, so `customer` is
`null`). The export column formatter did `(v) => v.companyName` with no
null-check, unlike the adjacent `project` column which already did `v?.name`.

**Fix**: changed both occurrences (PDF handler ~line 76, Excel handler ~line 96)
from `format: (v) => v.companyName` to `format: (v) => v?.companyName || "-"`.
No other changes — this report's export still uses the original single-table
`generateReportPDF`/`generateReportExcel` utilities, unaffected by the
multi-table export work above.

---

# Operator Overtime Summary → Operator Report (2026-07-17)

**"Operator Overtime Summary" was replaced in place with a new "Operator
Report"** — same URL/route (`/reports/operator-overtime` and
`/api/reports/operator-overtime`), completely different report. Do not treat
this as an addition alongside the old report; the old report no longer exists.

Files touched:
- `src/app/api/reports/operator-overtime/route.js` — rewritten
- `src/app/(protected)/reports/operator-overtime/page.jsx` — rewritten
- `src/app/(protected)/reports/page.jsx` — index entry title/description updated
  (title: "Operator Report", description: "Operator hours, OT and holiday
  breakdown by project and customer for a period"); `href`/`icon`/`category`
  unchanged.

## Why

The old report only listed, per operator, a flat total-hours/OT-hours/weekend-
days/holiday-days summary for a date range — it didn't say *where* that time
was spent. The user wanted: pick a period, then pick one operator, and see
which project(s)/customer(s) that operator worked on in that period, whether
each was internal or customer work, and the hours (regular/OT/holiday)
per assignment — i.e. an operational review of one operator's period, not just
an OT total.

## New behavior

- **Filters, in this order**: From Date / To Date (period) first, then an
  **Operator** dropdown (required, sourced from `/api/operators`, no "All"
  option — the report is always for exactly one operator). Nothing renders
  until an operator is selected. Defaults to the current month, matching the
  other date-range reports in this codebase.
- **Operator overview card**: code, name, status, nationality, license type,
  hourly rate, and the selected period.
- **Summary tiles**: Days Worked, Assignments, Projects, Regular Hours,
  OT/Holiday Hours, Estimated Cost (`workedHours × operator.hourlyRate`).
- **Assignments Worked table** — one row per assignment the operator logged
  time against in the period: assignment code, project (or an "Internal" badge
  when the assignment has no project), customer, work type ("With Vehicle" vs
  "Operator Only", derived from `daily_time_logs.blockType`), vehicle code(s)
  driven, assignment status, first/last date worked, days worked, and
  Regular/OT/Holiday hours + estimated cost for that assignment specifically.
- PDF/Excel export uses the same `generateMultiTableReportPDF`/
  `generateMultiSheetReportExcel` utilities added for the Project Report
  (Summary + Assignments sections) — not the old single-table export.

## Implementation notes for re-applying elsewhere

- API (`GET /api/reports/operator-overtime`): now takes `operatorId`
  (**required**, 400 if missing, 404 if the operator doesn't exist),
  `dateFrom`/`dateTo` (optional, default current month, same date-string
  normalization as the old route). No more `page`/`perPage` — the response is
  scoped to one operator, not a paginated list of operators.
- Response shape:
  ```json
  {
    "operator": { "id": 0, "operatorCode": "", "name": "", "status": "", "baseRateType": "", "hourlyRate": 0, "nationality": null, "licenseType": null },
    "period": { "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD" },
    "summary": { "daysWorked": 0, "totalAssignments": 0, "totalProjects": 0, "regularHours": 0, "overtimeHours": 0, "holidayHours": 0, "workedHours": 0, "estimatedCost": 0 },
    "assignments": [ { "assignmentId": 0, "assignmentCode": "", "isInternal": false, "status": "", "billingCycle": "", "project": {"id":0,"projectCode":"","name":""} , "customer": {"id":0,"companyName":""} , "blockTypes": ["VEHICLE"], "vehicleCodes": ["VEH-001"], "firstDate": "", "lastDate": "", "daysWorked": 0, "regularHours": 0, "overtimeHours": 0, "holidayHours": 0, "workedHours": 0, "estimatedCost": 0 } ]
  }
  ```
  `project`/`customer` are `null` for internal assignments (assignments with
  `isInternal = 1` have no `projectId`/`customerId`, confirmed against seed
  data).
- The per-assignment breakdown is **one query, grouped by `assignmentId`**
  (`GROUP BY dtl.assignmentId, ...`, joining `assignments`/`projects`/
  `customers`/`vehicles`), using `GROUP_CONCAT(DISTINCT ...)` for `blockType`
  and `vehicleCode` since a single assignment can span multiple block types or
  (rarely) multiple vehicles over the period.
- The period-level `summary` is a **separate** aggregate query (`COUNT(DISTINCT
  dtl.date)` etc. across all of the operator's DTLs in range) rather than
  summed from the per-assignment rows — summing per-assignment `daysWorked`
  would double-count any date where the operator has DTLs against more than
  one assignment.
- Deliberately does **not** reuse the old route's custom weekend/holiday/OT
  recompute logic (which re-derived regular/OT/holiday hours from
  `company_settings`/`project.overtimeStartsAfter` at report time). Instead it
  just sums `daily_time_logs.regularHours`/`overtimeHours`/`holidayHours`
  directly — those columns are already computed correctly at DTL-generation
  time (`CLAUDE.md` §5.6) and this matches the aggregation pattern already used
  by the Project Report's `buildProjectReport()`. Keep this consistent if this
  report is touched again — don't reintroduce a second OT-calculation code
  path.
- `hourlyRate`/`baseRateType` come straight from the `operators` table;
  `baseRateType` is currently always `"HOURLY"` in this codebase (enforced by a
  Zod literal in `/api/operators`), so `estimatedCost = workedHours ×
  hourlyRate` is safe without branching on rate type — revisit if a
  daily/fixed rate type is ever added to operators.

---

# Date filters: cleared date = "all data", across all reports (2026-07-17)

**Rule going forward**: on every report with a From/To date filter, clearing
the date (or never touching it) must mean "no date restriction — all data",
never a silent default like "current month" or "today". A cleared filter that
secretly still filters is worse than no filter, since the user has no visual
indicator it's still narrowing the result set.

## Audit result

Audited every report under `src/app/(protected)/reports/*/page.jsx` +
`src/app/api/reports/*/route.js` for this. Most were already correct — date
state defaulted to `undefined` and the API only added a `WHERE date >= /<= `
clause `if (dateFrom)`/`if (dateTo)` were present. Three were not:

| Report | Files | Problem |
|---|---|---|
| Operator Report (`operator-overtime`) | `src/app/(protected)/reports/operator-overtime/page.jsx`, `src/app/api/reports/operator-overtime/route.js` | Page defaulted `dateFrom`/`dateTo` to `startOfMonth`/`endOfMonth`; `clearFilters` reset back to current month instead of `undefined`. API substituted `startOfMonth(new Date())`/`endOfMonth(new Date())` whenever the params were missing, so the date clause was **always** applied even with "no filter" intent. |
| Operator Utilization | `src/app/(protected)/reports/operator-utilization/page.jsx`, `src/app/api/reports/operator-utilization/route.js` | Same current-month-default pattern, both layers. |
| Vehicle Utilization | `src/app/(protected)/reports/vehicle-utilization/page.jsx`, `src/app/api/reports/vehicle-utilization/route.js` | Same current-month-default pattern, both layers. |

Fixed all three the same way:
- Frontend: `useState(startOfMonth(new Date()))`/`useState(endOfMonth(new Date()))` → `useState(undefined)`; `clearFilters()` resets to `undefined` instead of current month; removed the now-unused `startOfMonth`/`endOfMonth` imports from `date-fns`.
- Backend: replaced the `dateFrom ? ... : formatDate(startOfMonth(...))` fallback with a conditionally-built `WHERE` clause (`if (rawFrom) { dateWhere += " AND date >= ?"; ... }`, same pattern already used correctly in `project/route.js`) — a missing bound is simply not filtered on, not substituted.

## Reports that needed a semantic decision, not just a mechanical fix

Two reports compute a value that's only meaningful **relative to a period
length**, so "clear = all data" doesn't reduce to "drop the WHERE clause" the
way it does for a plain records list. Both were resolved with the user
in-session rather than guessed:

- **Vehicle Availability** (`src/app/(protected)/reports/vehicle-availability/`,
  `src/app/api/reports/vehicle-availability/route.js`) — this is a point-in-time
  "is this vehicle free" overlap check, not a range aggregate. **Decision: left
  unchanged** — it still defaults to "today" when cleared, on both the page
  (`useState(new Date())`) and the API (`todayStr` fallback). Do not "fix" this
  to match the other reports; an availability check with no reference date has
  no coherent meaning.
- **Operator Utilization** and **Vehicle Utilization** — `utilizationPercent =
  assignedDays ÷ periodDays × 100` needs a period length as the denominator.
  **Decision: when the date filter is cleared, compute `periodDays` from the
  actual span of that operator's/vehicle's own logged data** (`MIN(date)` to
  `MAX(date)` in `daily_time_logs`, from an otherwise-unfiltered query),
  instead of dropping the % entirely. Implementation detail: the DTL aggregate
  query now also selects `MIN(date) as firstDate, MAX(date) as lastDate`; the
  per-row `periodDays` calc uses `rawDateFrom || firstDate` and `rawDateTo ||
  lastDate` as the effective bounds, so a **partially** cleared filter (e.g.
  From set, To cleared) also resolves sensibly ("from the given date up to
  this operator's last logged date") rather than only handling the
  fully-cleared case. If both bounds and the operator/vehicle has no DTL rows
  at all, `periodDays` is `0` and `utilizationPercent` reports `"0.00"`.
