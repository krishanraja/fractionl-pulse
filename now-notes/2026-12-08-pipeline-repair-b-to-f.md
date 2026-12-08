# Pipeline repair B to F: built, migrations not yet applied

Status: the rest of the 2026-12-08 repair plan is on main as code and migrations
024 (health keyed by pipeline and source), 025 (atomic radar publish) and 026
(measurement revisions, export checkpoints). It also adds the `pulse-export`
function, the typed source registry, depth receipts on every DataForSEO
reading, radar paging past 1,000 documents, topics cursor paging and
machine-readable receipts from the audit and the input watch. None of it is
live: the migrations need applying and the functions deploying, in that order,
and both deploy tokens tried on 2026-12-08 (the GitHub secret and one pasted in
chat) were refused by Supabase as invalid.

Changed: see the commit. Order matters: apply 024, 025, 026 before deploying
ingest-signals, collect-trials, harvest-content-signals, generate-content-radar,
content-api, export-brief, prepare-dataforseo-jobs and pulse-export, or health
writes and the radar publish fail until the code and schema agree.

Next: with a working Supabase access token, apply 024 to 026, deploy the eight
functions, set PULSE_EXPORT_TOKEN, and read back /pulse-export/coverage.

North Star check (2026-12-08): holds.
