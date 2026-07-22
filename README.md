# RentO

A heavy-equipment and vehicle rental / workforce ERP. Vehicles, operators, labourers, materials and detour services are tracked as resources, booked against customer projects through assignments, and flow through daily time logs, timesheets, invoices, maintenance, expenses and reporting.

Built with Next.js 16 (App Router) and React 19, backed by MySQL.

## Features

- **Resources**: vehicles, operators, labourers, materials, detour services — each with configurable code rules, document types, and expiry tracking.
- **Customers & projects**: client records and the projects they're billed against.
- **Assignments**: calendar-based booking of resources to projects, with availability and conflict checks.
- **Daily time logs & timesheets**: auto-generated from active assignments, aggregated into timesheets for approval and billing.
- **Invoices & expenses**: billing generated from timesheets/assignments, plus expense tracking with approval status.
- **Maintenance**: scheduled and auto-started maintenance windows for vehicles/equipment.
- **Reports**: project and operator-level reporting.
- **Users, roles & permissions**: database-driven RBAC with a full audit log (per-entity JSON log files plus DB history).
- **Settings**: company profile, branding, SMTP/email, security, API keys, backup/restore, and a background job scheduler.

## Getting started

### Prerequisites

- Node.js
- A MySQL database

### Setup

```bash
npm install
```

Create a `.env` file with at least:

```
DATABASE_URL=mysql://user:password@host:3306/dbname   # or the individual DB_HOST/DB_USER/DB_PASSWORD/DB_NAME/DB_PORT vars
JWT_SECRET=
PORT=3000
APP_BASE_URL=
NEXT_PUBLIC_APP_URL=
UPLOAD_PATH=
UPLOAD_DIR_NAME=
CRON_SECRET=
SMTP_SECRET_KEY=
```

Run the dev server:

```bash
npm run dev
```

The app is available at `http://localhost:3000`.

### Background jobs

Scheduled work (auto-completing assignments, generating daily time logs, expiry email reminders, auto-starting maintenance) runs as a **separate** daemon so it doesn't share the web server's process — see `RENT_CRON/README.md` for setup and running it with PM2.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Next.js dev server (Turbopack) |
| `npm run build` | Production build |
| `npm start` | Start the production server |
| `npm run lint` | Run ESLint |
| `npm run test:unit` | Run unit tests (Vitest) |
| `npm run test:e2e` | Run end-to-end tests (Playwright) |
| `npm test` | Run unit and e2e tests |

One-off database migration and seed scripts live under `scripts/` and are run individually with `node scripts/<name>.js`; some are also exposed as `npm run migrate:*` / `npm run seed:*` commands (see `package.json`).

## Deployment

`server.js` provides a custom Node HTTP entry point (used instead of `next start` directly) for self-hosted deployment behind IIS (`web.config` proxies to `http://localhost:3011`) or PM2.

## Versioning

The app version lives in `package.json` (`version` field) and is shown in the footer of every authenticated page. **Every code change must bump this version** (semver: patch for fixes/small changes, minor for new features, major for breaking changes) and add a corresponding row below.

## History

| Version | Date | User | Notes |
| --- | --- | --- | --- |
| 2.3.8 | 2026-07-22 | idc.rabeeh@gmail.com | Renamed the leftover "RentERP" branding to "RentO" throughout the app: hardcoded fallback strings (`appName` defaults in `invoices/[id]/page.jsx`, `api/invoices/route.js`, `login/page.jsx`), SMTP test-email subject/body (`api/settings/smtp/test/route.js`), `SMTPSettings.jsx` copy/placeholder, `developer-guide/page.jsx` copy, and a `date-utils.js` doc comment. Renamed the served user-manual file `usermanual/RentERP_User_Manual_v4.html` → `RentO_User_Manual_v4.html` (and its archived v1–v3 copies in the gitignored `usermanual_all/`), replaced its internal "Rent ERP"/"RentERP" text with "RentO", and simplified `knowledge-base/route.js` accordingly — it no longer needs the runtime `replaceAll` brand-swap since the source file already says RentO, just the updated file path. Renamed the gitignored `RentERP_AWS_Production_Deployment_Guide.docx` → `RentO_AWS_Production_Deployment_Guide.docx` (and its `.gitignore` entry) and `scripts/renterp_baseline.sql` → `scripts/rento_baseline.sql`, and swapped `RentERP` for `RentO` in the gitignored `scripts/deploy_highwayguard.bat` (including the `pm2 stop/delete/logs` process-name args, which were stale — both `ecosystem*.config.js` already name the PM2 app `"RentO"`) and `scripts/seed-demo-data.js` log message. Left two historical mentions in this History table untouched (2.3.3's reference to the actual sibling `renterp` multi-tenant instance, 2.3.0's reference to the deployment guide's name at the time) since they're a factual record of past state, not live branding, as well as the SQL dump header comment in `rento_baseline.sql` (`-- Database: renterp_client_admin_db`) since that's the literal name of the database the dump was taken from. | Fixed old audit/activity logs being invisible after the AWS/S3 migration. The JSONL log writer (`file-logging.js`) and reader (`audit-reader.js`) were a completely separate subsystem from the S3-aware attachment storage adapter (`src/app/lib/storage/`) — they only ever did raw local `fs` reads/writes against `UPLOAD_PATH`, so daily log files that existed only in the S3 bucket (e.g. archived there during the migration) were never found, regardless of date; only the current host's local files were ever visible. Two changes, gated on `STORAGE_DRIVER=s3`, both no-ops otherwise: (1) `appendLogLine()` now fires a best-effort mirror after every local append, re-uploading that day's full log file to S3 under the same relative key (S3 has no append primitive, so it's a whole-file PUT, not awaited, and never blocks or fails the write); (2) `audit-reader.js`'s day-file reader now falls back to an S3 `GetObject` on the same key whenever the local file is missing (`ENOENT`). This makes previously-archived-to-S3 logs readable again, and keeps future logs durable/visible across host or container replacement, without changing behavior at all when `STORAGE_DRIVER` is `local`. |
| 2.3.6 | 2026-07-21 | idc.rabeeh@gmail.com | Fixed a remaining orphaned-file gap left by 2.3.5: in **edit** mode, `VehicleForm.jsx`, `OperatorForm.jsx`, `CustomerForm.jsx`, and `AssignmentForm.jsx` upload each document/attachment to storage immediately on file-select (the record id already exists, so there's no need to defer). If the user then clicked Cancel or navigated away instead of saving, that file stayed in storage forever with no DB row referencing it, and storage-usage quota tracking (incremented at upload time) was never decremented. Same issue existed for the avatar upload in `UserForm.jsx` and `ProfileForm.jsx`, in both create and edit mode. Added a reusable client hook, `useUploadCleanup()` (`src/app/lib/hooks/useUploadCleanup.js`): `trackUpload(url)` is called right after each immediate upload succeeds, and `commit(keepUrls)` is called right after a successful save with the URLs that ended up persisted — anything tracked but not in `keepUrls` (e.g. a document row uploaded then removed before saving) is deleted. If the component unmounts without ever calling `commit` (Cancel / nav away with no save), every tracked URL is cleaned up automatically. `ProfileForm.jsx`'s Cancel button doesn't navigate (it just resets the form in place), so it calls `commit([])` directly and now also resets `avatarUrl` back to the original value, which the previous `handleCancel` omitted — without that the form would keep pointing at the image just deleted out from under it. Cleanup itself is a new best-effort `POST /api/upload/cleanup` route (session-gated, capped at 20 URLs/request, `keepalive: true`) that reuses the existing `deleteFilesByUrl()` from `src/app/lib/storage`, so it correctly decrements storage-usage stats too. Forms that already stage files client-side and only upload on Save (`ExpenseForm.jsx`, `TimesheetDetail.jsx`, `InvoiceForm.jsx`, `ProjectForm.jsx`, `BrandingSettings.jsx`) were not touched — they have no orphan-on-cancel risk since nothing is uploaded until Save succeeds. |
| 2.3.5 | 2026-07-21 | idc.rabeeh@gmail.com | Extended the attachment-folder fix (2.3.4) to every other entity that uploads files, so all attachment paths follow `<module>/<id>/<subfolder>/<file>` with no plural/`temp`/`new` placeholders anywhere. `ExpenseForm.jsx` and `TimesheetDetail.jsx` (`timesheet/${id}/signed`, using the id already in scope) were simple renames — both already deferred upload until the real id existed. `CustomerForm.jsx`, `OperatorForm.jsx`, `VehicleForm.jsx`, and `AssignmentForm.jsx` needed a real fix: in create mode they uploaded each document/attachment immediately on file-select into a throwaway `.../new/attachments` folder, before the record existed. They now defer the actual upload — file is held in local state (keyed by the row's stable field id) and the row shows "Selected — will upload when you save" via a client-only `PENDING_UPLOAD` marker; on submit, the record is created first (without the pending rows), each pending file is uploaded into its real `<module>/<id>/attachments` folder, and a follow-up PUT finalizes the full document/attachment list. Edit mode was already correct in all four (uploads immediately using the real, already-known id) and is unchanged. As a side effect this also fixes a latent orphan-file bug: previously, abandoning a create-form after selecting a document left the uploaded file stranded in the `new` folder forever with no DB record pointing to it. Existing already-uploaded files and DB rows are untouched — only new uploads use the corrected path (a separate one-off `scripts/migrate-attachment-folders.js`, gitignored, handles moving already-existing project/invoice attachments and repointing their DB URLs, dry-run by default). |
| 2.3.4 | 2026-07-21 | idc.rabeeh@gmail.com | Fixed project/invoice attachment uploads writing into a folder named differently from the per-entity activity-log folder (`storage/uploads/projects/…` and `.../invoices/temp/…`, plural/`temp`) instead of the singular `<entityType>/<id>/…` path activity logs already use (`entityActivityDir` in `log-paths.js` lowercases `"PROJECT"`/`"INVOICE"` as-is). `ProjectForm.jsx` now uploads LPOs to `project/${id}/lpo` (both the edit-mode and post-create upload calls). `InvoiceForm.jsx` no longer stages new LPO/signed-timesheet uploads under a permanent `invoices/temp/...` folder — edit mode uploads straight into `invoice/${id}/...` since the id is already known, and create mode now creates the invoice first, then uploads into `invoice/${invoiceId}/...` and attaches the paths via the existing `PATCH .../invoices/[id]` `update-attachment` action (same pattern `ProjectForm.jsx` already used for its post-create upload). Existing already-uploaded files and their DB-stored URLs are untouched — only new uploads use the corrected path. |
| 2.3.3 | 2026-07-21 | idc.rabeeh@gmail.com | Fixed S3 storage adapter (`adapter-s3.js`) throwing "Resolved credential object is not valid" when `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` are unset — it always built a `credentials: { accessKeyId, secretAccessKey }` object even when both env vars were undefined, and the AWS SDK v3 rejects a static-but-empty credentials object instead of falling back to its default provider chain. Now `credentials` is omitted entirely when either key is missing, letting the SDK fall back to an EC2 instance profile role (matching the sibling `renterp` multi-tenant instance's working config, which relies on the same instance-profile fallback). Also trims both env vars before use, consistent with `S3_REGION`/`S3_ENDPOINT`. |
| 2.3.2 | 2026-07-20 | idc.rabeeh@gmail.com | The app-wide route-transition loader (`PageLoadingOverlay.jsx`, mounted once in `(protected)/layout.jsx`) now spins the brand mark instead of a generic `lucide-react` `Loader2` icon. New `LogoSpinner.jsx` inlines the two-tone circular logo SVG (previously only a loose `favicon.svg` at repo root, not wired into anything) with `animate-spin` + `currentColor`/`#f8b318` fills so it stays legible in light and dark mode. Removed the untracked root `favicon.svg` now that its markup lives in the component; no change to the dynamic `/api/favicon` route or DB-driven branding. |
| 2.3.1 | 2026-07-20 | idc.rabeeh@gmail.com | Settings → System → Storage tab: removed the file-count text ("· N files") from the usage line — only bytes-used (and limit, if `MAX_STORAGE_MB` is set) are shown now. `StorageSettings.jsx` only; no API/schema change. |
| 2.3.0 | 2026-07-20 | idc.rabeeh@gmail.com | Storage usage tracking + quota for the S3/local attachment storage layer (`src/app/lib/storage/`), which already handled S3 save/read/delete for every entity. New `storage_usage_stats` singleton table (idempotent `scripts/apply-storage-usage-table.js`) is incremented/decremented directly inside `saveFile`/`deleteFile` in `storage/index.js`, so every call site (upload, replace, delete, restore) is tracked automatically with no per-route changes. Adapters (`adapter-local.js`, `adapter-s3.js`) gained `stat(key)` (single-file size lookup, used to know how much to decrement on delete) and `usage(prefix)` (full-scan byte/file total — an S3 `ListObjectsV2` sum or a local-disk walk — used only by the new manual "Recalculate" action to correct drift). New `MAX_STORAGE_MB` env var enforces a quota on `/api/upload` (rejects with 507 once the tracked total would be exceeded); unset = unlimited, and works identically for `STORAGE_DRIVER=local` or `s3`. New Settings → System → **Storage** tab (`StorageSettings.jsx`, `GET /api/settings/storage`, `POST /api/settings/storage/recalculate`) shows backend (local/S3), bucket/prefix, used/total with a colored usage bar, and the Recalculate button. Removed the old `src/app/lib/storage-usage.js` (dead code, local-disk-only, zero callers) it supersedes. Verified both adapters' new `stat()`/`usage()` methods against a real S3-compatible backend (MinIO in Docker) and a local-disk harness — save/read/delete/list/usage all pass, including `S3_KEY_PREFIX` handling. Confirmed the `RENT_CRON/` daemon needs zero changes — its four jobs only touch the DB and send attachment-free emails, no `fs`/`UPLOAD_PATH`/S3 dependency at all. Added `scripts/migrate-local-files-to-s3.js` (gitignored `scripts/` dir, dry-run by default, idempotent `--apply`) for cutting an already-live instance's existing local files over to S3 without breaking existing DB-stored attachment URLs — tested end-to-end against MinIO including the audit/activity-log exclusion and re-run-is-a-no-op behavior. Rewrote `RentERP_AWS_Production_Deployment_Guide.docx` (gitignored, not committed) for this instance's actual deployment: standalone (not multi-tenant) on the same EC2 box as the existing SaaS instance, shared `upturnist-files` S3 bucket under its own `Rento-Highway` prefix, distinct port (3012) and Nginx server block, already-created `rento_highway_standalone` DB, a dedicated live-cutover section for the migration script, and a documented local-disk-only alternative (Section 6.4). |
| 2.2.1 | 2026-07-20 | idc.rabeeh@gmail.com | Timesheet PDF, "Group by Detour" view only: the top Summary box's "Total Hours" metric was misleading since the table below it shows day counts (not hours) for detour rows — now shows "Total Days" (distinct dates across the timesheet's lines) instead, in both `generateTimesheetPDF` (download) and `generateTimesheetPDFBuffer` (email attachment) in `timesheet-pdf.js`. Other view modes' PDF summary and the on-screen timesheet detail view are unchanged. |
| 2.2.0 | 2026-07-20 | idc.rabeeh@gmail.com | Assignment blocks: (1) reordered Vehicle/Operator block fields so Start/End Date + Timed Shift come first (matching Detour's existing order) instead of after resource selection. (2) New save-time check — sibling timed-shift blocks for the same vehicle/operator with overlapping date ranges must agree on "Include Weekends" (`checkTimedShiftWeekendConsistency` in `availability.js`, plus a new exported `dateRangesOverlap` helper), checked both within a single payload and against the DB, so a Saturday can no longer generate a DTL for one shift but not a sibling shift of the same resource. (3) Fixed "Add Block" scrolling past the new block's top — the scroll now waits two `requestAnimationFrame`s for the block's conditional fields to mount/reflow before calling `scrollIntoView`. Added 4 new `dateRangesOverlap` unit tests (16/16 passing). |
| 2.1.1 | 2026-07-20 | idc.rabeeh@gmail.com | Split the Settings → Notifications tab in two: new "Automation" tab (`AutomationSettings.jsx`) now holds "Send Invoice to Customer", "Attach Timesheet PDF with Invoice", and the "Automated Email Reminders" (expiry summary email) section; the Notifications tab keeps only the dashboard/bell alert config (Expiry Reminders, Routine Maintenance Reminders). Both tabs still read/write the same `/api/settings/notifications` endpoint and full settings shape, so saving one never resets the other's fields. No backend changes — Email/SMTP tab (`SMTPSettings.jsx`) was already in place. |
| 2.1.0 | 2026-07-19 | idc.rabeeh@gmail.com | Centralized file storage behind a swappable layer (`src/app/lib/storage/`) driven by `STORAGE_DRIVER` (`local` or `s3`, via new `@aws-sdk/client-s3` dep) — every upload/read/delete now goes through `saveFile`/`readFileFromStorage`/`deleteFile`/`deleteFilesByUrl` instead of raw `fs` calls scattered across routes. Also fixed a long-standing orphan-file bug: replacing or deleting an attachment/document/avatar/branding asset (vehicles, operators, customers, assignments, expenses, invoices, projects, timesheets, users, profile, branding) now deletes the old file instead of leaving it on disk forever. Backup/restore now stream through the same layer so they work with either backend. |
| 2.0.2 | 2026-07-19 | sd@upturnist.com | Fixed Daily Time Log "Enter all blocks for this day" (`BulkTimeLogEntry.jsx`) per-row Timed checkbox misalignment against the Hours column — it lacked the label-above-input structure the Hours/Quantity fields have, so `items-end` on the row baseline-aligned it too low. Gave it a matching label + `h-10` wrapper (and the same for the Start Time field it reveals), and renamed the checkbox from "Timed" to "Timed Shift". |
| 2.0.1 | 2026-07-19 | sd@upturnist.com | Fixed Assignment block Timed Shift fields: Shift Start Time and Shift Duration `FormItem`s were stretching to match row height in the 2-column grid, so entering a duration (which adds preview text below it) caused the Start Time field's internal grid rows to redistribute the extra space, visually shifting it out of alignment. Added `self-start` to both `FormItem`s so they no longer stretch to the taller sibling. |
| 2.0.0 | 2026-07-19 | sd@upturnist.com | Added README.md with app summary/setup docs, versioning rule, and this History log; added version number to footer (read from `package.json`); reset baseline version to 2.0.0. |
