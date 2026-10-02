# change_scripts — files that are NOT deployed by `git pull`

`scripts/` and `RENT_CRON/` are gitignored in this repo, so changes to them never reach the server through git.
This folder holds the copies that go with release **v3.8.0** (and the 3.7.1 cron work). Copy them to the server by hand.

## Contents
| Here | Copy to (on the server, inside /var/www/rento-highway) | What it is |
| --- | --- | --- |
| `db_scripts/apply-rent-type-snapshot.js` | `scripts/` | One-off migration: adds `rentTypeSnapshot` to `daily_time_logs` and `timesheet_lines`, backfills existing VEHICLE rows with each vehicle's CURRENT rent type (so today's billing doesn't move). Idempotent, supports `--dry-run`. |
| `db_scripts/rento_baseline.sql` | `scripts/` | Fresh-install schema (64 tables, `CREATE TABLE IF NOT EXISTS`, no DROP). Only for new installs / reference — do NOT run on the live DB. |
| `cron_daemon/index.js`, `schedule-utils.js`, `columns.js`, `jobs/*.js` | the cron daemon folder (`RENT_CRON/`) | Cron fixes: last-day logs kept, per-job retry/backoff, per-assignment error isolation, expiry-email dedupe, generator INSERT column/value fix, rent-type snapshot written by the generator. |

NOT included on purpose: `.env` files, `node_modules`, the deploy `.bat`.

## Deploy order
1. Back up the database.
2. `git pull` the app (needs commit 067bc70 or later), `npm ci`/`npm install`, `npm run build`.
3. Copy the files above (e.g. `scp -r change_scripts/db_scripts/apply-rent-type-snapshot.js user@host:/var/www/rento-highway/scripts/` and the `cron_daemon/*` files into the server's `RENT_CRON/` folder (keep its `jobs/` subfolder)).
4. `node scripts/apply-rent-type-snapshot.js --dry-run`, then `node scripts/apply-rent-type-snapshot.js`.
   Run it before anyone edits a vehicle's rent type (history can't be recovered once a type has changed).
5. Run `node scripts/backfill-operator-hours.js` LAST, as before.
6. Set `APP_BASE_URL` / `NEXT_PUBLIC_APP_URL` in the app `.env`; keep `CRON_SECRET` and `SMTP_SECRET_KEY` identical in both `.env` files.
7. Set Settings -> Cron -> Timezone to Asia/Dubai (it defaults to UTC).
8. Restart both PM2 processes (app and cron).
