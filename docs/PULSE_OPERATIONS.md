# Pulse operations

**Owner**  Krish Raja owns the daily release, incident decisions and provider accounts. The responding engineer collects receipts, reproduces failures locally and proposes a bounded correction. Krish decides on a release, a charge, an account change, a dated correction or a method change. Do not send partner data through this pipeline.

**Scope**  Public index and measurement delivery. The clock below describes repository configuration. The local tests use synthetic sources, stubbed network calls and an in-process PostgreSQL database. They do not demonstrate a live scheduler, billing outcome, database deployment, provider availability or mailbox delivery.

## First five minutes

1. Determine the day due in UTC. Before 09:00 it is yesterday. From 09:00 it is today. Record the observation time, date, revision, run identifier and the first failing stage. A 202 response means work is in progress.
2. Compare `/api/health`, `/fwi-api/current`, the unique dated row in `/fwi-api/history?months=2`, the visible page and the feed. The Edge routes use the project's `/functions/v1` prefix. Check the date, method, band, components, coverage and any carried votes. A newer release before cutoff still requires an archive for the day due.
3. Open the exact dated link suggested by the API without JavaScript. Check the canonical URL, visible date, level, label, band, coverage and copyable citation against the dated row. Repeat for the preceding reading. If the latest homepage appears for both dates, keep the release blocked. A sign-in page or a correct title over a contradictory quote also fails.
4. Confirm the first score and the first citability record separately. The former is the number a reader can cite. The latter is the first ten-point assessment for the day. A repaired observation can improve future readings without altering either one.
5. Check the [status issue](https://github.com/krishanraja/fractionl-pulse/issues/61), its date, open incident labels and the latest successful deploy. On the approved operator surface compare ingestion, parent cron and alert receipts by **completion time and target date**. Confirm a real downstream outcome. A successful HTTP status or a skipped job alone proves little.
6. Record the reader impact and next eligible action. Stop duplicate or chargeable recovery attempts. If no truthful release exists, keep the last dated reading marked stale, suppress current advice and report the missing day. Escalate to Krish before an external action.

## Clock and owners

| UTC | Owner and responsibility | Evidence to check |
|---|---|---|
| 05:00 | Supabase prepares Google Jobs | One primary batch with six exact role tags and distinct task IDs. Verify the separate trial receipt. Any ambiguous response needs reconciliation. |
| 05:40 | Supabase collects trials | `collect-trials` owns the ordinary Wikipedia and Hacker News measurements. Look for a common complete week and measured HN counts. The paid trial batch has its own daily reservation. |
| 06:00 | Vercel runs the primary collection | One `ingest-signals` primary slot plus `daily-cron`. Confirm raw rows, held observations, source health, a committed dated score and the commentary acknowledgement. |
| 06:20 | Supabase refreshes commentary | Verify the coverage and score date against the source reading and check cache persistence. A cached or unavailable response cannot establish new evidence. |
| 06:40 | Supabase requests the first Vercel rebuild | Confirm the rendered title, date and feed against the public API. |
| 08:00 | Supabase runs `pg_cron_backstop` | One repair slot. Check missing inputs, health-only work and outstanding derivations. A stored score must be retained. |
| 08:40 | Supabase requests the second rebuild | Recheck rendered pages after recovery. Inspect the actual build result if the API and page differ. |
| 09:00 and 09:15 | UTC cutoff and GitHub publication check | Compare the public test result, the ten-point score, input receipt, committed daily line and issues. They serve different purposes. |
| 12:47, 17:47, 22:47 | GitHub checks the record and issue report | Check the first score, streak notice, visible status date, pin and monitored issues. A successful commit alone can leave yesterday’s report in place. |

For the separate Monday 07:00 UTC review, follow the [weekly audit and trial gate](WEEKLY_PIPELINE_AUDIT.md). Krish owns the open findings. A failed reporting step leaves earlier issues unresolved.

Before rollout, confirm that Vercel has `CRON_SECRET` configured and sends the expected bearer to the scheduled handler. Inspect presence and authentication status only. Both the daily path and its manual alias refuse callers without it, including during the scheduled hour. Missing configuration degrades health. If it is absent, hold this release and arrange the configuration with Krish. Never put the secret in an issue or a log.

The service-only `POST /fwi-api/trigger` is a manual collector path. It does not perform a full daily cycle. `triggered` is true only for a verified new collection. A duplicate returns false, pending work returns 202 and an unconfirmed result returns 502. Check stored receipts before acting on a timeout.

See `vercel.json`, migrations 008, 009, 018, 022, 023 and 20260811162916, and the two recording workflows. Verify the active jobs and UTC expressions with an authorised scheduler read before release. Inspect job names and status only. Job commands can contain credentials. If the only backstop finds the primary active, it returns 202. There is no third automatic collection. Inspect the terminal outcome before cutoff and escalate any remaining gap.

## Interpret the streak window

The daily diagnostic reports `outlook` from the metric block in [the North Star](NORTH_STAR.md). The operator issue shows this only after the daily record is confirmed. The latest possible start is the deadline minus the target plus one day. Each input must have at most three missing dates in its 30-day window. With no new misses, the fourth most recent miss leaves that window exactly 30 calendar days after it occurred.

The result is an earliest *possible* interval. It grants no days. Real movement, current releases and every other point must also pass. `noMissRoom` flags inputs whose known misses already occupy all three slots on the last possible start day. A later miss on or before that day rules out a timely finish with the present record and rules. If the evidence is incomplete the date is unavailable. Check delivery receipts and unresolved supplier errors first. Escalate a negative margin to Krish for target review. Never alter the dates, movement rule, weights or delivery denominator to recover a streak.

**Watch movement separately.** `movement_lost_if_flat_on` is the first date a daily source would lose variation if every subsequent delivery repeated the latest daily value. It uses the same one-decimal comparison and 28 calendar days as point 2. A blank date can mean the source is already flat, insufficiently observed or assessed against the separate 62-day official record. Check the row. One isolated change can stay visible for only 28 days. A permanent step to a new constant level leaves at most 27 days of contrast. Neither alone covers a full 30-day run. Check the underlying series for clipping and changes in role mix. An input that recovers delivery can still fail movement. Never manufacture variation, bypass a hold or equate this diagnostic with the profile median used in the score.

## Decide what can recover

Live collection can only describe the current UTC day. Jobs preparation, live trials and ingestion reject a different or repeated date before claiming a slot or calling a supplier. After midnight preserve the gap. Review already dated originals and the first score through the separate correction process. A historical search made today cannot establish yesterday’s delivery.

A daily repair reads every page of the stored day first. A missing, changed or overlapping page stops the attempt. A racing insert cannot replace a source. Reconcile it with the winning row and its health receipt before closing the incident. A privileged force request is a deliberate correction and bypasses that protection.

For a changed official release, retain both versions. Read the public series, compare the observation period, the raw value and the resulting vote, and check the supporting dates in `signals.metadata.official_record`. New monthly inputs retain up to 37 levels for Census and the corresponding prior-year levels as well for BLS. Recheck with `matchesMonthlyRecord`. An agency update can revise the entire reference window. Keep the first index entry, identify any affected citations, and record a correction separately if warranted. Never replace missing older rows with the current agency file. See the [September 2026 original, page 5](https://www.census.gov/econ/bfs/pdf/historic/bfs_2026m09.pdf) and [November annual revision notice](https://www.census.gov/econ/bfs/pdf/historic/bfs_2026m10.pdf).

`collect-trials` accepts a dated archive window only before the 26 October 2026 promotion. Its end date is exclusive, at most 90 days can be requested and existing observations are retained. A window containing a scored day returns 409 before any request, including a held observation. `backfill-historical` mixes estimates with old weekly sources. Its only remaining mode is an explicit preview. This still calls suppliers and may cost money. It stores no rows and triggers no calculation.

| Observation | Bounded recovery | Proof or escalation |
|---|---|---|
| Wrong Google Jobs batch | Check two disjoint sets of six US English searches. Public depth is ten and trial depth is 100. Exactly the limit is capped. A deeper reply, inconsistent request echo or mismatched task ID cannot supply that role. Keep partial public results marked degraded. Reconcile trial receipts separately. A missing legacy public request can use the original settings only when no explicit contradictory record exists. | Inspect provider and saved receipts with Krish. Never substitute the trial or submit a replacement to hide missing observations. |
| No Google Jobs acknowledgement | The functions settle this themselves, by asking DataForSEO for free which tasks carry our tag for the day. All six found: they are adopted. Some or all proven missing: only those are bought, once a day at most, by the 05:40 run or the 06:00 collection. The 08:00 slot never buys. Unclear: `submission_state` becomes `unknown`, nothing is bought and the input watch opens an `unconfirmed` alert that day. The manual path for a proven 401 still exists. | [How a lost receipt is settled](#how-a-lost-paid-receipt-is-settled). For an `unconfirmed` alert, look for the day's tags in the DataForSEO account. Krish allowed one automatic replacement a day on 28 December 2026 and authorises any purchase beyond it. |
| A live search or Trends receipt is uncertain | The private `live-collection` reservation precedes each POST. A later slot may reuse an acknowledged result through the guard or reconcile the exact same-day guarded row. Otherwise DataForSEO is asked, for free, whether it received the request. Received: the reply is lost and the reading is missing, and it is never sent again. Proven never received: it is sent once more if the whole input is still missing. Unclear: the run fails and nothing is bought. | Look for five expected live requests when all are enabled. Check each input and category. A missing role cannot use its aggregate. `lost_live_requests` in the run receipt names each request that was closed without a reading. |
| Missing, invalid or held observation | The second slot can read missing free inputs or retrieve prepared Jobs results. A hold is deliberate. Do not shop for a passing value. Trends can derive a missing vote from stored raw data. | A failed second attempt records the unresolved input. A held reading stays out until the ordinary confirmation rule can apply. Check the original as-of date on carried votes. |
| Source health write failed | Reapply the recorded status of a multi-row input or verify a single promoted measurement from guarded storage. Re-read source health. | A partial input stays degraded. Four context inputs count towards coverage but none votes. Compare 10 possible votes with 14 tracked inputs, never with the auxiliary raw or held rows. |
| One input flat or late | Inspect daily raw and normalized values, provider caps, observation windows and source-level means. Compare 27 of 30 delivered days and movement in 28 days. Official series use release dates, a three-month age limit and a 62-day movement window. | Inspect `input-bar` and `input-failure`, including a partial account refusal. A changed normalizer, new source or easier threshold is a method decision. Do not fill missing dates or silently change the scale. |
| Calculator or storage error | A regular v2 calculation has at most two attempts, separated by 1.5 seconds. A stored first result wins. On a failed correction the score, movers and audit history must roll back together. | Verify the actual dated row and its support. A dry run stores nothing. An unavailable score lookup cannot grant permission to write. Escalate contradictory evidence before any correction. |
| Missing or stale commentary | Preserve the dated number. Check cache date, valid-until, coverage and the separate generation receipt. | Do not retry a metered request after an ambiguous result. Check the existing refresh slot and ask Krish before additional generation. |
| Alert, status or log unavailable | Check the parent, the separate alert acknowledgement and the committed log. Investigate a missing reporter even when the public pages are green. | A provider ID shows acceptance only. Verify delivery with the authorised recipient. A missing or partial acknowledgement leaves the alert unconfirmed. |

The Vercel caller makes at most three transient ingestion attempts with 5 and 10 second waits. Each attempt can use at most 85 seconds. The combined ingestion budget is 210 seconds, including waits. Verify a host allowance of 300 seconds before relying on the full recovery path. Commentary, parent write, source lookup, alert and alert write have separate caps of 30, 5, 4, 15 and 5 seconds. An explicit suppression, invalid receipt or permanent refusal stops retries. The primary collector uses a 55 second per-source budget. A running slot younger than ten minutes prevents concurrent work. Older unfinished slots can be marked failed by conditional update. An uncertain metered request is sent again only when DataForSEO's own list proves it never arrived. Host execution limits can cut a run short. A timeout always requires receipt readback.

The parent uses one random cycle ID across its bounded transport retries. If the collector committed the day before its response was lost, it checks the saved votes, band, components and original calculation against the stored reading. Only the same invocation can resume from that receipt. The ID conveys no permission. The service caller check still applies.

A new invocation gets 202 for work in progress. A completed duplicate checks the actual receipts, including any expected alert, before returning a verified skip. An incomplete or conflicting cycle returns 503 and attempts to record a diagnostic skip. It never repeats commentary or an email. Check the original invocation. A skipped parent cannot stand in for completion. Loss of a custom header or an incomplete private query also warrants investigation.

Treat rows explicitly marked `synthetic`, `estimated` or `simulated` under the existing export convention as unmeasured. The named `provider_estimated_total` is still an observed search proxy. A duplicate of the same source, day and category contributes once. Conflicting copies are excluded. When a scheduled collector encounters a flagged voter in storage it stops before provider work. Krish checks the environment, input provenance, source flags, votes, receipt and revisions before approving any correction. Never change a flag to make a day qualify.

The local monitor and reader verify the same archived votes, level, method, source coverage and band. An early same-day publication still requires the previous day due at 09:00 UTC. Health needs one current check and success per weighted input, with success no later than the check. A duplicate, impossible timestamp or partial date is unverified. A current healthy source check can coexist with a carried vote because a late repair leaves the original publication unchanged.

## Notifications and closeout

Krish owns each escalation. The parent requests a critical alert for ingestion failure or a missing daily receipt and a warning for low coverage or unavailable commentary. The default low thresholds are below 75% coverage or fewer than ten healthy tracked inputs. Higher partial coverage stays visibly degraded. A same-day account refusal warrants attention on day one, even if other roles succeeded. Two consecutive misses open an input incident. Missing health evidence or a single pending miss must not close one.

By 09:00 UTC health requires a completed daily parent, a successful collection and evidence of commentary from that parent or the independent generation. A later collection alone cannot cure a missed primary or failed commentary. A missing parent still requires review after a successful backstop. An error that has a valid terminal receipt can be resolved by later evidence of that specific stage. A running attempt older than ten minutes or an incomplete history of receipts remains degraded. Health requests at most 100 relevant rows from the publication window and checks the exact total. More rows require operator review.

Before 09:00 UTC an early score and the previous due date share one health check. A failed notification, missing daily parent or absent commentary on the due day remains visible until resolved or the cutoff changes. Keep the incident open independently of health. The endpoint uses a rolling window.

A successful daily parent must match a single successful primary, with the same cycle ID on both sides and its times inside the parent run. Allow five seconds at either end for clock differences between services. This is a local operational allowance, with hosted clock skew unverified. Legacy pairs may both lack IDs. Old parents with start and end within five seconds were logged at completion. Require a matching completion without assuming a start time for those rows. A backstop or forced run cannot stand in for the primary.

The parent records the expected alert before delivery. Confirm the same date, incident ID, severity and subject, a positive acknowledgement, sender and message ID. A failure needs later acceptance for that incident. Legacy receipts without an ID match only other legacy receipts for the same day, severity and subject. Provider acceptance cannot establish inbox delivery. Never resend on an ambiguous response to chase green status.

The publication workflow checks public pages independently. Inspect `publication-check`, `input-failure`, `input-bar` and `citability` issues. An earlier error is resolved only by a later matching outcome. The notification helper checks open and closed receipts for the date and event before it comments. GitHub visibility delays still make duplicates possible. A run that failed to persist a score cannot announce a milestone. If neither a receipt nor an issue exists, the engineer escalates the blind spot to Krish for a decision. Never infer a pass from silence.

Close with the failed and recovered observations, UTC timestamps, remaining degradation, evidence link and revision. Verify a second clean cycle and the first-record log. A missed day breaks the streak. See [citability](CITABILITY.md) and [the target](NORTH_STAR.md).

### When a provider refuses a request

Only named failure categories, HTTP statuses and checked vendor codes should reach the daily failure summary. Keep raw payloads, diagnostics, account names and request URLs out of issues. For DataForSEO, look up the five-digit response code in the [official error table](https://docs.dataforseo.com/v3/appendix/errors/). HTTP 401, 402 and 403, and vendor codes 40100, 40104, 40200, 40201, 40203, 40204, 40207, 40208 and 40210 warrant an account check that day. A rate or concurrent request limit, partial result or timeout follows the two-day rule. A cost alert confers no spending authority.

The 05:00 Jobs receipt carries the failure category to the 06:00 and 08:00 watches. Only an actual HTTP 401 with an explicit empty task list and no contradictory supplier code is eligible for a new manual retry receipt. A message alone cannot establish that. Keep old rejected-auth receipts for reconciliation. The retired Mediastack collector and manual sample tools require HTTPS. A refusal of TLS ends that check.

### How a lost paid receipt is settled

`_shared/job-recovery.ts` and `_shared/dataforseo-requests.ts` ask the supplier two questions that cost nothing: [every request of the account in a time window](https://docs.dataforseo.com/v3/serp/id_list/), with the parameters we posted, and [the finished tasks nobody has collected](https://docs.dataforseo.com/v3/serp/google/jobs/tasks_ready/), with our tag. Live Trends requests have [a list of their own](https://docs.dataforseo.com/v3/keywords_data/id_list/).

"Missing" is a claim that has to be proven. All of these must hold: every page of the list was read, at least 15 minutes have passed, the list shows the same kind of request from an earlier day, no request of that kind is unlabelled, and every task ID we were given is accounted for. DataForSEO does not document how soon a new request appears in the list, and its sample answers do not show our tag, which is why the earlier day has to be visible first. If any part fails the answer is unknown.

A test lane purchase (depth 100) is adopted when it exists and never bought again.

### A day measured on fewer searches

Three inputs are made of several searches: Adzuna and Google Jobs of six roles, LinkedIn of four. Google Trends covers four terms. When some of them are missing the input still counts, as before. The collection receipt in `pipeline_runs.metadata` now says so: `partial_day` is true and `partial` gives, for each input, how many were measured, how many were expected and which are missing. This changes no reading, weight or score, and past receipts are left as they are.

### If the status lags the log

Check the publication job and the [record backstop](https://github.com/krishanraja/fractionl-pulse/actions/workflows/citability-record.yml) for the day due. A GitHub issue outage can follow a successful commit. Compare the recorded line, the current diagnostic and the open issues. A red publication check may have been reported successfully. The first score counts even if a later diagnostic differs.

- The two workflows share a concurrency group. Each later run first checks the committed line and any streak notice. The status needs a bot-owned thread assigned to Krish, the matching score and date in the heading, a matching `pulse-report` receipt and a verified pin. A missing pin alone can be repaired.
- Without that report, the backstop rechecks publication and inputs, updates the existing issues and retains an input receipt. It can raise incidents. It cannot start an investigation. On a primary run only, the first eligible new incident can start the existing bounded investigation. A refusal by itself and the delivery list never qualify.
- The issue reporter retries transient reads after 1, 3 and 9 seconds. Short server delays take precedence, up to 15 seconds per wait and 45 seconds of waits per reporter. The job has a 15 minute limit. Confirm writes by reading back the issue or comment. A partial list, an unconfirmed mutation, an ambiguous owner or a missing receipt needs attention.
- If the next scheduled report still fails, Krish checks issue permissions, the pin limit, ownership and the affected labels. Compare open and closed threads before taking action. A manually closed thread or a listing delay can affect duplicate detection. Keep the evidence and never force a second score. To roll back, restore both workflow files and their reporting scripts together. The earlier backstop will leave partial reporting to the owner.

## Rehearse without live services

Use a clean checkout, Node 22.15 or newer with native TypeScript stripping and the locked development dependencies. After installing dependencies the tests need no provider connection or environment file.

```sh
npm ci --no-audit --no-fund
npm run ops:verify
npx tsc --noEmit -p tsconfig.api.json
npm test
npm run lint
npm run docs:audit
```

Inspect the trace printed by `scripts/scheduled-ingest.test.mjs`. In the seeded NewsAPI outage the first publication has nine votes. The second slot recovers only NewsAPI and keeps that publication. The next day has ten fresh votes. Repetition leaves request counts and revisions unchanged. Check the fault cases for ambiguous requests, delayed writers, altered payloads and lost receipts. `scripts/publication-sql.test.mjs` exercises a failed correction, readback, rollback and reapplication in memory. The fixture loads the relevant schema subset. It does not reproduce the entire hosted database, scheduler or network.

After `npm run build`, run `npm run smoke:local`. The build tries two public reads and can render number-free pages offline. The rehearsal calls seven Edge handlers and the dated page with a synthetic database, rate allowance and answer stream. It exercises the same release assertions with local requests only. Look for the six role pages, dated citation, MCP replies and a completed answer. A fallback build can pass the rehearsal. Only public readback can show that a live page has the right figure.

Reserve `npm run smoke:release` for explicit live approval including potential spend. Even with `--skip-site` or a preview URL, it contacts production functions. It tests anonymous refusals and can submit one metered question. Do not repeat a timed-out request. Check the provider receipt first. Checking the corrections address only confirms the text on the page.

The following checks are separate. The first two read only the local log. Exit 3 from `--due` means recorded. Exit 0 means missing. The remaining commands read public services. The diagnostic is deliberately separate from recording.

```sh
node scripts/citability.mjs --due --json
node scripts/citability.mjs --recorded
node scripts/publication-check.mjs --json
node scripts/citability.mjs --json
```

A missing date, duplicate, truncated line or inconsistent total needs investigation. Preserve the original file. Never use `--record`, trigger endpoints, a live release smoke test, a deploy hook or a paid provider as a local health probe.

## Release and rollback boundary

### 23 December 2026 release record

[Release #133](https://github.com/krishanraja/fractionl-pulse/pull/133) landed at `27468e5`. [CI](https://github.com/krishanraja/fractionl-pulse/actions/runs/51451823064) passed 1,134 tests, 31 browser journeys, navigation without JavaScript and the built-site rehearsal. The database had a completed backup from 08:56 UTC. No writer or scheduled job was active at migration time.

| Production migration | Supabase version | Verification |
| --- | --- | --- |
| 029 daily publication | `20261223222156` | Checked collection indexes and publication access |
| 030 key limit | `20261223222158` | Active key trigger enabled |
| 031 revision evidence | `20261223222200` | Three write-order triggers enabled |
| 032 daily interpretation | `20261223222202` | One reservation per date |
| 033 export receipts | `20261223222204` | Service read returned the previous checkpoint |

The migration preserved 340 scores, 617 revisions and 17 prior receipts. The latest revision ID and receiver checkpoint both read 618. The previous pull covered 23 measured revisions, comprising 22 raw and 23 normalized values. The receiver logged 45 inserts and zero refusals. No prior receipt was marked checked retroactively. Do not infer the number of measurements from a gap between revision IDs.

The first edge job stopped before deployment because it ran tests without installing the locked dependencies. [Repair #137](https://github.com/krishanraja/fractionl-pulse/pull/137) restored the installation step and made workflow repairs recheck pending functions. Use the [deployment readback](https://github.com/krishanraja/fractionl-pulse/actions/runs/51453033458) to identify the versions actually served.

For routine verification run `npm run smoke:release -- --skip-metered`, `node scripts/publication-check.mjs --json` and `node scripts/citability.mjs --json`. The first command checks the live installation, including rejected requests and public tools. Only omit `--skip-metered` when explicitly authorised to send one model question. Never retry an uncertain model response automatically.

All 18 planned functions advanced to active versions. Gateway settings matched the repository. The live health endpoint was healthy, all 23 publication checks passed and citability measured 9.5/10. The remaining half point depends on input continuity. The release did not modify the daily record.

The live smoke run passed 19 checks. The single authorised Ask question ended before the second evidence read. HTTP 200 alone does not indicate completion. The original handler recorded no failure stage, so the exact cause remains unknown. The follow-up requires two structured provider fields and checks their content before assembling the public answer. An incomplete stream must still withhold completion. Verify with synthetic responses until a new paid check is authorised.

If this recurs, look for `Ask Pulse incomplete` in the function log. Check the provider termination for `provider_stream`, JSON shape for `advice_shape`, and prohibited claims for `advice_content`. For `evidence_refresh` or `evidence_changed`, recheck the public reading and roles. For `client_stream`, `cancelled` or `aborted`, check the connection and timeout. Never log a reader’s question, provider response or network address.

On the next ordinary cycle, verify the new daily reservation and revision, compare the posted raw and normalized counts against the acknowledgement, then check the saved citability line. Avoid forcing an extra ingest or backdating receipts.

### Rehearse on an empty branch

Check that the branch reference differs from production before any write. Inspect scheduled jobs immediately, disable them on the branch and verify the run history. Do not copy provider credentials or customer rows. The legacy bootstrap can stop at 013 because it secures a historical backup that a fresh project lacks. Never run 001 against production to repair a branch.

On 23 December 2026 the isolated rehearsal used the target table definitions, constraints, triggers, indexes and service permissions with synthetic records. A new branch lacked the service role’s existing table rights. Compare effective privileges with the target before testing. Verify a real service-role call and check that anonymous and signed-in publication are denied. Function grants alone cannot prove the handler works.

Apply 029–033 in order, reverse 033–029, then apply again. Check that a second submission retains the score, a repeated receipt stays unique, both free input aliases reject collisions, and the sixth active key and second daily interpretation are refused. Count revisions and receipts before and after rollback. Delete the temporary branch and verify its removal.

### Record the release decision

Record the candidate commit, UTC check time, operator, result and a link to restricted evidence for each row in the deployment record. Keep raw rows, credentials and recipient identifiers out of public logs. A green preview proves the web route can read the existing archive. The disposable SQL tests start from selected schema objects. Neither establishes the state of the hosted database.

| Step | Evidence to keep | Hold the release if |
| --- | --- | --- |
| Web preview | Status, score, band and date for the homepage, one historical reading and a restatement. Include a repeated date and an absent day. | A date silently changes, the band differs or estimated supply loses its label. |
| Hosted rehearsal | Confirm the project, restore point, isolated copy, job isolation and deployed versions. Run 029 through 033 in order. Rehearse the reverses with callers stopped. | A backup, grant, index, dependency or recovery check remains unverified. |
| Receiver | With pulls paused, compare the saved cursor, last receipt and highest committed revision with the destination. Record agreement and outstanding refusals. | A cursor or tally differs, a refusal remains unexplained or a pull is still running. |
| Production | Drain writers. Record each applied migration and service-only permission check. Verify the approved workflow permissions before merging the dependent handlers. | Any check fails. Keep callers paused and follow the applicable rollback section below. |
| First ordinary cycle | Compare the dated page, API, feed, revision and recipient readback. Record the scheduled publication result and the committed citability entry separately. | Delivery remains uncertain or any public surface quotes a different edition. |

Keep the last verified date visible during recovery. A dry run never counts toward the published streak.

**Deployment order.** A merge can deploy the site and functions automatically. The function workflow does not apply migrations. Separate approval is required before any remote schema, workflow permission, deployment, message, purchase or correction.

1. Rebase the proposed change on the destination revision and re-run all local checks. Compare the deployed method, service-only access, applied 017, 020, 022, 024 and 026 objects, existing jobs, function versions, environment names and scheduler timeouts. Verify the backups, pre-change nullability, grants and date-specific receipt counts without exporting raw credentials or partner data.
2. Rehearse [029](../supabase/migrations/029_daily_publication.sql) and [its reverse](../supabase/rollbacks/029_daily_publication.down.sql) in an authorised isolated copy. Verify each index definition and both input aliases. Check for conflicting measurement and hold pairs on the same date, duplicate slots or existing active reservations. Stop on a collision. Never delete evidence to make the migration fit. Confirm the service role can call `publish_fwi_v2` while public and authenticated users cannot. Verify no public status row reveals live request details.
3. After approval, drain overlapping work and apply the migration **before** releasing the dependent functions. Keep the versioned handler set together. Verify the new fallback workflow’s `issues: write` permission explicitly. Review the existing incident investigation job and its potential model cost before enabling workflows. Preserve service-role checks at the gateway and function boundary.
4. Observe the next ordinary cycle. Confirm the dated score, votes, health receipt, role movers, cache, both rebuilds, public surfaces and committed diagnostic. Use only readback unless a separate action is approved. If evidence diverges, stop the release and retain the prior public reading with its date.
5. To roll back, first drain callers and restore compatible site, API and function versions. Block any old path that could resubmit a paid request for the current day. Verify no active writers need the new procedure. Only then consider the reviewed reverse migration. It preserves measurement history, all receipts and nullable supply. Verify no unmeasured rows exist before separately considering a prior non-null constraint. Recheck public pages and the saved log. No rollback may backfill a perfect day or turn unmeasured supply into zero.

The private buyer exercise has a separate [synthetic replay](../scripts/fixtures/benchmark/README.md). No partner intake, cohort release, paid checkout or publication is enabled by this guide.

## Optional API keys

Keyed requests have a separate operational limit. The public score and history remain free to read anonymously. Krish owns account and usage incidents. A 401 requires checking the account or the status of the key. A 429 means the measured UTC quota is exhausted. If a receipt is uncertain, return a 503 and re-read usage before retrying. Do not cache account or keyed responses, log private values or request a key over email.

Rehearse [030](../supabase/migrations/030_active_key_limit.sql) in isolation on a disposable copy of the 001 and 015 schemas. Check for owners with more than five active rows and reconcile those without dropping any. The trigger serialises active inserts per owner at PostgreSQL READ COMMITTED. It leaves existing keys intact. Verify the isolation level, concurrent fifth-slot requests, one-time display, deletion acknowledgement, private response headers and the UTC rollover. The local test command is `node --test scripts/key-management.test.mjs`. Hosted identity and redirects require separate verification.

After explicit release approval, deploy the guard, the matching `manage-api-key` and `fwi-api` handlers, then the caller. To roll back, restore the previous caller and handlers before [removing only the trigger and function](../supabase/rollbacks/030_active_key_limit.down.sql). Recheck anonymous GET, account listing and usage. This returns to the earlier count check and its concurrency limitation. No key should be rotated, revoked or reissued as part of a rollback.

## Correction and export ordering

Migration 029 and the reader both require the v2 adjustment of −9.5 points using 28 days, 28 September through 25 October 2026. A different adjustment, a duplicate, misassigned or expired vote, or a missing carry disclosure blocks even a forced correction. Reconcile any mismatch against the original dated record before running a correction. Do not re-estimate the adjustment from a new sample.

Before inserting, 029 checks all three pillar levels and weights, coverage, the linked composite and the 500-draw band against the supplied votes. The database and the reader use the same rounding tolerances because stored votes have one decimal. Preserve the method order. Change the database checks, the calculator, the reader, the journal and their parity tests together for any approved method change. A service-role RPC still cannot certify a supplier, authorize a correction, or protect against direct administrative table writes. Use the guarded calculator and compare the dated source records first.

The export handler verifies score evidence in 031 revisions against the dated reading contract before returning a page. The earlier 026 journal omitted vote arrays. Preserve the original evidence level of those revisions. An invalid explicit list blocks the page without advancing a receipt. Keep the checkpoint, isolate the conflicting revision by ID, inspect its original and arrange an authorised reconciliation with the receiver. Skipping a revision can hide a withdrawal.

Krish owns the release and consumer reconciliation. Rehearse [031](../supabase/migrations/031_revision_evidence.sql) only after verifying the 026 trigger definitions, an uncached ascending identity sequence and a window to pause writers and downstream pulls. Confirm a consumer accepts the additional typed evidence in `provenance`. Run `node --test scripts/publication-sql.test.mjs supabase/functions/_shared/pulse-export.test.ts`. In a disposable PostgreSQL cluster, hold one source transaction open, write another source concurrently, poll by revision ID, then commit the first. Both rows must arrive. Test a corrected voter at the same overall score and coverage. Require one extra revision and no further revision on a clean replay.

After approval apply 031 before the matching export handler. Observe writer lock waits, completion by 09:00 UTC, revision lag and refused records. The transaction lock orders the two source tables for a low-volume daily job. It can hold up other writers, so keep provider calls outside database transactions. Treat an incomplete or older receipt as unresolved. Pause collection, publishing and export on blocked writes or unexpected delivery counts. Reconcile the affected date range by source, row and revision with the consuming store before advancing any cursor. Gaps in IDs alone can result from a rolled-back transaction.

Compare old and new keys on a corrected date, source, geography, category or signal type. A withdrawal carries identifiers and no values. The current observatory adapter counts it but cannot remove a value at its insert-only destination. Krish should quarantine any report based on the retired value, compare the affected dates and identities, and verify a correction with the receiving owner. A moved checkpoint alone cannot clear this hold. Never replay estimates as measured values.

To reverse, restore the export handler, pause writers and consumers, apply the [031 reverse](../supabase/rollbacks/031_revision_evidence.down.sql) and verify revisions and receipt counts. The earlier behaviour misses some evidence-only changes and permits out-of-order visibility. Keep pulls apart from writers and reconcile manually until corrected. The candidate changes future writes only. It cannot prove earlier consumers received every revision or reconstruct absent history.

## Commentary on a corrected day

The two callers at 06:00 and 06:20 UTC share a single `daily-interpretation` reservation for each publication date. The second caller may complete work if the first failed **before** making that reservation. A server error, timeout, unfinished run or lost write confirmation after reservation calls for human reconciliation. Check the provider and database with Krish. Keep the receipt even when no text is available.

Before reserving, confirm today's published reading and the role register. The generator checks the actual measured votes over the last fourteen days, including the median. It excludes held votes from the list of fresh sources. An absent 30-day comparison is allowed. A contradictory comparison is an error. The generator re-reads the dated evidence after the response and verifies the four stored entries. Source identities, input dates, votes, comparison, role distances, scores, band and coverage must still agree with the index. Search snippets can suggest a topic and do not count as index evidence. These checks do not certify the model's prose.

The explanation expires after twelve hours or when the evidence changes. A same-day correction with the same level can therefore leave the index visible and the interpretation unavailable. Never replace missing coverage with a model confidence estimate. The next eligible attempt is the following UTC reading. A failed interpretation degrades health until a verified generation or parent receipt confirms recovery. An expired card alone is an expected display state.

Rehearse [032](../supabase/migrations/032_interpretation_attempt.sql) after the existing schema and 004 cache columns. Confirm the private `pipeline_runs` policy, both callers, and a quiet UTC window with no earlier unknown attempt. On approval, pause those callers, apply the index before the generator and reader changes, then resume. Exercise `node --test scripts/interpretation-run.test.mjs scripts/insight-receipts.test.mjs scripts/monitoring.test.mjs` locally. A previous-format cache can block a second purchase for the rest of that date. For rollback, pause the callers, restore the prior generator and caller together, then use the [032 rollback](../supabase/rollbacks/032_interpretation_attempt.sql) if required. Preserve reservations and cache history. Confirm the last attempt before resuming either schedule.


## Recipient acknowledgements and correction holds

Krish owns delivery exceptions. The existing observatory job reads Pulse at 07:41 UTC. A later repair can miss that pull. Check the next named receipt before attributing a delay to a collector. The ordinary pull is the only writer needed. No local test requires an export credential.

1. Use `node --test scripts/export-delivery.test.mjs` against disposable PostgreSQL. It covers the 1,000-revision boundary, rollback gaps, stale retries, changed measurements, an expired vintage, malformed replies and a refused scale.
2. Before approving [033](../supabase/migrations/033_export_receipts.sql), compare each existing checkpoint with its most recent receipt, the highest committed revision and a destination readback. Check the last receipt’s `through` against the saved cursor. A mismatch can come from a late acknowledgement under 026. Stop and reconcile with the recipient. Never guess a cursor or mark an older receipt checked.
3. Rehearse deployment with the receiver paused. Confirm 031 and the new checked range functions, service-only grants, the receiver’s raw and normalized scale counts and ≤20 batches of ≤1,000 revisions. Existing unverified receipts stay unverified. Release 033 with its handler only after approval and verify a normal cycle in the recipient. There is no migration of old acceptance claims.
4. A 409 indicates a competing receipt, unexpected tally or unobserved cursor. A 503 or lost reply is uncertain. Read the named checkpoint and receipt first. An exact retry can succeed without a second write. A partial refusal can coexist with an advanced cursor. Check each affected date, category and scale at the receiver. An unresolved refusal or withdrawal is a reason to hold the dependent report. A later checked replacement can resolve the same identity. A new day, a different role, or the hold aging out of a bounded window cannot prove that the old value disappeared.
5. For rollback, pause the receiver. Restore the preceding function and [033 reverse](../supabase/rollbacks/033_export_receipts.down.sql) together. Preserve every receipt, checked marker and checkpoint. Verify counts and consumer agreement before resuming. The previous procedure does not protect against late acknowledgements. Keep callers serial during rollback and reconcile failures manually.

## A reader follows a citation

Krish owns publication and routing. A date identifies the **latest verified reading for that date**. A correction may change the number. Readers who need a particular edition should keep the text, retrieval time and change record alongside the link.

For a separately approved release, provision the public site URL for the database in `VITE_SUPABASE_URL` and its matching **anonymous** key in `VITE_SUPABASE_ANON_KEY` for the client build. The dated server function accepts this anonymous key or the project’s `VITE_SUPABASE_PUBLISHABLE_KEY` when the anonymous JWT is absent. Confirm the variable names on both the preview and production targets without retrieving their values. Verify an anonymous read of the score columns under the public access policy. Never substitute service credentials. Review function capacity and request costs before enabling the route. Stage the site, `/api/reading`, redirects and built `/dated-entry.js` together. Check these in an authorised isolated preview **before** switching citation producers.

- A plain `/` stays on the static page. `/?week=2026-10-26` takes one temporary redirect to `/reading?week=2026-10-26` and returns uncached HTML. Verify the 46 reading, its 42 to 51 band and source link against the archive. Repeat with scripts off. With scripts enabled, check the address returns to the original path, the date is unchanged and View latest and Back work. Check `view` and `role` survive the redirect.
- Confirm the latest carried date and a restated historical example such as 18 May 2026 with its estimated supply label. A bad or repeated date returns 400. A missing observation returns 404. Unverified data, read failure or absent settings return 503. Check one anonymous request per document and the four second upstream deadline. Never cache that response as a permanent number.
- The local tests exercise the web handler and route configuration. Only a hosted check can confirm platform redirect order, exact query forwarding, runtime settings, cache and crawler behaviour. If a citation opens the wrong day or returns 5xx, pause promotion, compare the anonymous row, raw HTML, dated API response and enhanced screen, and roll back as a unit to the previous compatible site and producers. Retain the dated archive. Do not redirect missing dates to today.

## Public API, agent access and rollback

Krish owns release approval and external verification. A responder can reproduce all of the checks below locally. The five public index reads and the four hosted tools need no key. Do not use an ingest trigger to test public availability.

1. Run `node --test scripts/agent-discovery.test.mjs scripts/mcp-*.test.mjs scripts/publication-exports.test.mjs`. Run `npm run docs:audit` and `npm run build`, then `npm run smoke:local`. The build attempts public reads. The rehearsal uses only the built files, local handlers and synthetic records.
2. For an approved release, verify the database and public read prerequisites first. The local `fwi-api` accepts GET and HEAD for readings and history. A POST sent to either read route receives 405 before key accounting. Migrate any client using POST there. Keep the service-only trigger separate.
3. Release the current score, history, role, feed and weekly brief handlers together before switching the MCP adapter. Verify `meta.fullCitation` and `meta.citationUrl`, history dates, `week.compared_with`, `votes_cast` and `insights_generated_at`. A missing interpretation should have null times and an empty array. Check the [dated page](#a-reader-follows-a-citation) before promoting its links.
4. Run the [documented MCP request](MCP_TOOL.md#send-a-current-request) against the intended host. Compare its date, level, band, coverage and citation with REST. Confirm the brief text matches the JSON observations and exact comparison dates. Older agents may need the legacy handshake. Never forward credentials from a caller to the public data functions.
5. Switch the manifest and [OpenAPI description](../public/openapi.json) with the site. Verify both return JSON and that the manifest URL resolves to the five GET routes. Discovery must never advertise a service trigger, account action or private benchmark. A 200 HTML shell fails this check.

If a reader receives conflicting evidence, withhold the quote and record the date, URL, HTTP status and missing field. Keep the first daily score intact. Roll back the site discovery files and agent adapter before the corresponding read handlers. Restore a compatible release as a unit. Leave archived readings, evidence, provider reservations and revision receipts in place. Never replay collection or deduct another usage allowance to repair a document.
