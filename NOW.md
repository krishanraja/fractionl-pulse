---
repo: krishanraja/fractionl-pulse
product: Pulse by Fractionl
as_of: 2026-12-27
head: 907a2dd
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

## Where it is right now (as of 2026-12-27)

<!-- north-star-state {"week_of": "2026-12-21", "week_target": 1, "current": 0, "current_as_of": "2026-12-21", "current_source": "docs/citability-log.jsonl", "urgency": 5, "urgency_reason": "0 with no movement for more than 14 days; the streak cannot start while serpapi_linkedin reads a constant 100"} --> **North Star number: U5, stalled.** Days in a row at 10/10 citability: 0 of 30, short by 30. The 16 December 2026 deadline was missed and the streak has not started. New ladder: 1 in the week of 11 January 2027, 30 by 15 February 2027. The latest daily score, 2026-12-26, is 9.5/10 (reading 47, band 42 to 53); nine of the ten points score 1 and point 2 (every input delivering and moving) holds the rest. Two things stop it. **Delivery:** `serpapi_linkedin` 20 of 30 days (clears 2027-01-03), `trial_wikipedia` 25 (2027-01-09), `trial_trends` 20 (2027-01-20). **Movement:** `serpapi_linkedin` has read exactly 100 for 28 days, so point 2 fails even once delivery clears. With no further miss and the movement fault fixed, the streak starts on 2027-01-20 at the earliest and reaches 30 days on 2027-02-18 (computed from the log).

- Four small faults on the live site are fixed, and no number, data source or account changed. A band at the very top or bottom of the scale now reads "91 to 100" and no longer "91 to100". On a phone, when there is no reading 30 days earlier to compare with, data coverage stands beside the date again under a long level name such as Contracting. The share card for pages with no reading now describes the index in the front page's own words and says it is free to read without an account. The design notes now name the drawing the band mark really follows: a day in the seven-day chart. The North Star number did not move and this work was not meant to move it. (2026-12-27)
- Pulse has a new look on every page: pink chart paper, one 0 to 100 scale that every figure is read against, and one typeface, B612. It covers the dashboard, the role pages, the answers, the methodology, pricing, sign in, the page for a missing address, the share cards, the icons, the badge other sites can embed and the two emails. No number, data source, account or price changed. The North Star number did not move and this work was not meant to move it; it puts the citation and its button on the first screen beside the reading. One change for Krish to overrule if he wants: the role pages, the answers, the methodology and the changelog used to turn dark for a visitor whose computer or phone is set to dark, and now they stay on the same pink paper as every other page. (2026-12-26)
- The two lines in the North Star file that say which of Krish's goals this project helps, and what the project is for, are now plain sentences that make sense to someone who has never seen it. The North Star, its number, target and date are unchanged. (2026-12-25)
- Two more inputs failed on 24 and 25 December after the 23 December release. Wikipedia: Wikimedia leaves out a day on which a page had no views, and the new common-week rule read that gap as unmeasured. A gap before a page's newest reading now counts as zero; days after it stay unknown. Daily interpretation: the reason was not kept, so its cause is not established. The likeliest is an annotated citation, which the new exact-ID check refuses, so the model now picks from the measured IDs and the run's receipt names why an answer was not used. (2026-12-25)
- The first scheduled collection after the 23 December release lost the day's Google Trends reading: a new 25-second limit cut the paid request off at 25.1 s, and an unconfirmed paid request is never repeated. The depth-100 jobs input hit a new 15-second limit, and Reddit failed because a web search without a result list was read as a broken answer. Trends now has 50 seconds, inside the 55 each source gets, the jobs read has 30, and an empty answer that names its query counts as zero. The Wikipedia input and the daily interpretation also failed that morning; their causes are not established. (2026-12-24)
- The North Star file now names the goal of Krish's that this repository serves, and says in one line what the repository is there to do. Its North Star, number, target and date are unchanged. (2026-12-25)
- **Lifecycle: live.** The index has a reading for every one of the last 30 days, completeness 0.84 on 2026-12-21 against a 0.85 target. **Live surfaces:** the public FWI with its three pillars, six US-scoped role pages, the weekly brief, Ask the Index, public REST endpoints, four hosted MCP tools, `/answers`, `/methodology`, `/changelog` (Markdown copies read back 2026-12-21; `middleware.ts` counts AI crawler visits only once `AEO_CRAWLER_TOKEN` is set, unverified), discovery files, optional accounts and free operational API keys.
- **Watching:** issue #61, "Pulse status (rewritten daily)", is the live status; an incident files its own issue and one bounded Claude investigation. No scheduled Claude session exists for Pulse (scheduled tasks listed 2026-12-21). Schedule (readback 2026-09-21): Vercel ingest 06:00 UTC, Supabase backstop 08:00, trial collection 05:40 and 06:30, daily publication check.
- **Inputs:** ten in the composite since 2026-10-26; nine that never moved were retired at that seam. `trial_brave_news`, `trial_brave_web` and `trial_reddit` pass gate checks 0 to 5 and are ready for a ruling (weekly audit, issue #122). `sec_exec_transitions` and the JOLTS anchor are collected at zero weight.
- **Validation offer, not revenue:** Founding Benchmark Partner, application only (`src/pages/Pricing.tsx`). Benchmark Membership and Enterprise are Conditional on partner-data gates that do not exist; partner ingestion, cohort dashboard and billing are Planned (`public/product-truth.json` `not_live`). Legacy consumer subscription, Stripe checkout and waitlist code stays in the tree and is not an offer.

## What changed recently

- 2026-12-27 Tests now cover every band that can stand at an end of the scale, all five levels at seven phone widths, and the words on the share card.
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
- 2026-12-14 This protects evidence consistency: a failed or stale publish can no longer replace a complete generation. The live citability streak was not remeasured.
- 2026-12-09 both secrets that blocked the 2026-12-08 closeout now work, so merged function changes deploy on merge again and ai-observatory needs no further wiring. The tokens Krish pasted into the 2026-12-08 session (two Supabase, one GitHub) are to be revoked.


## What is next and what is waiting on Krish

- Next (2026-12-27): After the merge, open https://pulse.fractionl.ai/og-image.png and check that it carries the new words.
- Hold: the dashboard fix of 2026-12-20 (#121) was tested on fixtures only. Cleared by opening https://pulse.fractionl.ai and checking that its score and date match `/fwi-api/current`; any session with a browser can do it.
- Decision for Krish: whether to adopt the peer-relative test as the data-quality §5 floor rule; both absolute bands are structurally unreachable (`docs/DATA_QUALITY_STRATEGY.md`, commit `12bad4f`).
- Decision for Krish: whether to re-specify the `sec_exec_transitions` collected value as a 7-day filing count instead of the 90-day count, with an effective date and no restatement; proposed in `docs/DATA_QUALITY_STRATEGY.md`, re-run at n >= 30 weeks (about 2026-12-28).
- Decision for Krish: whether to remove the now unused Podchaser secrets from Pulse's Supabase project, with the secret rotation.
- Decision for Krish: the Apify allowance behind the GoFractional collector (a rejected proxied run is retried once without a proxy, which does not address the allowance).
- Decision for Krish: the commercial gate of 31 October 2026 (`docs/CORPORATE_STRATEGY.md` section 8) passed with no result recorded here: 25 conversations, 10 letters of intent, 5 paid pilots. The strategy says to reposition or stop the paid benchmark if it fails. Krish records the counts, sets a new gate, or stops the offer.
- Decision for Krish: `docs/FLEET_WIRING.md` and the governance ownership map still say "Mindmaker OS"; the OS was renamed Mindmake on 2026-08-29. Renaming is a naming call, not drift the steward resolves.
- North Star check (2026-12-27): holds.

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
