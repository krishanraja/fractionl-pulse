---
repo: krishanraja/fractionl-pulse
product: Pulse by Fractionl
as_of: 2026-12-23
head: cd8e740
lifecycle: live
production_url: https://pulse.fractionl.ai
state_doc: docs/DOCUMENTATION_GOVERNANCE.md
history_log: docs/history/LOG.md
truth_files: [public/product-truth.json, public/llms.txt, public/.well-known/ai-plugin.json]
authority_order: [production readback, runtime code and applied database state, docs/CORPORATE_STRATEGY.md, public/product-truth.json, task-specific guides under docs/]
steward: https://github.com/krishanraja/ai-harness/blob/main/docs/steward/RUNBOOK.md
never_publish: [the product name and its domain, the index name and abbreviation, the current score or label, any named data source or provider, pricing hypotheses and validation targets, Supabase project ids, credential and secret names, alert mailbox addresses, per-provider spend figures]
---
# Pulse by Fractionl: where it is right now

## What it is

Pulse is the independent market instrument for fractional leadership: a free, public 0 to 100 Fractional Working Index (FWI) that shows whether demand for fractional C-suite leaders is expanding, which roles are moving, and how strong the evidence is. Ten inputs, one vote each, feed three pillars (Demand 50%, Supply 20%, Culture 30%); the score is recalculated after each successful daily ingest and read through a weekly brief and seven-day role windows. It is a React and Supabase build on Vercel: edge functions collect and normalise the inputs, a public REST API and a hosted MCP server serve the reading to people and agents, and per-source health, completeness and provenance are published next to the number. Published by Fractionl, not an official index. The commercial hypothesis, a private cross-partner benchmark for specialist fractional-talent firms, is not live (`docs/CORPORATE_STRATEGY.md`). Method v2 has been the published reading since 2026-10-26 (whole number with a band, one vote per source); `docs/CITABILITY.md` holds the rulings.

## Who it is for and why it matters for Mindmake

Pulse sits under the Mindmaker LLC (United States) and Mindmaker Ltd (United Kingdom) umbrella, published under the Fractionl name; Mindmake does not sell it. Its audiences and buyer are in `docs/CORPORATE_STRATEGY.md`. For Mindmake it is proof. The room_face buyer (`control-center/docs/ICP.md`: a senior leader at a PE or VC backed media, adtech, publishing or data business, quietly behind on what is coming) runs or funds a data business, and an independent index with a daily pipeline, published methodology, per-source health, a public API and an MCP server is what that business would scope as a quarter's work for a team. One person built it and runs it with AI, in public, with the failures left in.

Angles a writer can use (the registry anonymises this repo; say "a side build", never the name):

- **The honest instrument.** Every reading carries its completeness and per-source health; history that was estimated carries an explicit "simulated estimate" label (`docs/WEEKLY_PIPELINE_AUDIT.md`, `docs/audit-baseline.json`).
- **Read the body, not the status code.** Two collectors were dead for weeks while every run reported success; the weekly audit exists because "a pipeline that reports success while writing nothing has failed."
- **Inputs must measure the thing.** Eight of 16 weighted inputs had never moved, and 7 of 7 Guardian "fractional" matches were cricket and jets; the entry gate now checks relevance before an input can join (`docs/CITABILITY.md`).
- **Discipline about claims.** The repo's rules forbid calling the index first, only, real-time or predictive (`docs/DOCUMENTATION_GOVERNANCE.md`).

Objection it answers: "One person with AI can prototype, but cannot run a data product." Here is one that has collected daily since June 2026, with its audit trail in the open.

## Where it is right now (as of 2026-12-23)

<!-- north-star-state {"week_of": "2026-12-21", "week_target": 1, "current": 0, "current_as_of": "2026-12-21", "current_source": "docs/citability-log.jsonl", "urgency": 5, "urgency_reason": "0 with no movement for more than 14 days; the streak cannot start while serpapi_linkedin reads a constant 100"} --> **North Star number: U5, stalled.** Days in a row at 10/10 citability: 0 of 30, short by 30. The 16 December 2026 deadline was missed and the streak has not started. New ladder: 1 in the week of 11 January 2027, 30 by 15 February 2027. The latest daily score, 2026-12-22, is 9.5/10 (reading 49, band 44 to 54); nine of the ten points score 1 and point 2 (every input delivering and moving) holds the rest. Two things stop it. **Delivery:** `serpapi_linkedin` 17 of 30 days (clears 2027-01-03), `trial_wikipedia` 26 (2026-12-25), `trial_trends` 22 (2027-01-16). **Movement:** `serpapi_linkedin` has read exactly 100 for 28 days, so point 2 fails even once delivery clears. With no further miss and the movement fault fixed, the streak starts on 2027-01-16 at the earliest and reaches 30 days on 2027-02-14 (computed from the log).

- All 18 planned functions deployed. Health and 23 publication checks passed. Citability measured 9.5/10. One live Ask stream stopped early. Structured output and incomplete-stream handling passed synthetic checks without another paid request. (2026-12-23)
- Production migrations 029–033 passed readback. The first edge job stopped before deployment because its test step lacked dependencies. The workflow now installs the locked packages and retries pending functions on a workflow repair. (2026-12-23)
- Rehearsed migrations 029–033, reversal and reapplication on isolated Supabase with synthetic records. Verified the existing receiver checkpoint. Checkpoints stays separate from the public index. (2026-12-23)
- The current API citation points to the verified archive date. No score, method, source or schema changed. (2026-12-23)
- Added a read-only dated citation route and archive checks so a past link cannot silently show the latest score. (2026-12-23)
- Checkpoints is ready for local evaluation with invented placement records. The guide in scripts/fixtures/benchmark/README.md covers verification, correction, suppression, withdrawal and restart. The public reader and collection schedules are unchanged by this increment. The recorded 23 December score is 9.5 with zero perfect days. (2026-12-23)
- Krish approved the Google Trends guard change on 2026-12-23. From the reading of 24 December 2026 the anomaly guard judges Google Trends on no spread narrower than its own unit, 10 points. Replayed on six held days, two would have been scored (17 and 22 December) and four stay held. (2026-12-23)
- The 22 December reading published at 06:00 UTC behind the service-role guard (49, band 44 to 54, 10 of 10 publication checks), and the 05:40 trial collection arrived too. The daily publication check now ends red when any of its reporting steps fails. (2026-12-22)
- The 22 December rule changes are on `/changelog` and `/methodology`, and the 08:00 backstop can no longer change a reading already published that day; it calculates one only when the day has none. (2026-12-22)
- Every function that spends money or sends an alert refuses any caller but the service role; the 08:00 backstop collects only the scored inputs the 06:00 run missed; a late Wikimedia day no longer costs a day; and pull requests run both type checks, lint, all unit tests, the content and docs checks and the build. (2026-12-22)
- `trial_wikipedia` asks each page up to three times on a 429, a 5xx or a dropped connection before it gives up; any other answer is still taken as given. (2026-12-21)
- Desktop and mobile dashboard checks now cover missing evidence and recovery to a dated reading. These checks used fixtures, not the live pipeline. (2026-12-20)
- The daily check, the scorer and the weekly audit judge the day whose reading is due (from 09:00 UTC, `scripts/publication-day.mjs`), so a late run no longer costs a point. Deploys diff from the last successful deploy and fail instead of rolling production back. All 23 repository functions were deployed from main on 2026-12-08 (`docs/history/LOG.md`) and the Radar set again on 2026-12-14 (run 49354684517). (2026-12-19)
- `/answers`, `/methodology` and `/changelog` are live, and the Markdown copies read back (`/methodology.md` and one answer) answer 200 as `text/markdown` (read 2026-12-21). `middleware.ts` counts AI crawler visits only once `AEO_CRAWLER_TOKEN` is set; whether it is set is unverified. (2026-12-21)
- **Lifecycle: live.** The index has a reading for every one of the last 30 days, completeness 0.84 on 2026-12-21 against a 0.85 target. **Live surfaces:** the public FWI with its three pillars, six US-scoped role pages, the weekly brief, Ask the Index, public REST endpoints, four hosted MCP tools, `/answers`, `/methodology`, `/changelog`, discovery files, optional accounts and free operational API keys.
- **Watching:** issue #61, "Pulse status (rewritten daily)", is the live status; an incident files its own issue and one bounded Claude investigation. No scheduled Claude session exists for Pulse (scheduled tasks listed 2026-12-21). Schedule (readback 2026-09-21): Vercel ingest 06:00 UTC, Supabase backstop 08:00, trial collection 05:40 and 06:30, daily publication check.
- **Inputs:** ten in the composite since 2026-10-26; nine that never moved were retired at that seam. `trial_brave_news`, `trial_brave_web` and `trial_reddit` pass gate checks 0 to 5 and are ready for a ruling (weekly audit, issue #122). `sec_exec_transitions` and the JOLTS anchor are collected at zero weight.
- **Validation offer, not revenue:** Founding Benchmark Partner, application only (`src/pages/Pricing.tsx`). Benchmark Membership and Enterprise are Conditional on partner-data gates that do not exist; partner ingestion, cohort dashboard and billing are Planned (`public/product-truth.json` `not_live`). Legacy consumer subscription, Stripe checkout and waitlist code stays in the tree and is not an offer.

## What changed recently

- 2026-12-22 The Methodology drawer still said the 08:00 run happens only if the first fails, and a failure to update the input-bar issue, the citability record or the status issue showed as a passing run.
- 2026-12-22 #127 let the Wikipedia window end up to two days earlier without a changelog entry, and let the 08:00 run recalculate a day the site had already published. In a local run with every network call stubbed, the old code recalculated a published day and left a day with no reading empty; the new code does neither.
- 2026-12-22 the public key shipped in the website was enough to start a paid collection or send an alert email, a single input failing at 06:00 was never tried again, a change to a shared file left indirect users undeployed, and an unknown address answered 200 with the home page.
- 2026-12-21 2026-12-21 One busy answer failed the whole Wikipedia reading, so the last one was carried and the AI observatory's weekly report held on `pulse_not_collected`. The stored error was not read, so a passing failure is the likely cause, not a proven one.
- 2026-12-21 Waiting for January would not have started the streak. The notes followed delivery dates, but `serpapi_linkedin` also stopped moving (first flagged in the 2026-12-20 score): its scale tops out at 10,000 profiles, the smallest role now counts about 45,000, and every role reads 100 every day.
- 2026-12-20 An empty score feed can no longer turn the fallback zero into a contracting market on the dashboard. Stale readings carry a warning.
- 2026-12-19 GitHub ran the 09:15 check up to 20 hours late, before the 06:00 ingest, and recorded 2026-12-11 to 2026-12-14 and 2026-12-16 at 8/10 with "missing: <that day>"; once the streak can start, one late run would have reset it. Those past lines are left as written.
- 2026-12-15 AI assistants can read each public page as Markdown with exactly the words people see, and the site can count which assistants read it.
- 2026-12-14 This protects evidence consistency: a failed or stale publish can no longer replace a complete generation. The live citability streak was not remeasured.
- 2026-12-09 both secrets that blocked the 2026-12-08 closeout now work, so merged function changes deploy on merge again and ai-observatory needs no further wiring. The tokens Krish pasted into the 2026-12-08 session (two Supabase, one GitHub) are to be revoked.
- 2026-12-08 Pulse's measurements reach Control Center only through the observatory pulling pulse-export, so Pulse needs no Control Center caller or token of its own.
- 2026-12-08 migrations must be applied before the functions deploy (ingest-signals, collect-trials, harvest-content-signals, generate-content-radar, content-api, export-brief, prepare-dataforseo-jobs, pulse-export), or health writes and the radar publish fail until schema and code agree.


## What is next and what is waiting on Krish

- Next (2026-12-23): Verify the first scheduled publication and receiver receipt against the release record in docs/PULSE_OPERATIONS.md.
- Hold: the dashboard fix of 2026-12-20 (#121) was tested on fixtures only. Cleared by opening https://pulse.fractionl.ai and checking that its score and date match `/fwi-api/current`; any session with a browser can do it.
- Decision for Krish: whether to adopt the peer-relative test as the data-quality §5 floor rule; both absolute bands are structurally unreachable (`docs/DATA_QUALITY_STRATEGY.md`, commit `12bad4f`).
- Decision for Krish: whether to re-specify the `sec_exec_transitions` collected value as a 7-day filing count instead of the 90-day count, with an effective date and no restatement; proposed in `docs/DATA_QUALITY_STRATEGY.md`, re-run at n >= 30 weeks (about 2026-12-28).
- Decision for Krish: whether to remove the now unused Podchaser secrets from Pulse's Supabase project, with the secret rotation.
- Decision for Krish: the Apify allowance behind the GoFractional collector (a rejected proxied run is retried once without a proxy, which does not address the allowance).
- Decision for Krish: the commercial gate of 31 October 2026 (`docs/CORPORATE_STRATEGY.md` section 8) passed with no result recorded here: 25 conversations, 10 letters of intent, 5 paid pilots. The strategy says to reposition or stop the paid benchmark if it fails. Krish records the counts, sets a new gate, or stops the offer.
- Decision for Krish: `docs/FLEET_WIRING.md` and the governance ownership map still say "Mindmaker OS"; the OS was renamed Mindmake on 2026-08-29. Renaming is a naming call, not drift the steward resolves.
- North Star check (2026-12-23): holds.

## Read next

The authority order is the truth hierarchy in `docs/DOCUMENTATION_GOVERNANCE.md`: production readback, then runtime code and applied database state, then the documents below.

0. `AGENTS.md`: entry file; carries the canon block rendered from `krishanraja/ai-harness`, which the steward never writes.
1. `docs/DOCUMENTATION_GOVERNANCE.md`: which statement wins, the status vocabulary, the reconciliation checklist.
2. `docs/CORPORATE_STRATEGY.md`: canonical commercial strategy; commercial claims are Krish's.
3. `public/product-truth.json`, `public/llms.txt`, `public/.well-known/ai-plugin.json`: the machine contract agents fetch before quoting.
4. `README.md`, `docs/TECHNICAL_SPEC.md`, `docs/DATA_SOURCES_ROADMAP.md`: scope, schedule, schema, sources (the roadmap's database side was last read 2026-08-11).
5. `docs/CITABILITY.md`, `docs/DATA_QUALITY_STRATEGY.md`, `docs/WEEKLY_PIPELINE_AUDIT.md`: the 10-point checklist and rulings, the improvement programme, the audit runbook.
6. `docs/AGENT_BRIEFING.md`, `docs/AUTONOMOUS_GTM_PLAYBOOK.md`, `docs/SALES_PLAYBOOK.md`: what an agent may say and do.
7. `docs/AGENT_INTEGRATION.md`, `docs/MCP_TOOL.md`, `docs/DESIGN_SYSTEM.md`, `docs/FLEET_WIRING.md`, `docs/ANSWER_HUB.md`: API, MCP, interface, wiring and answer hub contracts.
8. `docs/NORTH_STAR.md` and `docs/MONETIZATION_STRATEGY.md`: short views of the strategy; both name `CORPORATE_STRATEGY.md` as canonical.

## Do not trust

- `public/product-truth.json` `production_snapshot` and the readback notes in `docs/DATA_SOURCES_ROADMAP.md` section 1 as a current reading: dated 2026-08-11. Fetch `/fwi-api/current` and query `data_source_health`.
- "Twenty tracked inputs" in `public/.well-known/ai-plugin.json`, and `tracked_inputs: 20` in `public/product-truth.json` without its note: that is method v1. Ten inputs vote since 2026-10-26 (`supabase/functions/_shared/fwi-method.ts`). The next change to the public discovery files corrects the plugin text.
- `docs/TECHNICAL_SPEC.md` section 11 "Recent Major Changes": a partial list kept as history; `git log` is the record.
- `meta.nextUpdate` in `/fwi-api/current`: a legacy next-Sunday marker, not the next ingest time (`docs/AGENT_BRIEFING.md`).
- The `as_of` date as evidence that everything was re-read: the commercial, fleet-wiring and design sections rest on their own earlier dates, and the five stale stamps the digest lists were not re-read.
- Earlier history of all of the above is in `docs/history/LOG.md`.
