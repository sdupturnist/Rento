-- ============================================================================
-- Schema changes — 15 Sept 2026
-- Feature: multi-timesheet invoices (select several approved timesheets from
-- the same customer+project and combine them into one invoice).
--
-- This is the ONLY schema change from today's session — everything else was
-- query/logic-only. `CREATE TABLE IF NOT EXISTS` is standard MySQL (unlike
-- `ADD COLUMN IF NOT EXISTS`, which is MariaDB-only — see sql_changes.sql's
-- own header note from 14 Sept), so this is safe to run directly, and safe
-- to run more than once (idempotent).
--
-- The app also does this automatically on first use, lazily, via
-- ensureInvoiceTimesheetsTable() in src/app/lib/invoice-schema.js — running
-- this script by hand is only needed if you want the table to exist ahead of
-- time (e.g. before your first deploy, or to inspect the schema up front).
-- ============================================================================

CREATE TABLE IF NOT EXISTS `invoice_timesheets` (
    `id` INT NOT NULL AUTO_INCREMENT,
    `invoiceId` INT NOT NULL,
    `timesheetId` INT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`),
    -- A timesheet can only ever belong to ONE invoice (matches the existing
    -- one-timesheet-can't-be-double-invoiced rule) — this is what actually
    -- enforces that at the database level for the new multi-timesheet path;
    -- `timesheets.status` staying out of 'INVOICED' is what enforces it for
    -- the app's own read path.
    UNIQUE KEY `invoice_timesheets_timesheetId_key` (`timesheetId`),
    KEY `invoice_timesheets_invoiceId_idx` (`invoiceId`),
    CONSTRAINT `invoice_timesheets_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `invoices` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `invoice_timesheets_timesheetId_fkey` FOREIGN KEY (`timesheetId`) REFERENCES `timesheets` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Notes:
--
-- 1. `invoices.timesheetId` (the existing single-column FK, with its own
--    UNIQUE constraint) is UNCHANGED and NOT deprecated — every invoice,
--    single- or multi-timesheet, still has it set to its "primary" (first
--    selected) timesheet. This is what keeps every existing report/query/
--    integration that reads `invoice.timesheetId` working with zero changes.
--    The full set of linked timesheets (1 or more) lives in this new table
--    instead; for a single-timesheet invoice, that's just one row here
--    matching the same id already on invoices.timesheetId.
--
-- 2. No backfill is needed or provided for existing invoices created before
--    this table existed — the application code always falls back to reading
--    `invoices.timesheetId` directly whenever no matching `invoice_timesheets`
--    rows exist for an invoiceId, so old invoices keep working unchanged
--    without ever getting a row in this table. If you'd prefer old invoices
--    to also have an explicit row here (e.g. for a report that only ever
--    queries invoice_timesheets and never falls back), run this once:
--
--    INSERT INTO invoice_timesheets (invoiceId, timesheetId, createdAt)
--    SELECT id, timesheetId, createdAt FROM invoices
--    WHERE timesheetId IS NOT NULL
--      AND id NOT IN (SELECT invoiceId FROM invoice_timesheets);
--
--    This is NOT required for the feature to work — only do this if you
--    specifically want it.
