# db_scripts

Database scripts that `git pull` can deliver (the old `scripts/` folder is gitignored, so these live here).

| File | What it is |
| --- | --- |
| `apply-rent-type-snapshot.js` | One-off migration for v3.8.0: adds `rentTypeSnapshot` to `daily_time_logs` and `timesheet_lines` and backfills existing VEHICLE rows with each vehicle's CURRENT rent type (today's billing doesn't move). Idempotent; `--dry-run` writes nothing. |
| `apply-timesheet-period-key.js` | v3.11.0 migration: replaces the unique key on `timesheets` (customer, project, period start, period end) with a plain index so one customer/project/period can have several timesheets (one per assignment). Idempotent; `--dry-run` writes nothing. |
| `apply-billing-integrity.js` | v3.13.0 migration: adds `company_settings.monthlyRateBasis`, `timesheets.fullDayHoursSnapshot` / `monthlyRateBasisSnapshot`, `timesheet_lines.bundleBillingSnapshot` / `bundlePriceSnapshot`, and widens `invoice_items.quantity` / `unitPrice` to DECIMAL(14,4). Idempotent; `--dry-run` writes nothing. |
| `2026-10-v3.15-owner-payouts-vat.sql` | v3.14.0 + v3.15.0 plain-SQL change set (run as a script: `mysql -u <user> -p <db> < db_scripts/2026-10-v3.15-owner-payouts-vat.sql`, run once before using the new code): owner payout tables, `vehicles` payout columns, permissions; STEP 4 (v3.15.0) adds expense categories, expense / maintenance VAT and supplier columns. Not a script - see its header for run order. |
| `2026-10-v3.17-owner-module-switch.sql` | v3.17.0 plain-SQL change (run as a script after the 3.15 file): adds `third_party_settings.ownersEnabled`, the Settings > Third-Party Owners on/off switch (default off). The app also adds the column itself on first use. |
| `2026-11-v3.18-invoice-attachments.sql` | v3.18.0 plain-SQL change: adds the `invoice_attachments` table (several timesheet files per invoice, each with its own signed flag and signature date). Optional - the app creates the table itself on first use. Re-runnable (`CREATE TABLE IF NOT EXISTS`). |
| `2026-11-v3.19-assignment-quote-link.sql` | v3.19.0 plain-SQL change: adds `assignments.quoteId` (optional link to the quotation an assignment was booked from; deleting the quote unlinks it). Optional - the app adds the column itself on first use. Not re-runnable. |
| `rento_baseline.sql` | Fresh-install schema (64 tables, `CREATE TABLE IF NOT EXISTS`, no DROP). New installs / reference only - do NOT run on the live database. |

## Run (on the server, in the app folder, after a DB backup and `git pull`)
```bash
node db_scripts/apply-rent-type-snapshot.js --dry-run
node db_scripts/apply-rent-type-snapshot.js
node db_scripts/apply-timesheet-period-key.js --dry-run
node db_scripts/apply-timesheet-period-key.js
node db_scripts/apply-billing-integrity.js --dry-run
node db_scripts/apply-billing-integrity.js
```
It reads the DB login from the app's `.env`. Run it before anyone edits a vehicle's rent type (history can't be recovered once a type has changed). Run `backfill-operator-hours.js` last, as before.
