# RentERP — Complete Codebase Analysis

> Generated: 2026-06-29  
> Purpose: Full technical reference for development, debugging, and improvement planning.

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [Tech Stack & Dependencies](#2-tech-stack--dependencies)
3. [Project Structure](#3-project-structure)
4. [Database Layer](#4-database-layer)
5. [Authentication & Authorization](#5-authentication--authorization)
6. [Permissions System](#6-permissions-system)
7. [Core Data Pipeline](#7-core-data-pipeline)
8. [Assignment System](#8-assignment-system)
9. [Deployment Block Architecture](#9-deployment-block-architecture)
10. [Daily Time Logs (DTL)](#10-daily-time-logs-dtl)
11. [Timesheet System](#11-timesheet-system)
12. [Invoice System](#12-invoice-system)
13. [Detour Services](#13-detour-services)
14. [Reports](#14-reports)
15. [Dashboard & KPIs](#15-dashboard--kpis)
16. [Cron & Background Jobs](#16-cron--background-jobs)
17. [Key Library Utilities](#17-key-library-utilities)
18. [Sequential Code Generation](#18-sequential-code-generation)
19. [File Storage & Uploads](#19-file-storage--uploads)
20. [Email System](#20-email-system)
21. [PDF Generation](#21-pdf-generation)
22. [Availability & Conflict Detection](#22-availability--conflict-detection)
23. [Frontend Architecture](#23-frontend-architecture)
24. [Pages & Routes](#24-pages--routes)
25. [Components Catalog](#25-components-catalog)
26. [State Management](#26-state-management)
27. [Settings & Configuration](#27-settings--configuration)
28. [Master Data / Config Masters](#28-master-data--config-masters)
29. [Audit & Activity Logging](#29-audit--activity-logging)
30. [Security](#30-security)
31. [Multi-Tenant Architecture](#31-multi-tenant-architecture)
32. [Complete API Catalog](#32-complete-api-catalog)
33. [Database Schema (Inferred)](#33-database-schema-inferred)
34. [Known Issues & Improvement Areas](#34-known-issues--improvement-areas)

---

## 1. System Overview

**RentERP** is a heavy-equipment and traffic-management rental operations platform built for companies that deploy vehicles, operators, materials, and labour on project-based assignments. The system manages the full lifecycle from resource deployment through billing.

**Core workflow:**
```
Assignment → Deployment Blocks → Daily Time Logs (DTL) → Timesheet → Invoice → Payment
```

**Target industries:** Traffic management (detour services), heavy equipment rental, labour supply.

**Key capabilities:**
- Multi-resource assignment scheduling with conflict detection
- Automated daily time log generation via cron
- Timesheet aggregation with overtime/holiday calculation
- Invoice generation with VAT, adjustments, and PDF output
- Expiry tracking for vehicles and operators
- Role-based access control with module-level permissions
- Multi-tenant branding support
- Detour service bundle billing

---

## 2. Tech Stack & Dependencies

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 15 (App Router) |
| Runtime | Node.js |
| Database | MySQL 8 via `mysql2` |
| Auth | JWT (jose library), httpOnly cookies |
| ORM/DB Access | Raw SQL via `dbTenant()` — Prisma exists only in `availability.js`, do NOT expand |
| UI Components | shadcn/ui style (37 primitives in `/ui/`) |
| CSS | Tailwind CSS 3 with dark mode |
| Forms | React Hook Form + Zod validation |
| Server State | TanStack React Query v5 |
| Global State | Zustand v5 |
| PDF | jsPDF + jspdf-autotable |
| Excel Export | xlsx |
| Date Handling | date-fns v4 + moment (legacy, prefer date-fns) |
| Email | nodemailer with AES-256-GCM encrypted SMTP passwords |
| Calendar | react-big-calendar |
| Animation | framer-motion |
| Testing | vitest (unit), Playwright (E2E) |
| Cron Daemon | Separate Node.js service in `RENT_CRON/` |

**Key Scripts:**
```
npm run dev          → next dev --turbopack
npm run build        → next build
npm test             → vitest + playwright
npm run test:unit    → vitest run
npm run test:e2e     → playwright test
```

---

## 3. Project Structure

```
/
├── src/
│   ├── app/
│   │   ├── (protected)/          ← Authenticated pages (18 modules)
│   │   │   ├── assignments/
│   │   │   ├── audit-logs/
│   │   │   ├── customers/
│   │   │   ├── detour-services/
│   │   │   ├── expenses/
│   │   │   ├── invoices/
│   │   │   ├── labours/
│   │   │   ├── maintenance/
│   │   │   ├── materials/
│   │   │   ├── operators/
│   │   │   ├── profile/
│   │   │   ├── projects/
│   │   │   ├── reports/
│   │   │   ├── settings/
│   │   │   ├── time-logs/
│   │   │   ├── timesheets/
│   │   │   ├── users/
│   │   │   └── vehicles/
│   │   ├── (public)/             ← Unauthenticated pages
│   │   │   ├── login/
│   │   │   ├── forgot/
│   │   │   └── reset-password/
│   │   ├── api/                  ← ~140 API routes
│   │   ├── Components/           ← 200+ React components
│   │   │   ├── assignments/
│   │   │   ├── auth/
│   │   │   ├── common/
│   │   │   ├── dashboard/
│   │   │   ├── layout/
│   │   │   ├── providers/
│   │   │   ├── ui/               ← 37 shadcn primitives
│   │   │   └── [module]/         ← per-module components
│   │   ├── lib/                  ← Shared utilities
│   │   │   ├── cron-v2/          ← In-process cron engine
│   │   │   ├── services/         ← Business logic services
│   │   │   └── store/            ← Zustand store
│   │   ├── dashboard/            ← SaaS platform dashboard
│   │   ├── developer-guide/      ← API documentation page
│   │   └── services/             ← Service layer (additional)
│   ├── middleware.js              ← Next.js edge middleware
│   └── templates/emails/         ← HTML email templates
├── RENT_CRON/                    ← Standalone cron daemon
│   ├── index.js
│   ├── db.js
│   └── jobs/
│       ├── timeLogGenerator.js
│       ├── assignmentAutoComplete.js
│       └── expiryEmailReminders.js
├── scripts/                      ← DB migrations, seed scripts
├── scratch/                      ← Dev/debug scripts (not production)
└── usermanual*/                  ← User-facing documentation
```

**Total source files:** ~459 (excluding node_modules, .next, .git)

---

## 4. Database Layer

### Connection (`src/app/lib/db.js`)

- **Driver:** `mysql2/promise` with connection pool
- **Pool config:** 15 max connections, 5 idle limit, 10s idle timeout
- **Dev/prod parity:** Single global `_standalonePool` stored on `global` object to survive Next.js hot-reloads
- **Auto-healing:** Retries once after 200ms on `ECONNRESET`, `PROTOCOL_CONNECTION_LOST`, `ETIMEDOUT`, `EPIPE`, `ER_CLIENT_INTERACTION_TIMEOUT`

### Core Functions

```javascript
// Primary execute (DML + SELECT)
dbTenant(sql, params=[])           → [rows, fields]

// Select helpers
dbTenant.query(sql, params=[])     → [rows]
dbTenant.queryOne(sql, params=[])  → row | null

// Transaction wrapper
withTenantTransaction(async (tx) => {
  await tx.execute(sql, params)
})
// → auto ROLLBACK on throw, COMMIT on success
```

### Config (`src/app/lib/db-config.js`)

Reads from either:
- `DATABASE_URL=mysql://user:pass@host:port/db` (URL format)
- Individual env vars: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`

### Prisma Compatibility Layer

`createDbProxy()` wraps raw MySQL with a Prisma-like API for legacy code in `availability.js`. **Do not expand Prisma usage** — all new code uses `dbTenant` directly.

### Rules

- Always use `withTenantTransaction()` for multi-step writes
- Never use `dbQuery` (Prisma) in new code
- All new table columns must have `DEFAULT` values so existing rows remain valid
- Use `ON DELETE SET NULL` for optional FK references; `ON DELETE CASCADE` only when children have no meaning without parent

---

## 5. Authentication & Authorization

### Session Mechanism (`src/app/lib/auth.js`, `src/app/lib/jwt.js`)

- **Token:** JWT (HMAC HS256) signed with `JWT_SECRET` (min 32 chars)
- **Storage:** httpOnly, secure (prod only), sameSite=strict cookie named `"session"`
- **Expiry:** 24 hours
- **Library:** `jose`

### Auth Functions

```javascript
setSession(payload)    // Sign + set cookie
clearSession()         // Delete cookie
getSession()           // Read cookie → verify JWT → return payload
verifySession()        // getSession() + role validation → session | null
```

### API Key Auth

Falls back to `x-api-key` header if no session cookie. Validates via `validateApiKey()` in `src/app/lib/api-auth.js`. Returns a scoped session object: `{ role: "API", isApi: true, apiKeyScopes: [...] }`.

### Middleware (`src/middleware.js`)

Edge middleware runs on all requests to verify session presence before page load.

### Login Flow (`/api/auth/login`)

1. Rate-limit check per IP+email
2. User lookup in DB
3. Bcrypt password comparison
4. Check lockout status (configurable via security settings)
5. Set JWT session cookie on success
6. Audit log on success/failure

---

## 6. Permissions System

### Permission Check (`src/app/lib/permissions.js`)

```javascript
verifySessionPermission(session, "Module", "Action")
// → true | false
```

- Super Admin bypasses all checks
- Queries `permissions` + `role_permissions` tables
- Falls back to DB role lookup if token roleId is stale
- Action aliasing: "List View" ↔ "View" for backward compatibility

### Defined Modules & Actions (`src/app/lib/permissions-constants.js`)

| Module | Actions |
|--------|---------|
| Settings | VIEW, EDIT |
| Vehicles | VIEW, EDIT, DELETE |
| Operators | VIEW, EDIT, DELETE |
| Assignments | LIST VIEW, CALENDAR VIEW, EDIT, DELETE |
| Timesheets | VIEW, GENERATE, REGENERATE, APPROVE, EDIT, DELETE |
| Daily Time Logs | VIEW, EDIT, DELETE |
| Invoices | VIEW, EDIT, DELETE |
| Reports | VIEW |
| Maintenance | VIEW, EDIT, DELETE |
| Audit Logs | VIEW |
| Users | VIEW, EDIT, DELETE |
| Roles | VIEW, EDIT, DELETE |
| Labours | VIEW, EDIT, DELETE |
| Materials | VIEW, EDIT, DELETE |
| Detour Services | VIEW, ADD, EDIT, DELETE |
| Projects | VIEW, EDIT, DELETE |
| Customers | VIEW, EDIT, DELETE |
| Expenses | VIEW, EDIT, DELETE |

### Built-in Roles

`SUPER_ADMIN`, `ADMIN`, `MANAGER`, `ACCOUNTANT`, `VIEWER`

Admin inherits all non-super-admin permissions. System roles bypass permission matrix entirely.

### Frontend Permission Hook

```javascript
const { can, hasRolePermission, role, isSystem, permissions } = usePermissions()
can("Vehicles", "Edit")  // → boolean
```

Component-level guard: `<PermissionGate module="Vehicles" action="Edit">...</PermissionGate>`

---

## 7. Core Data Pipeline

The canonical pipeline is linear and must be preserved in all enhancements:

```
Assignment (header)
  └── Deployment Blocks (per-resource scheduling periods)
        └── Daily Time Logs (DTL) — one per resource per day
              └── Timesheet Lines (aggregated with amounts)
                    └── Timesheet (grouped by customer/project/period)
                          └── Invoice Items
                                └── Invoice
```

**DTL is the operational truth.** All financial calculations, OT tracking, utilization metrics, and audit trails derive from DTLs. Grouping at timesheet/invoice level is presentation only.

---

## 8. Assignment System

### Data Model (`assignments` table)

| Column | Description |
|--------|-------------|
| `assignmentCode` | Sequential code (ASG-XXXX) |
| `customerId` | FK to customers (nullable for internal) |
| `projectId` | FK to projects (nullable for internal) |
| `isInternal` | Boolean — no customer billing |
| `startDate` / `endDate` | Deployment period |
| `billingCycle` | HOURLY \| DAILY (header default) |
| `status` | DRAFT \| ACTIVE \| COMPLETED |
| `enableAutoTimeLogs` | Master switch for cron DTL generation |

### API Endpoints

| Method | Path | Permission | Description |
|--------|------|-----------|-------------|
| GET | `/api/assignments` | Assignment/List View | Paginated list with blocks |
| POST | `/api/assignments` | Assignment/Edit | Create with blocks + availability check |
| GET | `/api/assignments/[id]` | Assignment/List View | Full detail with nested blocks |
| PUT | `/api/assignments/[id]` | Assignment/Edit | Full update, protected if has DTLs |
| PATCH | `/api/assignments/[id]` | Assignment/Edit | Status-only update |
| DELETE | `/api/assignments/[id]` | Assignment/Delete | Cascade delete blocks + DTLs |
| POST | `/api/assignments/[id]/send` | Assignment/List View | Email to customer |
| GET | `/api/assignments/available-resources` | Session | Busy vehicle/operator sets |
| GET | `/api/assignments/calendar` | Assignment/Calendar View | Gantt-style calendar data |
| POST | `/api/assignments/check-availability` | None | Resource availability detail |
| POST | `/api/assignments/check-conflict` | Session | Quick conflict check |

### Block Splitting (Change/Replace)

When a vehicle or operator is changed mid-assignment:
1. Original block: `endDate` → `changeDate - 1 day`
2. New block created: `startDate = changeDate`, same `endDate`
3. Attachments duplicated to new block
4. Blocks with existing DTLs cannot be directly edited — must use split endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `[id]/blocks/[blockId]/change-operator` | Split block, assign new operator from changeDate |
| POST | `[id]/blocks/[blockId]/replace-vehicle` | Split block, assign new vehicle from replacementDate |
| POST | `[id]/blocks/[blockId]/stop` | Set STOPPED, set endDate=now, delete future auto-DTLs |

---

## 9. Deployment Block Architecture

### `assignment_blocks` Table

| Column | VEHICLE | OPERATOR | MATERIAL | LABOUR | DETOUR |
|--------|---------|---------|---------|-------|--------|
| `blockType` | VEHICLE | OPERATOR | MATERIAL | LABOUR | DETOUR |
| `assignmentId` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `startDate/endDate` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `enableAutoTimeLogs` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `includeWeekendsForAutoLogs` | ✓ | ✓ | — | — | ✓ |
| `status` | ACTIVE/STOPPED | ACTIVE/STOPPED | — | — | — |
| `vehicleId` | ✓ | — | — | — | — |
| `operatorId` | ✓ (optional) | ✓ | — | — | — |
| `withOperator` | ✓ | — | — | — | — |
| `billingCycle` | ✓ | ✓ | — | — | ✓ |
| `plannedOvertimeHours` | ✓ | ✓ | — | — | ✓ |
| `materialId` | — | — | ✓ | — | — |
| `labourTypeId` | — | — | — | ✓ | — |
| `quantity` | — | — | ✓ | ✓ | — |
| `detourTemplateId` | — | — | — | — | ✓ |
| `defaultHours` | — | — | — | — | ✓ |
| `bundleBilling` | — | — | — | — | ✓ |
| `detourBlockId` | — | — | — | — | parent |

### DETOUR Block Relationship

- DETOUR block is a **parent** — it defines the template and configuration
- Child blocks (VEHICLE/OPERATOR/MATERIAL/LABOUR) set `detourBlockId = parentId`
- **Parent block generates no DTL** — children generate their own individual DTLs
- This preserves resource-level detail even in bundle-billed scenarios

---

## 10. Daily Time Logs (DTL)

### `daily_time_logs` Table (Key Columns)

| Column | Description |
|--------|-------------|
| `assignmentBlockId` | FK to assignment_blocks |
| `assignmentId` | FK to assignments |
| `date` | The specific day |
| `blockType` | Mirrors parent block type |
| `vehicleId` / `operatorId` / `materialId` / `labourTypeId` | Resource reference |
| `workedHours` | Total hours (regular + OT) |
| `regularHours` | Hours within standard day |
| `overtimeHours` | Hours beyond standard |
| `holidayHours` | Hours on holidays |
| `quantity` | For MATERIAL/LABOUR blocks |
| `isWeekend` | Boolean |
| `isHoliday` | Boolean |
| `autoGenerated` | True if created by cron |
| `resourceNameSnapshot` | Name at time of log |
| `rateSnapshot` | Rate at time of log |
| `remarks` | Free text |

### DTL Generation Rules (cron & manual)

1. Date must be within block's `startDate`–`endDate`
2. `enableAutoTimeLogs` must be true and block not STOPPED
3. If `includeWeekendsForAutoLogs = false` and day is weekend → skip
4. No existing DTL for `(assignmentBlockId, date)` → create
5. `workedHours = fullDayHours + plannedOvertimeHours`
6. `regularHours` / `overtimeHours` / `holidayHours` set based on day type
7. Snapshots captured: `resourceNameSnapshot`, `rateSnapshot`

### Why Snapshots Matter

Resource names and rates can change. Without snapshots, historical timesheets would show current data, breaking financial reconciliation. Snapshots make DTLs self-contained for audit purposes.

### Manual DTL API

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/time-logs` | Paginated list with filters |
| POST | `/api/time-logs` | Manual DTL creation |
| GET | `/api/time-logs/[id]` | Single log detail |
| PUT | `/api/time-logs/[id]` | Update hours/quantity/remarks |
| DELETE | `/api/time-logs/[id]` | Delete single |
| DELETE | `/api/time-logs` | Bulk delete (`{ ids: [] }`) |

---

## 11. Timesheet System

### Timesheet States

`DRAFT` → `EXPORTED` (PDF downloaded) → `APPROVED` → `INVOICED`

Approval is set via `approvedAt` field. Cannot generate invoice without approval.

### Generation Flow (`POST /api/timesheets/generate`)

```
1. Validate inputs (customerId, periodStart, periodEnd, assignmentIds)
2. Check duplicate protection:
   - Exact match (same period + assignments + approved) → 409
   - Partial overlap → 409 conflict warning
3. Fetch company/project settings (fullDayHours, overtimeStartsAfter)
4. Query daily_time_logs for selected assignments in period
5. Aggregate logs into lines via aggregateLogsIntoLines()
6. Transaction:
   a. reserveSequentialCode() → TS-XXXXX
   b. INSERT timesheets
   c. INSERT timesheet_assignments (many-to-many)
   d. INSERT timesheet_lines
7. Notify customer (if configured)
8. Log activity
```

### Aggregation Logic (`aggregateLogsIntoLines`)

Key behaviors:
- VEHICLE + withOperator=true → creates **two separate lines**: VEHICLE (dry rent) and OPERATOR
- Groups by `blockType-resource-date`
- Applies overtime/holiday multipliers from settings
- MATERIAL/LABOUR: `quantity × costPerUnit` (no hours)
- DAILY billing: uses day count × daily rate
- HOURLY billing: uses workedHours × hourlyRate

### Timesheet Line Structure

Each line maps to one resource for one date:
- `blockType`, resource IDs, `date`
- `regularHours`, `overtimeHours`, `holidayHours`, `totalHours`
- `quantity` (for MATERIAL/LABOUR)
- `amount` (calculated)
- Rate and name snapshots

### API Endpoints

| Method | Path | Permission | Description |
|--------|------|-----------|-------------|
| GET | `/api/timesheets` | Timesheet/View | Paginated list |
| POST | `/api/timesheets/generate` | Timesheet/Generate | Generate from DTLs |
| GET | `/api/timesheets/[id]` | Timesheet/View | Full detail + lines |
| PATCH | `/api/timesheets/[id]` | Varies | Status/approval/notes/view-mode |
| DELETE | `/api/timesheets/[id]` | Timesheet/Delete | Only if not INVOICED/approved |
| POST | `/api/timesheets/[id]/send` | Timesheet/View | Email PDF to customer |
| POST | `/api/timesheets/[id]/regenerate` | Timesheet/Regenerate | Rebuild from current DTLs |
| GET | `/api/timesheets/options` | Session | Filter options (customers/projects in period) |

### View Modes

All grouping is **presentation-only** — DTLs are never modified:
- `DETAILED`: one line per resource per day
- `SUMMARY`: grouped per resource
- `GROUP_BY_VEHICLE_TYPE`, `GROUP_BY_OPERATOR`, `GROUP_BY_DETOUR`, `BUNDLE_SUMMARY`

Internal users see full detail. Customers see grouped/bundle view only.

---

## 12. Invoice System

### Invoice States

`DRAFT` → `SENT` → `PAID` | `CANCELLED`

### Creation Flow (`POST /api/invoices`)

```
1. Fetch timesheet (must exist, non-internal, not yet invoiced)
2. Validate timesheet is approved (approvedAt not null)
3. If custom items provided → use as-is
4. Else auto-aggregate from timesheet_lines:
   - Group by resource (vehicle/operator/material/labour)
   - Handle BUNDLE billing for detour blocks (bundleBilling=true)
   - Apply DAILY vs HOURLY billing logic
   - Apply overtime multipliers
   - Generate itemized line items
5. Calculate subtotal, VAT, adjustments, grand total
6. Transaction:
   a. reserveSequentialCode() → INV-XXXXX (monotonic CAS mode)
   b. INSERT invoices
   c. INSERT invoice_items
   d. UPDATE timesheet status to INVOICED
7. Generate PDF, send email with attachment
8. Log activity
```

### Bundle Billing

When a detour block has `bundleBilling = true`:
- Invoice shows one line: `"2 Lane Detour Service — 7 Days @ AED X/day"`
- Individual DTLs, operator hours, OT tracking all remain intact internally
- Bundle mode only affects what the customer sees on the invoice

### VAT Handling

- Applied if `applyVat = true` and company has VAT configured
- VAT % from `invoice_settings`
- Shown as separate line item; grand total = subtotal + VAT + adjustmentAmount

### API Endpoints

| Method | Path | Permission | Description |
|--------|------|-----------|-------------|
| GET | `/api/invoices` | Invoices/View | All invoices with customer/project joins |
| POST | `/api/invoices` | Invoices/Edit | Create from timesheet |
| GET | `/api/invoices/[id]` | Invoices/View | Full detail + items |
| PUT | `/api/invoices/[id]` | Invoices/Edit | Full update with item replacement |
| PATCH | `/api/invoices/[id]` | Invoices/Edit | Partial update (attachments/adjustments) |
| DELETE | `/api/invoices/[id]` | Invoices/Delete | Delete + unlock timesheet |
| POST | `/api/invoices/[id]/send` | Invoices/View | Email invoice PDF |
| GET | `/api/invoices/preview` | Invoices/View | Preview items before creation |
| POST | `/api/invoices/preview` | Session | Estimated billing preview from date range |

---

## 13. Detour Services

### Template Structure (`detour_service_templates`)

| Column | Description |
|--------|-------------|
| `name` | Template name (e.g., "2 Lane Detour") |
| `vehicleCount` | Number of vehicles required |
| `operatorCount` | Number of operators required |
| `bundleCostEnabled` | Use flat bundle cost instead of per-resource |
| `bundleCostPerDay` | Flat daily cost when bundleCostEnabled |
| `status` | ACTIVE \| INACTIVE |
| `requirements` | Array of materials/labour requirements |

### Requirements (`detour_template_requirements`)

Each requirement specifies:
- `resourceType`: MATERIAL \| LABOUR
- `resourceId`: materialId or labourTypeId
- `quantity`: Amount required

### Assignment Usage

When adding a DETOUR block to an assignment:
1. Select template → get vehicle/operator slot count
2. Manually assign specific vehicles/operators/materials/labour to child blocks
3. Each child block links to parent via `detourBlockId`
4. All children generate individual DTLs

### API Endpoints

| Method | Path | Permission |
|--------|------|-----------|
| GET | `/api/detour-templates` | Detour Services/View |
| POST | `/api/detour-templates` | Detour Services/Add |
| GET | `/api/detour-templates/[id]` | Detour Services/View |
| PUT | `/api/detour-templates/[id]` | Detour Services/Edit |
| DELETE | `/api/detour-templates/[id]` | Detour Services/Delete |

Deletion blocked if template is in use by any assignment blocks (409 with count).

---

## 14. Reports

### Available Reports (16+)

| Report | Endpoint | Primary Filters |
|--------|---------|----------------|
| Daily Time Logs | `/api/reports/daily-time-logs` | Date range, customer, vehicle, blockType |
| Assignments | `/api/reports/assignments` | Date range, customer, status |
| Projects | `/api/reports/project` | Date range, project |
| Timesheets | `/api/reports/timesheets` | Date range, customer, status |
| Invoices | `/api/reports/invoices` | Date range, customer, status |
| VAT Summary | `/api/reports/vat-summary` | Date range |
| Monthly Summary | `/api/reports/monthly-summary` | Year |
| Vehicle Utilization | `/api/reports/vehicle-utilization` | Date range, vehicle |
| Vehicle Availability | `/api/reports/vehicle-availability` | Date range |
| Operator Utilization | `/api/reports/operator-utilization` | Date range, operator |
| Operator Overtime | `/api/reports/operator-overtime` | Date range, operator |
| Material Deployment | `/api/reports/material` | Date range, material |
| Labour Deployment | `/api/reports/labour` | Date range, labour type |
| Detour Services | `/api/reports/detour` | Date range, template |
| Maintenance | `/api/reports/maintenance` | Date range, vehicle, status |
| Expenses | `/api/reports/expenses` | Date range, type, vehicle |

### Export Formats

- **PDF**: `generateReportPDF(title, headers, data, filename)` — jsPDF + autoTable, auto landscape for wide tables
- **Excel**: `generateReportExcel(title, headers, data, filename)` — styled headers, auto column widths

### Aggregation Patterns

All reports aggregate from DTLs with appropriate filters:
```sql
-- Vehicle Report
WHERE blockType = 'VEHICLE' AND vehicleId = ?

-- Operator Report  
WHERE (blockType = 'VEHICLE' AND operatorId = ?) 
   OR (blockType = 'OPERATOR' AND operatorId = ?)

-- Detour Report
WHERE detourBlockId IS NOT NULL

-- OT Report
WHERE overtimeHours > 0
```

---

## 15. Dashboard & KPIs

### Metrics Endpoint (`GET /api/dashboard/metrics`)

Returns in parallel:
- `totalVehicles` — ACTIVE + UNDER_MAINTENANCE + EXPIRED_REGISTRATION
- `availableVehicles` — ACTIVE with no active assignments in next 30 days
- `assignedVehicles` — Count of assignments in current month
- `activeOperators` — ACTIVE with no assignments in next 30 days
- `activeAssignments` — Overlapping today
- `pendingTimesheets` — DRAFT/EXPORTED and not approved

Plus:
- `vehicleUtilization` — Top 10 vehicles by days assigned (next 30 days)
- `assignmentsByProject` — Count grouped by project
- `snapshot` — Per-vehicle current assignment (customer, project, daysRemaining)

### Expiry Alerts (`GET /api/dashboard/expiries`)

Urgency levels: `expired` | `urgent` (0–7 days) | `due-in-7` | `due-in-14` | `due-in-30` | `upcoming`

Types tracked:
- Vehicle registration expiry
- Vehicle document expiries
- Operator license expiry
- Operator document expiries

---

## 16. Cron & Background Jobs

### Architecture

Two cron systems exist:

**1. RENT_CRON** — Standalone daemon (`RENT_CRON/index.js`)
- External Node.js process, communicates with Next.js via HTTP
- Secured with `CRON_SECRET` bearer token
- Calls `/api/settings/cron/sync` to get job configs
- Posts results to `/api/settings/cron/log`
- Default schedule: every minute (`CRON_SCHEDULE` env)

**2. Cron V2 Engine** — In-process (`src/app/lib/cron-v2/`)
- File-based persistence (json files, lock files, run history)
- Timezone-aware scheduling via `Intl.DateTimeFormat`
- Supports missed window catchup, per-job retries
- Multi-tenant capable

### Jobs

#### 1. Daily Time Log Generator (`timeLogGenerator.js`)

For each active assignment overlapping target date:
- Check all blocks: in date range, `enableAutoTimeLogs=true`, not STOPPED, respects weekend setting
- No existing DTL for `(blockId, date)` → create
- Sets `workedHours = fullDayHours + plannedOvertimeHours`
- Captures resource snapshots at creation time
- For MATERIAL/LABOUR: quantity-based DTL (no hours)
- For DETOUR parents: skipped (children handle their own DTLs)
- Returns `{ created, skipped }`

#### 2. Assignment Auto-Complete (`assignmentAutoComplete.js`)

- Finds ACTIVE assignments with `endDate < now`
- Bulk UPDATE status → COMPLETED
- Returns `{ completed, updatedAssignments: [codes] }`

#### 3. Expiry Email Reminders (`expiryEmailReminders.js`)

- Reads `notification_settings` for thresholds and recipients
- Frequency guard: WEEKLY runs only Monday; MONTHLY runs only 1st
- Deduplicates via run-id tracking
- Sends HTML email with urgency-grouped vehicles/operators

### Admin Endpoints (Force Triggers)

| Endpoint | Description |
|---------|-------------|
| `GET /api/admin/generate-time-logs` | Force generate DTLs for date range |
| `GET /api/admin/generate-missing-logs` | Backfill missing DTLs |

---

## 17. Key Library Utilities

### `src/app/lib/date-utils.js`

**Critical:** MySQL DATE columns return local-midnight JavaScript Dates. `.toISOString()` converts to UTC, shifting dates by timezone offset.

```javascript
// CORRECT:
toLocalDateStr(date)      // → "YYYY-MM-DD" using local getFullYear/Month/Date
toLocalMidnight(date)     // → Date at local midnight without UTC shift

// WRONG (timezone bugs):
date.toISOString().slice(0, 10)
```

### `src/app/lib/entity-usage.js`

```javascript
checkEntityUsage(entityType, entityId)
// → { usedIn: string[], counts: {} }
// → throws/returns usage error before deletion
```

Checks all downstream references before allowing deletion. Covers: VEHICLE, OPERATOR, MATERIAL, LABOUR, CUSTOMER, PROJECT, DETOUR_TEMPLATE, all master config entities.

### `src/app/lib/availability.js`

Core availability functions:
```javascript
checkVehicleAvailability(vehicleId, startDate, endDate, includeWeekends, excludeAssignmentId)
// → { available: boolean, conflicts: [{assignmentId, customer, ...}] }

checkMaterialAvailability(materialId, startDate, endDate, requestedQty)
// → { available, totalQuantity, committedQuantity, availableQuantity }

validateAssignmentBlocks(blocks, excludeAssignmentId)
// → throws descriptive error on conflict (includes conflict source context)
```

**Never use simple date range overlap.** Occupied-date validation generates actual deployment dates respecting weekend patterns.

### `src/app/lib/maintenance-utils.js`

Helpers for maintenance record management.

### `src/app/lib/expense-utils.js`

Expense workflow and validation helpers.

### `src/app/lib/customer-schema.js`, `invoice-schema.js`, `project-schema.js`

Zod validation schemas for form/API validation. `invoice-schema.js` also contains `ensureInvoiceColumns()` — a runtime migration checker that adds missing columns.

### `src/app/lib/rate-limit.js`

Per-IP-per-email rate limiting for login attempts. Configurable via security settings.

### `src/app/lib/security-settings.js`

Reads `getTenantSecuritySettings()` — password policy, lockout rules, 2FA config.

### `src/app/lib/tenant-role-integrity.js`

Ensures role-permission integrity when roles are modified.

### `src/app/lib/audit-reader.js`

Reads file-based audit log files with pagination and search.

### `src/app/lib/audit-log-format.js`

Formats audit log entries for display.

---

## 18. Sequential Code Generation

**File:** `src/app/lib/sequential-code.js`  
**Function:** `reserveSequentialCode(tx, config)`

### Two Strategies

**MAX-based (default — non-financial):**
- Locks settings row with `FOR UPDATE`
- Computes `nextNum = MAX(numeric_part_of_existing_codes) + 1`
- Admin-configured `startingNumber` serves as floor (never auto-incremented)
- Used for: assignments (ASG-), detour templates (DET-), vehicles, operators, projects

**Monotonic CAS (financial documents):**
- Compare-And-Swap on `startingNumber` with retry loop (8 attempts)
- `UPDATE ... WHERE field = currentValue` — atomic increment
- No gaps guaranteed for sequential audit trail
- Used for: invoices (INV-), timesheets (TS-)

### Usage Pattern

```javascript
const { code, number, record } = await reserveSequentialCode(tx, {
  tableName: "project_code_rules",
  entityTableName: "projects",
  entityCodeField: "projectCode",
  prefixField: "prefix",
  numberField: "startingNumber",
  paddingField: "padding",
  monotonic: false  // true for invoices/timesheets
})
```

**Never generate codes manually** — always use this utility.

---

## 19. File Storage & Uploads

### Upload Endpoints

| Endpoint | Description |
|---------|-------------|
| `POST /api/upload` | Upload file, returns path |
| `GET /api/uploads/[...path]` | Serve uploaded files |
| `GET /api/storage/[...path]` | Serve stored assets |

### Security

- `src/app/lib/upload-security.js` — MIME type validation, size limits
- `src/app/lib/zip-security.js` — Zip bomb / path traversal protection for backups
- `src/app/lib/file-storage.js` — Storage abstraction

### Backup/Restore

- `GET /api/settings/backup` — Export DB
- `POST /api/settings/restore` — Import DB
- Uses `mysql-cli.js` for mysqldump/mysql execution

---

## 20. Email System

**File:** `src/app/lib/email.js`

### SMTP Configuration

Stored in `smtp_settings` table. Password encrypted at rest with AES-256-GCM:
- Key = SHA256(`SMTP_SECRET_KEY` env var)
- Stored as `enc:` prefixed base64

### Template System

HTML files in `src/templates/emails/` with `{{varName}}` placeholder substitution.

Templates:
- `assignment.html` — Assignment notification
- `timesheet.html` — Timesheet to customer
- `invoice.html` — Invoice with PDF attachment
- `expiry-reminder.html` — Expiry alert emails

### Send Function

```javascript
sendMail({ to, subject, text, html, template, variables, attachments })
```

---

## 21. PDF Generation

**File:** `src/app/lib/pdfGenerator.js`

### Invoice PDF

```javascript
generateInvoicePDF(invoice, companySettings, branding)
// → browser download

generateInvoicePDFBuffer(invoice, companySettings, branding)
// → Buffer for API attachment/email
```

Features:
- Logo loading with aspect-ratio preservation (PNG/JPEG header parsing)
- Customizable theme colors (hex → RGB)
- Multi-page with auto page breaks
- Sections: header, invoice details, bill-to, project, line items, totals, VAT, T&C, authorization
- AED symbol SVG path rendering
- Timestamp footer

### Timesheet PDF

`src/app/lib/timesheet-pdf.js` — similar jsPDF generation for timesheet output.

### Report Export

`src/app/lib/export-utils.js`:
- `generateReportPDF(title, headers, data, filename)` — landscape for wide tables
- `generateReportExcel(title, headers, data, filename)` — styled xlsx

---

## 22. Availability & Conflict Detection

### Occupied-Date Validation (Key Concept)

Never use simple date range overlap. The correct approach:

1. Generate actual deployment dates for proposed block (respecting `includeWeekendsForAutoLogs`)
2. Check if any specific dates already occupied for that resource
3. A vehicle deployed Mon–Fri is still available on weekends

### Weekend Configuration

`company_settings.weekendDays` — JSON array of day names, e.g. `["Friday","Saturday"]`. Read via `getWeekendNumbers()` which maps day names to JS day numbers (0=Sunday).

### Material/Labour Availability

Quantity-based: `totalQuantity - committedQuantity >= requestedQuantity`. Partial availability allowed up to total quantity.

### Validation in Assignment Save

`validateAssignmentBlocks()` performs two passes:
1. **Internal overlap check** — detects double-booking within the same request payload
2. **External DB check** — queries existing assignments for conflicts
3. Error messages include source context: `"Detour Service #1 → Vehicle Slot #2"`

---

## 23. Frontend Architecture

### Rendering Strategy

| Pattern | Usage |
|---------|-------|
| Server Components (`async`) | Layout, protected page wrappers, SSR data, permission checks |
| Client Components (`"use client"`) | Lists, forms, interactive components |
| SSR redirect | `verifySession()` → redirect to `/login` if unauthenticated |

### Data Fetching

- **React Query** for all client-side data fetching
- Default stale time: 30 seconds for lists
- Invoices: stale time 0 (maximum freshness) + window focus refetch
- Cache invalidation: granular query key arrays
- Mutations: optimistic toast feedback, manual refetch on success

### Form Pattern

- React Hook Form for form state
- Zod for validation (mirrors API-side schema)
- `UnsavedChangesAlert` component warns on navigation with unsaved changes

### Error Handling

- Try-catch → `toast.error(message)` from sonner
- Failed permission → `<Forbidden />` component
- API errors extract `message` from response JSON

---

## 24. Pages & Routes

### Protected Routes (`src/app/(protected)/`)

| Path | Description |
|------|-------------|
| `/` | Dashboard with KPIs, graphs, snapshot, expiry |
| `/assignments` | List + Calendar views |
| `/assignments/[id]` | Detail view |
| `/assignments/new` | Create form |
| `/timesheets` | List with filters |
| `/timesheets/[id]` | Detail + approval |
| `/invoices` | Invoice list |
| `/invoices/[id]` | Invoice detail |
| `/vehicles` | Fleet management |
| `/operators` | Operator management |
| `/customers` | Customer database |
| `/projects` | Project management |
| `/materials` | Material catalog |
| `/labours` | Labour type catalog |
| `/detour-services` | Detour templates |
| `/maintenance` | Maintenance records |
| `/expenses` | Expense tracking |
| `/time-logs` | Daily time log management |
| `/reports` | Report navigation hub + 16 report pages |
| `/users` | User management |
| `/users/roles` | Role management |
| `/audit-logs` | System audit trail |
| `/settings` | Full settings (25+ sections) |
| `/profile` | Current user account |

### Public Routes (`src/app/(public)/`)

| Path | Description |
|------|-------------|
| `/login` | Multi-tenant login with dynamic branding |
| `/forgot` | Password reset request |
| `/reset-password` | Token-based password reset |

### Special Routes

| Path | Description |
|------|-------------|
| `/developer-guide` | API documentation (requires auth) |
| `/knowledge-base` | Help docs |
| `/dashboard/settings` | SaaS platform dashboard settings |

---

## 25. Components Catalog

### Layout Components (`src/app/Components/layout/`)

| Component | Description |
|-----------|-------------|
| `Sidebar` | Desktop fixed sidebar with branding, nav links |
| `SidebarNav` | Nav renderer with permission-based filtering |
| `UserNav` | Dropdown: profile, logout, settings |
| `ExpiryNotificationBell` | Bell icon + badge (expiry count) |
| `BrandingChip` | Company branding display |

### Common Components (`src/app/Components/common/`)

| Component | Description |
|-----------|-------------|
| `PaginationControls` | Page/size controls + total count |
| `StatusBadge` | Color-coded status indicator |
| `StatusActions` | Generic status transition buttons |
| `DeleteButton` | Confirmation deletion |
| `Forbidden` | Permission denied message |
| `ActivityLogList` | Audit trail display |

### Auth Components (`src/app/Components/auth/`)

| Component | Description |
|-----------|-------------|
| `PermissionsProvider` | React Context + `usePermissions()` hook |
| `PermissionGate` | Conditional render based on permission |
| `ResetPasswordForm` | Token-based reset form |

### Provider Components (`src/app/Components/providers/`)

| Component | Description |
|-----------|-------------|
| `QueryProvider` | TanStack React Query setup |
| `StoreInitializer` | Zustand store init on mount |
| `SettingsProvider` | Company settings context (currency, timezone) |
| `theme-provider` | Next.js dark/light mode |

### Dashboard Components (`src/app/Components/dashboard/`)

| Component | Description |
|-----------|-------------|
| `DashboardKPIs` | 6-card metric display with tooltips |
| `DashboardGraphs` | Vehicle utilization + assignments charts |
| `VehicleAssignmentSnapshot` | Current vehicle/customer status table |
| `QuickActions` | Rapid-access navigation buttons |
| `ApprovedUninvoicedTimesheets` | Actionable timesheets awaiting invoicing |
| `ExpiryOverview` | Color-coded expiry alerts |
| `ExpiryTrackerCard` | Individual expiry item card |

### Assignment Components (`src/app/Components/assignments/`)

| Component | Description |
|-----------|-------------|
| `AssignmentsPageClient` | View selector (List/Calendar) |
| `AssignmentList` | Paginated table with search/filter |
| `CalendarView` | Month heat-map with day inspector |
| `DayInspector` | Side panel: resources, capacity, quick actions |
| `AssignmentForm` | Full creation/editing form |
| `ChangeOperatorModal` | Mid-assignment operator swap |
| `ReplaceVehicleModal` | Mid-assignment vehicle swap |
| `AssignmentBlockStopButton` | Stop individual block |
| `AssignmentSendButton` | Email notification to customer |

### Timesheet Components (`src/app/Components/timesheets/`)

| Component | Description |
|-----------|-------------|
| `TimesheetGenerator` | Month/assignment picker dialog |
| `TimesheetTable` | Paginated list with PDF export |
| `TimesheetDetail` | Full view with approval workflow |

### Invoice Components (`src/app/Components/invoices/`)

| Component | Description |
|-----------|-------------|
| `InvoiceList` | Searchable paginated list |
| `InvoiceForm` | Creation/editing with line items |
| `InvoiceGenerator` | Batch generation dialog |
| `InvoiceTemplate` | PDF rendering component |
| `InvoiceActions` | Status change buttons |
| `InvoiceReadOnlyDetails` | View-only display |

### UI Primitives (`src/app/Components/ui/` — 37 components)

Complete shadcn/ui library including: alert-dialog, alert, avatar, badge, button, calendar, card, checkbox, command, dialog, drawer, dropdown-menu, form, formatted-date-picker, input, label, page-header, popover, radio-group, scroll-area, select, separator, sheet, sonner (toast), sticky-footer, switch, table, tabs, textarea, tooltip, unsaved-changes-alert, plus `CurrencySymbol`, `AedSymbol`.

---

## 26. State Management

### Zustand Global Store (`src/app/lib/store/useAppStore.js`)

**State:**
- `brands` — tenant branding
- `profile` — current user
- `expiry` — expiry notification data
- `securitySettings` — password policy
- `permissions` — role permissions
- `companySettings` — currency, timezone, etc.
- `isInitialized`, `isLoading`, `error`

**Actions:**
- `initialize()` — parallel fetch from 6 endpoints; prevents re-init
- `refreshProfile()`, `refreshSettings()`, `refreshExpiry()` — individual refreshers
- `clearStore()` — logout cleanup

**Initialization:** `StoreInitializer` component triggers on app mount.

### React Query

Handles all server state per-module. Each module uses its own query keys for granular cache management. Mutations invalidate relevant queries.

### React Context

- `PermissionsProvider` — role/permission data
- `SettingsProvider` — company settings (currency symbol, weekend config, etc.)

---

## 27. Settings & Configuration

### Settings Structure (25+ sections)

**General:**
- Company: name, logo, contact, currency, VAT number, timezone
- Branding: theme colors, app name, logos, favicon
- Localization: language, date format, weekendDays config
- Email/SMTP: server config, from address, test send
- Notifications: event-based email triggers, expiry thresholds

**Module Settings:**
- Vehicle, Operator, Customer, Project, Material, Labour, Detour, Maintenance, Expense

**Operations:**
- Assignment: code prefixes, billing cycle defaults
- Time & Billing: fullDayHours, overtimeStartsAfter, overtime multiplier
- Timesheet: approval workflow, regeneration allow flag
- Invoice: VAT %, payment terms, auto-lock-on-invoice flag

**System:**
- Security: password policy, session timeout, failed login lockout, 2FA
- Cron Jobs: job enable/disable, schedule config
- Backup & Restore: DB export/import
- Developer/API: API key management, webhook config
- Customer Rules: visibility and access rules

### Settings API Pattern

Most settings use GET (read) + PUT (update) with simple JSON bodies. Settings tables: `company_settings`, `smtp_settings`, `notification_settings`, `security_settings`, `assignment_settings`, `timesheet_settings`, `invoice_settings`, `expense_settings`, `maintenance_settings`, `material_settings`, `labour_settings`, `detour_settings`.

---

## 28. Master Data / Config Masters

### Vehicle Masters

| Endpoint | Data |
|---------|------|
| `/api/config/vehicle-types` | Vehicle type categories |
| `/api/config/brands` | Vehicle makes (Toyota, etc.) |
| `/api/config/models` | Vehicle models |
| `/api/config/authorities` | Registration authorities |
| `/api/config/doc-types` | Vehicle document types |
| `/api/config/vehicle-code-rules` | Code prefix config (VEH-XXX) |

### Operator Masters

| Endpoint | Data |
|---------|------|
| `/api/config/license-types` | Driver license categories |
| `/api/config/nationalities` | Nationality list |
| `/api/config/operator-doc-types` | Operator document types |
| `/api/settings/master/operator-work-types` | Work type definitions |

### Other Masters

| Endpoint | Data |
|---------|------|
| `/api/master-config/maintenance-types` | Maintenance categories |
| `/api/settings/master/expense` | Expense type categories |
| `/api/settings/master/material-settings` | Material config |
| `/api/settings/master/labour-settings` | Labour config |
| `/api/settings/master/detour-settings` | Detour service config |

### Code Rules

Each entity type has a code rule record controlling: prefix, starting number, padding. The `assignment_code_rules`, `vehicle_code_rules`, `operator-code-rules`, `project-code-rules` tables define the patterns.

---

## 29. Audit & Activity Logging

### Audit Logs (File-Based)

- Stored as append-only JSONL files per entity type
- Each entry: `{ ts, actor: { userId, email }, action, entityType, entityId, description }`
- Read via `src/app/lib/audit-reader.js` with pagination and search
- Frontend: `/audit-logs` page with searchable table

### Activity Logging Pattern

Every create/update/delete operation should call:
```javascript
logActivity("EntityType", id, "ACTION", "Description of what changed")
```

This is separate from the file-based audit logs and stored in DB (`activity_logs` table).

### Activity Log API

- `GET /api/activity-logs` — Recent activity stream for dashboard
- `GET /api/audit-logs` — File-based audit trail (paginated, searchable)
- `GET /api/admin/generate-missing-logs` — Backfill audit from scratch

---

## 30. Security

### Password Security

- Bcrypt hashing via `bcryptjs`
- Configurable rounds in security settings
- SMTP passwords: AES-256-GCM encrypted at rest

### Rate Limiting & Lockout

- Login rate-limited per IP+email combination
- Configurable lockout after N failed attempts
- Lockout expiry configurable in security settings

### API Key System

- Scoped API keys for external integrations
- `x-api-key` header authentication
- Legacy plaintext keys auto-upgraded to hashed on first use
- `lastUsed` timestamp updated async (non-blocking)
- Scopes normalize and check per-request

### Upload Security

- MIME type validation
- File size limits
- Zip bomb and path traversal protection for backup files

### Session Security

- httpOnly + sameSite=strict cookie
- Secure flag in production
- 24-hour JWT expiry
- Session cookie cleared on logout

---

## 31. Multi-Tenant Architecture

Currently operates in standalone mode. Multi-tenant foundation is partially in place:

- Branding resolved per subdomain (`/api/branding/[subdomain]`)
- `x-subdomain` header used for login page branding
- Dynamic favicon from branding
- `RENT_CRON` daemon designed for multi-tenant (loops over `tenants`)
- Cron V2 engine has multi-tenant iteration built in
- DB config supports URL-based or env-var-based connection

The architecture supports future tenant isolation — connection switching per request is not yet implemented (all tenants currently share one DB).

---

## 32. Complete API Catalog

### Auth (6)
```
POST   /api/auth/login
POST   /api/auth/logout
GET    /api/auth/me
POST   /api/auth/forgot
POST   /api/auth/reset
GET    /api/auth/permissions
```

### Users & Roles (8)
```
GET    /api/users
POST   /api/users
GET    /api/users/[id]
PUT    /api/users/[id]
DELETE /api/users/[id]
POST   /api/users/[id]/unlock
GET    /api/roles
POST   /api/roles
GET    /api/roles/[id]
PUT    /api/roles/[id]
DELETE /api/roles/[id]
```

### Vehicles (4)
```
GET    /api/vehicles
POST   /api/vehicles
GET    /api/vehicles/[id]
PUT    /api/vehicles/[id]
DELETE /api/vehicles/[id]
PUT    /api/vehicles/[id]/status
```

### Operators (4)
```
GET    /api/operators
POST   /api/operators
GET    /api/operators/[id]
PUT    /api/operators/[id]
DELETE /api/operators/[id]
PUT    /api/operators/[id]/status
```

### Customers (3)
```
GET    /api/clients
POST   /api/clients
GET    /api/clients/[id]
PUT    /api/clients/[id]
DELETE /api/clients/[id]
```

### Projects (3)
```
GET    /api/projects
POST   /api/projects
GET    /api/projects/[id]
PUT    /api/projects/[id]
DELETE /api/projects/[id]
```

### Materials & Labours (4 each)
```
GET/POST /api/materials
GET/PUT/DELETE /api/materials/[id]
GET/POST /api/labours
GET/PUT/DELETE /api/labours/[id]
```

### Assignments (12)
```
GET    /api/assignments
POST   /api/assignments
GET    /api/assignments/[id]
PUT    /api/assignments/[id]
PATCH  /api/assignments/[id]
DELETE /api/assignments/[id]
POST   /api/assignments/[id]/send
GET    /api/assignments/[id]/blocks/[blockId]
POST   /api/assignments/[id]/blocks/[blockId]/change-operator
POST   /api/assignments/[id]/blocks/[blockId]/replace-vehicle
POST   /api/assignments/[id]/blocks/[blockId]/stop
GET    /api/assignments/available-resources
GET    /api/assignments/calendar
POST   /api/assignments/check-availability
POST   /api/assignments/check-conflict
```

### Time Logs (6)
```
GET    /api/time-logs
POST   /api/time-logs
DELETE /api/time-logs  (bulk: { ids: [] })
GET    /api/time-logs/[id]
PUT    /api/time-logs/[id]
DELETE /api/time-logs/[id]
```

### Timesheets (8)
```
GET    /api/timesheets
POST   /api/timesheets/generate
GET    /api/timesheets/options
GET    /api/timesheets/[id]
PATCH  /api/timesheets/[id]
DELETE /api/timesheets/[id]
POST   /api/timesheets/[id]/send
POST   /api/timesheets/[id]/regenerate
```

### Invoices (8)
```
GET    /api/invoices
POST   /api/invoices
GET    /api/invoices/preview
POST   /api/invoices/preview
GET    /api/invoices/[id]
PUT    /api/invoices/[id]
PATCH  /api/invoices/[id]
DELETE /api/invoices/[id]
POST   /api/invoices/[id]/send
```

### Detour Templates (5)
```
GET    /api/detour-templates
POST   /api/detour-templates
GET    /api/detour-templates/[id]
PUT    /api/detour-templates/[id]
DELETE /api/detour-templates/[id]
```

### Expenses (5)
```
GET    /api/expenses
POST   /api/expenses
GET    /api/expenses/[id]
PUT    /api/expenses/[id]
DELETE /api/expenses/[id]
PUT    /api/expenses/[id]/status
```

### Maintenance (5)
```
GET    /api/maintenance
POST   /api/maintenance
GET    /api/maintenance/[id]
PUT    /api/maintenance/[id]
DELETE /api/maintenance/[id]
PUT    /api/maintenance/[id]/status
```

### Dashboard (2)
```
GET    /api/dashboard/metrics
GET    /api/dashboard/expiries
```

### Reports (16)
```
GET    /api/reports
GET    /api/reports/assignments
GET    /api/reports/daily-time-logs
GET    /api/reports/detour
GET    /api/reports/expenses
GET    /api/reports/invoices
GET    /api/reports/labour
GET    /api/reports/material
GET    /api/reports/monthly-summary
GET    /api/reports/operator-overtime
GET    /api/reports/operator-utilization
GET    /api/reports/project
GET    /api/reports/timesheets
GET    /api/reports/vat-summary
GET    /api/reports/vehicle-availability
GET    /api/reports/vehicle-utilization
```

### Settings (30+)
```
GET/PUT /api/settings/company
GET/PUT /api/settings/branding
GET/PUT /api/settings/email
GET/PUT /api/settings/smtp
POST    /api/settings/smtp/test
GET/PUT /api/settings/security
GET/PUT /api/settings/notifications
GET/PUT /api/settings/assignment
GET/PUT /api/settings/timesheet
GET/PUT /api/settings/invoice
GET/PUT /api/settings/expense
GET/PUT /api/settings/maintenance
GET/PUT /api/settings/customer-rules
GET     /api/settings/all_settings
GET/PUT /api/settings/master/detour-settings
GET/PUT /api/settings/master/material-settings
GET/PUT /api/settings/master/labour-settings
GET/PUT /api/settings/master/operator-work-types
POST    /api/settings/master/operator-work-types/[id]
GET/POST /api/settings/api-keys
DELETE  /api/settings/api-keys/[id]
GET/POST /api/settings/backup
POST    /api/settings/restore
GET/PUT /api/settings/cron
GET     /api/settings/cron/jobs
PUT     /api/settings/cron/jobs/[jobKey]
GET     /api/settings/cron/log
GET     /api/settings/cron/runs
POST    /api/settings/cron/run/manual
POST    /api/settings/cron/sync
GET/PUT /api/settings/master
```

### Config Masters (20+)
```
GET/POST /api/config/vehicle-types
GET/PUT/DELETE /api/config/vehicle-types/[id]
GET/POST /api/config/brands
GET/PUT/DELETE /api/config/brands/[id]
GET/POST /api/config/models
GET/PUT/DELETE /api/config/models/[id]
GET/POST /api/config/authorities
GET/PUT/DELETE /api/config/authorities/[id]
GET/POST /api/config/license-types
GET/PUT/DELETE /api/config/license-types/[id]
GET/POST /api/config/nationalities
GET/PUT/DELETE /api/config/nationalities/[id]
GET/POST /api/config/doc-types
GET/PUT/DELETE /api/config/doc-types/[id]
GET/POST /api/config/operator-doc-types
GET/PUT/DELETE /api/config/operator-doc-types/[id]
GET/PUT  /api/config/vehicle-code-rules
GET/PUT  /api/config/assignment-code-rules
GET/PUT  /api/config/operator-code-rules
GET/PUT  /api/config/project-code-rules
GET/POST /api/master-config/maintenance-types
GET/PUT/DELETE /api/master-config/maintenance-types/[id]
```

### Utility (8)
```
POST    /api/upload
GET     /api/uploads/[...path]
GET     /api/uploads/[file]
GET     /api/storage/[...path]
GET     /api/branding/[subdomain]
GET     /api/favicon
GET     /api/expiry
GET     /api/activity-logs
GET     /api/audit-logs
GET/PUT /api/profile
PUT     /api/profile/password
GET     /api/permissions
GET     /api/clients
GET     /api/admin/generate-time-logs
GET     /api/admin/generate-missing-logs
GET     /api/internal
```

---

## 33. Database Schema (Inferred)

### Core Tables

```
assignments
  id, assignmentCode, customerId, projectId, isInternal
  startDate, endDate, billingCycle, status, enableAutoTimeLogs
  createdAt, updatedAt

assignment_blocks
  id, assignmentId, blockType, status
  vehicleId, operatorId, withOperator, workType
  materialId, labourTypeId, quantity
  detourTemplateId, detourBlockId (self-ref for detour children)
  startDate, endDate, billingCycle
  enableAutoTimeLogs, includeWeekendsForAutoLogs
  plannedOvertimeHours, defaultHours, bundleBilling
  
daily_time_logs
  id, assignmentId, assignmentBlockId, date, blockType
  vehicleId, operatorId, materialId, labourTypeId
  workedHours, regularHours, overtimeHours, holidayHours
  quantity, isWeekend, isHoliday, autoGenerated
  resourceNameSnapshot, rateSnapshot, remarks
  createdAt, updatedAt

timesheets
  id, timesheetCode, customerId, projectId
  periodStart, periodEnd, status
  generatedAt, generatedBy, approvedAt, approvedBy, approvalNote
  notes, viewMode, lpoNumber
  
timesheet_assignments
  timesheetId, assignmentId  (many-to-many)

timesheet_lines
  id, timesheetId, blockType, date
  vehicleId, operatorId, materialId, labourTypeId, detourBlockId
  regularHours, overtimeHours, holidayHours, totalHours
  quantity, rate, amount

invoices
  id, invoiceNumber, timesheetId, customerId, projectId
  date, dueDate, reference, lpoNumber, notes, terms
  subtotal, vatAmount, adjustmentAmount, grandTotal
  status, applyVat
  attachmentPath, attachmentName, isSignedTimesheet, signatureDate

invoice_items
  id, invoiceId, description, quantity, unitPrice, total
  regularHours, overtimeHours, holidayHours, days

vehicles
  id, vehicleCode, registrationNumber, typeId, brandId, modelId
  status, baseRentAmount, registrationExpiry
  
operators
  id, operatorCode, name, licenseType, nationalityId
  hourlyRate, status, licenseExpiry

customers (clients)
  id, companyName, email, phone, status, contactPerson

projects
  id, projectCode, name, customerId, billingCycle, status, lpoNumber

materials
  id, name, unit, costPerUnit, quantity (total available)

labours
  id, name, unit, costPerDay, quantity (total available)

detour_service_templates
  id, code, name, vehicleCount, operatorCount
  bundleCostEnabled, bundleCostPerDay, status

detour_template_requirements
  id, templateId, resourceType, resourceId, quantity

maintenances
  id, vehicleId, typeId, cost, scheduledDate, completedDate, status

expenses
  id, projectId, vehicleId, typeId, amount, date, status, notes

users
  id, name, email, passwordHash, roleId, status
  failedAttempts, lockedUntil, lastLogin, isSystem

roles
  id, name, description

permissions
  id, module, action

role_permissions
  roleId, permissionId

-- Settings tables
company_settings, smtp_settings, notification_settings
security_settings, assignment_settings, timesheet_settings
invoice_settings, expense_settings, maintenance_settings
material_settings, labour_settings, detour_settings

-- Code rule tables
vehicle_code_rules, assignment_code_rules
operator_code_rules, project_code_rules, invoice_code_rules

-- Config master tables
vehicle_types, brands, models, registration_authorities
license_types, nationalities, doc_types, operator_doc_types
maintenance_types, operator_work_types, expense_types
```

---

## 34. Known Issues & Improvement Areas

### Technical Debt

1. **Prisma in `availability.js`** — Legacy Prisma ORM usage that should be migrated to raw `dbTenant` SQL. Marked in CLAUDE.md as do-not-expand.

2. **`moment.js` in dependencies** — Largely replaced by `date-fns` but still listed. Should audit usage and remove if unused.

3. **Runtime schema migration in `invoice-schema.js`** — `ensureInvoiceColumns()` called on every invoice request checks if `terms` column exists. This should be a proper migration script instead.

4. **Scratch scripts not gitignored** — `scratch/` directory contains dev/debug scripts (`check_dashboard_metrics.js`, `compare_live_db.js`, etc.) that should not be in production.

5. **Dual cron systems** — Both `RENT_CRON` (external daemon) and `cron-v2` (in-process) exist. The relationship and which takes precedence should be documented clearly.

6. **`db.js` Prisma-like proxy** — `createDbProxy()` implements a Prisma-like API over raw MySQL for legacy compatibility. This adds complexity; should eventually be removed when all legacy code is migrated.

### Architecture Gaps

7. **Timezone handling** — `toLocalDateStr()` / `toLocalMidnight()` exist specifically because of timezone bugs with MySQL DATE columns. Any new date-handling code must use these utilities — raw `.toISOString()` will cause off-by-one date bugs.

8. **Block protection inconsistency** — Blocks with DTLs are protected from vehicle/operator changes in `PUT /assignments/[id]`, but the protection relies on the API checking DTL existence. Direct DB manipulation could bypass this.

9. **No soft-delete** — Resources are hard-deleted. `checkEntityUsage()` prevents deletion when referenced, but there's no way to deactivate-and-keep historical records for entities that have downstream references.

10. **No DB transaction for DTL generation** — The cron `timeLogGenerator.js` uses individual INSERTs without a wrapping transaction. A cron failure mid-run could leave some days logged and others not.

### Performance Considerations

11. **N+1 in assignment list** — The assignment list fetches blocks for each assignment in a separate query rather than a single JOIN. At scale this could become slow.

12. **Dashboard metrics are unoptimized** — Multiple parallel queries for KPIs, some of which could be consolidated with a single complex query.

13. **No query pagination on some endpoints** — A few GET endpoints return all records without pagination (e.g., `/api/clients`, `/api/vehicles` in some contexts). At scale these could be slow.

### Features to Consider

14. **Payroll integration** — DTLs contain all operator hours/OT data, but there's no payroll module yet. The data structure is ready.

15. **Mobile app** — API keys and developer guide suggest external integration capability, but no mobile-specific API adapter exists.

16. **Real-time notifications** — Currently email-only. WebSocket or SSE for real-time alerts (e.g., assignment conflicts, expiry alerts) could improve UX.

17. **Multi-currency support** — Currently single currency per tenant. The `CurrencySymbol` component exists but full multi-currency invoice support is not implemented.

18. **Bulk timesheet generation** — Can only generate per customer/project/period combination at a time. A bulk "generate all for month" workflow would reduce manual steps.

19. **Operator cost tracking** — DTLs store operator hours but operator cost (payroll cost vs. billed rate) gap analysis is not surfaced in any report.

20. **Holiday calendar** — `isHoliday` flag exists on DTLs but there's no automatic holiday detection or configurable holiday calendar. Users must manually flag holidays.

---

*End of codebase analysis. Last updated: 2026-06-29*
