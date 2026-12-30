---
repo: krishanraja/fractionl-pulse
product: Pulse by Fractionl
as_of: 2026-12-30
head: 1fd6a90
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

## Where it is right now (as of 2026-12-30)

<!-- north-star-state {"week_of": "2026-12-21", "week_target": 1, "current": 0, "current_as_of": "2026-12-21", "current_source": "docs/citability-log.jsonl", "urgency": 5, "urgency_reason": "0 with no movement for more than 14 days; the streak cannot start while serpapi_linkedin reads a constant 100"} --> **North Star number: U5, stalled.** Days in a row at 10/10 citability: 0 of 30, short by 30. The 16 December 2026 deadline was missed and the streak has not started. New ladder: 1 in the week of 11 January 2027, 30 by 15 February 2027. The latest daily score, 2026-12-29, is 9.5/10 (reading 48, band 44 to 52); nine of the ten points score 1 and point 2 (every input delivering and moving) holds the rest. Two things stop it. **Delivery:** `serpapi_linkedin` 21 of 30 days (clears 2027-01-05), `trial_wikipedia` 25 (2027-01-09), `trial_trends` 21 (2027-01-20). **Movement:** `serpapi_linkedin` has read exactly 100 for 28 days, so point 2 fails even once delivery clears. With no further miss and the movement fault fixed, the streak starts on 2027-01-20 at the earliest and reaches 30 days on 2027-02-18 (computed from the log).

- The new scoring (method v3) is built, tested and on main, switched off. It raises the LinkedIn ceiling to 1,000,000 profiles and holds a missing LinkedIn or Adzuna role at its last answer for up to seven days. On the 28 days to 30 December it cuts the index's average daily change from 1.6 to 0.6 points, and the link previews at -8.2 points. LinkedIn passes the movement check. Adzuna still fails it, as it does today, because its CFO role sits at 100 and its CRO role did not move. Krish ruled on 30 December that it goes live on 11 January. Migration 034 is applied to production, and no published number changed. On the North Star: This removes the LinkedIn block on the streak only if it goes live on 11 January; the following Monday is one day too late for the 15 February deadline. Separately, missed deliveries already point to 20 January as the earliest start, so the deadline is at risk either way. (2026-12-30)
- The alert email now checks whether the day's reading was published before it says what failed. A published reading gives a warning that names the reading; only a missing or unconfirmed reading is marked critical. The run is still recorded as failed. On the North Star: This does not move the citability streak. (2026-12-30)
- The longer LinkedIn time limit merged on 30 December (#158). The free replay of new scoring rules for LinkedIn and Adzuna is done and written in docs/DATA_QUALITY_STRATEGY.md section 7. Scoring LinkedIn against its own past fails: a steady climb always scores about 66. A higher ceiling moves slowly, 81.3 to 83.5. Holding a missing Adzuna role at its last answer for up to seven days halves the index's average daily change, from 1.6 to 0.8 points, and leaves its level the same. No method or published number changed. On the North Star: The streak cannot start until the LinkedIn input can move, and a start after 17 January misses the 15 February deadline. (2026-12-30)
- The "Daily ingest failed" emails of 28, 29 and 30 December came from our own 25 second limit on four paid LinkedIn searches that now take 10 to 24 seconds or longer; those of 24 and 25 December came from the same limit on Google Trends, already raised. The reading was still published each day. The LinkedIn limit is now 50 seconds, and the free check on a lost answer has 25 seconds in place of 10. Tested with stand-ins, not deployed, not yet seen against the real supplier. Finding, not fixed: Adzuna answered for all six roles on only 13 of the 66 days from 26 October to 30 December (HTTP 503 in the receipts since 22 December). The method averages the roles that answered, so the input's vote ran from 29 to 77.5. With each missing role held at its last value for up to 14 days it runs from 46 to 54. The largest effect on one day's index was 5 points (13 December), and the rounded index differs on 39 of 66 days. Changing this is a method change and needs Krish's ruling. On the North Star: This protects the delivery half of point 2; the streak still cannot start until the LinkedIn scale is changed. (2026-12-30)
- The code is written and tested with a made-up supplier. It is not deployed and has not met the real DataForSEO. When the answer to a paid request is lost, the functions now ask DataForSEO, for free, whether it received the request. If it did, the result is used and nothing is bought. If it provably did not, the missing part is bought once, at most once a day (Krish said yes to this on 28 December 2026). If the answer is unclear, nothing is bought and an alert is raised the same day. A day on which some searches of an input failed is now marked `partial_day` in its collection receipt. No reading, weight, score or past record changed. No migration is needed. (2026-12-28)
- **Lifecycle: live.** The index has a reading for every one of the last 30 days, completeness 0.84 on 2026-12-21 against a 0.85 target. **Live surfaces:** the public FWI with its three pillars, six US-scoped role pages, the weekly brief, Ask the Index, public REST endpoints, four hosted MCP tools, `/answers`, `/methodology`, `/changelog` (Markdown copies read back 2026-12-21; `middleware.ts` counts AI crawler visits only once `AEO_CRAWLER_TOKEN` is set, unverified), discovery files, optional accounts and free operational API keys.
- **Watching:** issue #61, "Pulse status (rewritten daily)", is the live status; an incident files its own issue and one bounded Claude investigation. No scheduled Claude session exists for Pulse (scheduled tasks listed 2026-12-21). Schedule (readback 2026-09-21): Vercel ingest 06:00 UTC, Supabase backstop 08:00, trial collection 05:40 and 06:30, daily publication check.
- **Inputs:** ten in the composite since 2026-10-26; nine that never moved were retired at that seam. `trial_brave_news`, `trial_brave_web` and `trial_reddit` pass gate checks 0 to 5 and are ready for a ruling (weekly audit, issue #122). `sec_exec_transitions` and the JOLTS anchor are collected at zero weight.
- **Validation offer, not revenue:** Founding Benchmark Partner, application only (`src/pages/Pricing.tsx`). Benchmark Membership and Enterprise are Conditional on partner-data gates that do not exist; partner ingestion, cohort dashboard and billing are Planned (`public/product-truth.json` `not_live`). Legacy consumer subscription, Stripe checkout and waitlist code stays in the tree and is not an offer.

## What changed recently

- 2026-12-27 Four small faults on the live site were fixed (a band reading "91 to100", data coverage on a phone, the share card wording, the design notes); no number or source changed.
- 2026-12-27 Tests now cover every band that can stand at an end of the scale, all five levels at seven phone widths, and the words on the share card.
- 2026-12-26 Pulse got a new look on every page (pink chart paper, one 0 to 100 scale, one typeface); no number, source, account or price changed.
- 2026-12-26 Ten dashboard components that no page had used for months were removed with their styles. The browser no longer asks Google for a font.
- 2026-12-24 Seven guides corrected against the code. One outside test of the index is overdue and a second is now due, with no result recorded for either; the manual names both.
- 2026-12-23 Krish approved the Google Trends guard change: from the reading of 24 December the anomaly guard judges Google Trends on no spread narrower than its own unit, 10 points. Replayed on six held days, two would have been scored (17 and 22 December) and four stay held. Production migrations 029 to 033 passed readback, but the first edge job stopped before deployment because its test step lacked dependencies; the workflow now installs the locked packages and retries pending functions.
- 2026-12-22 The Methodology drawer still said the 08:00 run happens only if the first fails, and a failure to update the input-bar issue, the citability record or the status issue showed as a passing run.
- 2026-12-22 #127 let the Wikipedia window end up to two days earlier without a changelog entry, and let the 08:00 run recalculate a day the site had already published. In a local run with every network call stubbed, the old code recalculated a published day and left a day with no reading empty; the new code does neither.
- 2026-12-22 the public key shipped in the website was enough to start a paid collection or send an alert email, a single input failing at 06:00 was never tried again, a change to a shared file left indirect users undeployed, and an unknown address answered 200 with the home page.
- 2026-12-21 2026-12-21 One busy answer failed the whole Wikipedia reading, so the last one was carried and the AI observatory's weekly report held on `pulse_not_collected`. The stored error was not read, so a passing failure is the likely cause, not a proven one.
- 2026-12-21 Waiting for January would not have started the streak. The notes followed delivery dates, but `serpapi_linkedin` also stopped moving (first flagged in the 2026-12-20 score): its scale tops out at 10,000 profiles, the smallest role now counts about 45,000, and every role reads 100 every day.
- 2026-12-20 An empty score feed can no longer turn the fallback zero into a contracting market on the dashboard. Stale readings carry a warning.
- 2026-12-19 GitHub ran the 09:15 check up to 20 hours late, before the 06:00 ingest, and recorded 2026-12-11 to 2026-12-14 and 2026-12-16 at 8/10 with "missing: <that day>"; once the streak can start, one late run would have reset it. Those past lines are left as written.
- 2026-12-15 AI assistants can read each public page as Markdown with exactly the words people see, and the site can count which assistants read it.


## What is next and what is waiting on Krish

- Next (2026-12-30): on 10 January 2027, after that day's reading is published, run node scripts/seam-v3.mjs, set V3_LINK and the public pages in a new pull request, and merge it before 06:00 UTC on 11 January (docs/DATA_QUALITY_STRATEGY.md section 8).
- Hold: the dashboard fix of 2026-12-20 (#121) was tested on fixtures only. Cleared by opening https://pulse.fractionl.ai and checking that its score and date match `/fwi-api/current`; any session with a browser can do it.
- Decision for Krish: whether to adopt the peer-relative test as the data-quality §5 floor rule; both absolute bands are structurally unreachable (`docs/DATA_QUALITY_STRATEGY.md`, commit `12bad4f`).
- Decision for Krish: whether to re-specify the `sec_exec_transitions` collected value as a 7-day filing count instead of the 90-day count, with an effective date and no restatement; proposed in `docs/DATA_QUALITY_STRATEGY.md`, re-run at n >= 30 weeks (about 2026-12-28).
- Decision for Krish: whether to remove the now unused Podchaser secrets from Pulse's Supabase project, with the secret rotation.
- Decision for Krish: the Apify allowance behind the GoFractional collector (a rejected proxied run is retried once without a proxy, which does not address the allowance).
- Decision for Krish: the commercial gate of 31 October 2026 (`docs/CORPORATE_STRATEGY.md` section 8) passed with no result recorded here: 25 conversations, 10 letters of intent, 5 paid pilots. The strategy says to reposition or stop the paid benchmark if it fails. Krish records the counts, sets a new gate, or stops the offer.
- Decision for Krish: `docs/FLEET_WIRING.md` and the governance ownership map still say "Mindmaker OS"; the OS was renamed Mindmake on 2026-08-29. Renaming is a naming call, not drift the steward resolves.
- North Star check (2026-12-30): holds.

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
