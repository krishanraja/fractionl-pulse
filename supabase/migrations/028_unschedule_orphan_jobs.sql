-- 028_unschedule_orphan_jobs.sql
--
-- Two scheduled jobs from a product that no longer exists fail on every run:
-- process-google-sheets-sync (every minute) and refresh-google-oauth-tokens
-- (hourly) returned 1,439 and 24 HTTP 500s in the 24 hours read on 2026-12-21,
-- because the tables they need (google_sheets_sync_log, google_oauth_tokens)
-- are not in this database. Neither name appears anywhere in this repository.
--
-- Removes the two schedules only. No table, row or function is touched.
-- Safe to run twice: a job that is already gone is not selected.
--
-- Not applied by any pipeline. Apply it in the Supabase SQL editor.

select cron.unschedule(jobid)
from cron.job
where jobname in ('process-google-sheets-sync', 'refresh-google-oauth-tokens');
