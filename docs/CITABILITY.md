# Citability: can a stranger quote the number and stand behind it?

**Owner:** Krish. **Adopted:** 2026-10-23. **Scored by:** the citability sprint, 2026-10-23 to 2026-10-30.
**This test feeds the North Star number**, consecutive days at 10/10; [`NORTH_STAR.md`](NORTH_STAR.md) holds its target and deadline. The sprint target, 10 by Friday 2026-10-30, closed at 9.5. Today's score is the last line of [`citability-log.jsonl`](citability-log.jsonl), and what blocks 10 is in [`NOW.md`](../NOW.md).

A journalist, a fractional-talent firm or an AI assistant should be able to quote the Fractional Working Index and defend the quote if challenged. This file is the test. Ten points, each scored **1** (passes on evidence a stranger could check), **0.5** (partly true, the gap named) or **0** (fails). A point scores on evidence, never on intent or on code that is not live.

How to re-score: `npm run citability` scores all ten points from live evidence (the public API, pages and `signals` table, public key only). It runs every day in `.github/workflows/publication-check.yml`, which appends the day's line to [`citability-log.jsonl`](citability-log.jsonl) and opens an issue assigned to Krish the day the score falls from 10. The same run's input watch (`scripts/input-watch.mjs`, rules in `scripts/input-watch-lib.mjs`) opens an `input-failure` issue the day a provider refuses an index input's account, a fix only Krish can make, and on any input's second missed day in a row; it closes itself when every input delivers again. It exists because DataForSEO refused Pulse's login from 13 November 2026 and three inputs were dark for six days with no issue opened. The hand-written re-score log at the bottom records only changes of method or interpretation.

## Daily check and recovery

Krish owns the score. At 09:15 UTC the scheduled check evaluates the day due at 09:00 UTC, or the previous day for an early run. If an early release is already visible before 09:00, the checker verifies today’s surfaces separately and uses the due day’s unique archived reading, method, weights and stored votes for the record. A missing or inconsistent archive leaves the reading unverified. The first record for a date stands. A missing due date cannot carry forward a perfect streak. An absent day inside the window breaks the count. In the JSON response, `recorded` is the first score for that date or null. The top-level score and inputs describe the latest diagnostic run. A corrected rerun cannot restore a point retroactively. Both schedules read the committed record for the due date. They look for a notice identified by date and event before announcing a start, target or reset. A delayed run can repair a lost notification even if the score was already saved. A closed incident still counts. The scheduled writes are serialized, but GitHub does not guarantee exactly-once delivery if a response is lost and the write remains invisible on a subsequent read.

An observation can cross midnight if the same reading is still due. If 09:00 UTC passes while checking, the scorer and publication check reject the mixed observation. Check the day now due. A missed assessment stays missing.

Within a single checkout the recorder claims `docs/citability-log.jsonl.pending` exclusively, checks the complete existing history and stages the unchanged prefix and new line together. Only a verified complete file can replace the prior copy. If a process stops with a pending file, preserve both files for inspection. Check that no writer is active and compare the committed history to its last confirmed revision. Resume from a fresh checkout of verified history. Never promote a leftover staging file or fabricate the missing entry. This protects local writes. Separate runners still need workflow concurrency and a confirmed commit.

If the scorer fails, inspect its run log and the last known good revision of the daily file. Run `node scripts/citability.mjs --due` locally. Use `node scripts/citability.mjs --recorded --date=YYYY-MM-DD` to inspect a verified local line without network access. Exit 3 means recorded, 0 means missing and an exception requires investigation. Reject duplicate dates, truncated lines or scores inconsistent with the ten point values. Preserve suspect evidence, compare to version history and escalate to Krish before repairing persistent history. After restoring the cause, allow one normal run for the due date. Never backdate a synthetic reading. If the change caused the failure, revert the scorer, log helper, status renderer and workflow as a unit while preserving all historical observations. Check `node --test scripts/citability-log.test.mjs scripts/publication-day.test.mjs` and verify the committed log separately from the runner's local file.

Both existing schedules use the same concurrency group. The primary job checks out the branch tip after acquiring it. A failed record step must leave the pinned issue unconfirmed and block both drop and milestone notifications. If health or release evidence is missing, inspect the input receipt. The watch still reports two successive misses but cannot close an incident on incomplete evidence. A single miss never opens a new incident and never proves recovery.

For point 2, the daily movement window includes the due day and the preceding 27 dates. It uses the same source-level mean as the calculation. Role rows take precedence over their aggregate, empty proxy readings are missing and genuine measured zeroes still count. The publication tests also compare pillar values and weights with dated votes, and every vote with the underlying rows through its cited date. A late repair cannot replace a vote already carried at publication. Crawling the latest surfaces is a live test even when a past `--date=` is requested. A diagnostic cannot recover the historical state of public pages or change the log. A failed official release read retries only that series twice, after 20 and 40 seconds. Their pass count is separate from the ten-point score. Run `node --test scripts/observations.test.mjs scripts/publication-workflow.test.mjs scripts/citability-log.test.mjs` before a change. The stored log is append-only.

Each of the last 30 dates needs one dated entry under the applicable method. Each vote needs its original dated observation. A matching number from another date is insufficient. For the profile median, use the 14 days ending on the publication date and exclude repairs after its latest cited observation. For Census and BLS, check the source period and raw level or year-over-year change as well as the rounded vote against the public release series. A later supplier revision can create a real difference. Keep the original observation and raise the discrepancy for review. A carried vote retains the earlier evidence even if a repair later arrives. Check the requested BLS identifier LNU02048984 on the API response and the FRED mirror. A different identifier cannot earn delivery. For older carried measurements without an original series, compare the stored raw value and period at the original date against the available release and review differences. Where present, the stored monthly calculation must also reproduce its period, input, z-score and vote. Earlier records do not have this extra evidence.

An unavailable release series costs delivery under point 2 and leaves the publication check unconfirmed. A contradictory measured release is a construction problem under point 3. The two public checks use the same period calculation, independent retries for each agency and exact row counts.

The document checks read public HTML before JavaScript. They exclude hidden or inert content and check that the reading belongs to the main landmark. Use a browser with JavaScript off to check the rendered layout and accessibility tree. The static check cannot evaluate external stylesheets. The dated main quote, its level, label and band must agree with the title and API. The validation section must name a dated held-out official comparison with a correlation, sample in weeks and 95% confidence interval from the same study. Identify the series, for example Census weekly high-propensity business applications or initial jobless claims. A generic agency name or a series already in the score does not qualify. Formatting changes to those documents require a corresponding check against the rendered output.

For points 7 and 10 the methodology article needs the visible one-vote rule, the code's three pillar weights, the correct inputs in each row, the US scope and the proxy limit. The owner line, displayed corrections address, mail link and API contact must agree. The check cannot establish inbox delivery. For point 8 the 26 October change entry must state the correct fixed adjustment and measurement dates once. Footer text, scripts and hidden examples do not substitute for an article. The publication check reports these findings separately from the ten-point score.

For point 9 the suggested URL must identify a date. The check reads `https://pulse.fractionl.ai/?week=YYYY-MM-DD` without an API key. It allows one same-origin redirect to the matching `/reading?week=YYYY-MM-DD`. The document, title, canonical address, visible date, score, band, coverage and citation must agree. The API keeps the short `meta.citation` and adds `meta.citationUrl` and `meta.fullCitation`. The release check compares these against the feed, brief and MCP output. If today's early release precedes the cutoff, check both its page and the page for the day due. A generic homepage URL can contain the correct citation text for point 4 and still fail permanence under point 9.

These checks enforce the published requirements below. Replaying a stricter check locally cannot change an earlier recorded point or confer a streak day. Before activating changes to the scorer, Krish reviews the old and new observations and confirms the public routes are ready.

For Wikipedia the observed series sums Interim management, Fractional executive and Interim executive. All 144 public `trial_wikipedia` observations from 25 July through 22 December 2026 list exactly those three pages, with `Fractional_CFO` missing. The local collector requests that same set and takes a common complete week, counting zero for a day Wikimedia leaves out before a page's newest reading. A missing measured article makes the observation unavailable. Review any proposed change to the measured article set as a method decision. An empty Google Jobs list counts as zero only if the provider did not report a contradictory item count.

## How it is measured (from 2026-10-26)

The North Star is holding 10/10 for months (Krish, 2026-10-26), so each point is scored by a rule a machine applies the same way every day:

- **Point 2, delivery:** an input passes when it stored a reading on at least 27 of the last 30 days (90%), so a fourth miss in any 30 days loses the point. A day the anomaly guard held a reading counts as a miss. An input at or below its bar is listed daily on one `input-bar` issue until it has a miss to spare. A Wikipedia reading whose last day Wikimedia had not published yet is the latest complete week, dated in the row's `window_end`. An input collected at 08:00 after missing 06:00 has a stored reading and counts as delivered, but that day's published score keeps the held vote it was calculated with.
- **Point 2, movement:** a daily input passes when its one-vote-per-source value took more than one value in the last 28 days. The monthly official series (Census NAICS 54, BLS incorporated) hold one value between releases by design, so they are judged on their release record with the pipeline's own code: delivered on a day when that day's reading had a release no more than three months old, moving when their score changed across the releases of the last 62 days, and they must vote in today's reading.
- **Not judgeable is not a pass.** An input with too little history is reported as pending and keeps point 2 below 1.
- **Point 2, partial:** 0.5 when at least 7 of 10 inputs pass every check, otherwise 0.
- **Negative control:** a diagnostic `--date=` beyond the UTC day must fail point 1. The offline test suite also removes, duplicates and corrupts dated evidence.

## The ten points

| # | Point | A pass looks like |
|---|---|---|
| 1 | **Fresh** | A reading for today, no missing day in the last 30, the as-of date on every surface. |
| 2 | **Every input is collecting, continuous and moving** | Every weighted input delivered on at least 90% of the last 30 days, and every weighted input's normalized value moved at least once in the last 28 days. A reading that cannot move is not evidence. No probationary source older than 30 days without a decision. |
| 3 | **Built so a careful analyst accepts it** | The day-to-day movement reflects the market, not which sources happened to arrive. Each source's influence is the weight the methodology states, not an accident of how many rows it writes. |
| 4 | **Honest precision and a stated band** | The number is published at a precision the evidence supports, with its uncertainty band, on every surface that carries it. |
| 5 | **Sources visible per number** | For any reading, a reader can see which inputs actually contributed that day and how each was measured. |
| 6 | **External validation stated with its n** | A dated, published statement of how the index compares with at least one held-out official measure, with r, n and the CI, including when the answer is "no relationship". |
| 7 | **A methodology page people can quote** | One stable URL, server-rendered, that describes the method as the code runs it, with its limits. |
| 8 | **A changelog of methodology seams** | Every change to what the number means has an effective date and its measured before-and-after impact, at a public URL. History is never rewritten. |
| 9 | **Stable citation URL, suggested citation and machine access** | A permanent URL for a dated reading, suggested citation text, and an API, MCP and `llms.txt` an agent can read without a key. |
| 10 | **A named owner and a contact** | A named, accountable owner and a working contact address for corrections, on the methodology page. |

## Seam-day score: 9.5 / 10 (2026-10-26, the first method v2 reading, read back)

A dated record. The machine score replaces it every day.

| # | Now | Evidence a stranger can check | What moves it |
|---|---|---|---|
| 1 Fresh | 1 | `/fwi-api/current` `meta.asOf` is 2026-10-26; no missing day in 30 (`npm run audit`) | |
| 2 Inputs moving | 0.5 | `npm run citability`: 7 of 10 inputs pass every check; all ten move. Three missed too many days before the seam: `serpapi_linkedin` 25 of 30 (clears 31 October), `sec_edgar` 26 of 30 (clears 7 November), `newsapi` 21 of 30 (no rows 13 to 21 October, the v1 guard's rejections; clears 17 November). Each date assumes no further miss. Also, not part of the rule: four `serpapi_jobs` role rows sit at the depth-10 cap (45), under repair as the depth-100 Google Jobs trial | 17 November at the earliest; Krish kept the bar, 2026-10-23 |
| 3 Construction | 1 | `fwi_scores` 2026-10-26 `metadata.votes`: ten votes, one per source, none carried; method `fwi-v2-2026-10-26` | |
| 4 Precision and band | 1 | `46 (42 to 51)` on the API (`score.band`, `meta.citation`), the page title, the homepage, the brief, MCP and the RSS feed; the daily publication check fails if the title or the feed loses it | |
| 5 Sources per number | 1 | `/fwi-api/current` `contributors`, each marked scored or held out | |
| 6 Validation with n | 1 | `/methodology#validation`, `product-truth.json` `methodology.external_validation` | |
| 7 Methodology page | 1 | `https://pulse.fractionl.ai/methodology`, server-rendered, own title | |
| 8 Changelog | 1 | `https://pulse.fractionl.ai/changelog`: the seam entry states the fixed link amount, filled from the seam record (-9.5 over 28 days) | |
| 9 Citation and machine access | 1 | `meta.citation`, `llms.txt`, MCP, `/fwi-api/history` | |
| 10 Owner and contact | 1 | Krish Raja and `hello@krishraja.com` on `/methodology`, the API (`meta.owner`), `llms.txt` and `product-truth.json`; the release check rejects retired addresses in page text. Mail delivery needs separate evidence | |

Expected on that day: 9.5 at the Friday 30 October close; 10 on 17 November at the earliest, if no input missed a day before then. Inputs did miss days, and 10 has not been reached (log read 2026-12-21).

**Correction (2026-10-26, same day):** the hand score above first named NewsAPI as the only gap in point 2 and 20 November as the date. The machine score found two more inputs below the bar (`serpapi_linkedin`, `sec_edgar`, both from pre-seam collection failures), and that the bar allows three misses in 30, so NewsAPI clears on 17 November, not when its last miss leaves the window. The score (0.5) is unchanged; the reason and the date were wrong. It also found that `trial_trends` had no rows for 24 and 25 October: on 2026-10-23 its daily path was made backfill-only and ingest writes it only from the seam. Both days were rebuilt from that day's stored Trends reading and are marked `backfilled`.

**Read back on the seam day (2026-10-26):** the reading is 46 (42 to 51), link -9.5 over the 28 published days to 25 October (the 23 October preview measured -9.0 over the window then; the record is fixed now), completeness 0.97. The guard held one reading, `adzuna` CTO (7 postings, z 4), as designed; Adzuna voted from its other five roles. Three faults were found and fixed the same morning (commit `9a4c922`): ingest dropped the negative BLS year-over-year reading as "empty supply" (the vote was right, rebuilt from the release record; the stored row and the health row were wrong); the RSS feed carried no band and the v1 input count; the audit called the census series frozen on three days of rows.

## First score on 2026-10-23: 3.5 / 10

Evidence was read on 2026-10-23 from production (`/fwi-api/current`, `/fwi-api/history`, the public `signals` table), the live site and the repository at `1e5ff2c`. Commands are in the evidence column so anyone can repeat them.

| # | Score | Evidence |
|---|---|---|
| 1 Fresh | **1** | `/fwi-api/current` returns `meta.asOf` 2026-10-23, score 48, completeness 0.94. `npm run audit`: 0 missing days in 30, history 279 days. |
| 2 Inputs collecting and moving | **0** | `node scripts/quality-metrics.mjs`: **8 of the 16 weighted composite inputs have not moved once since 2026-06-01.** Raw values from `signals`: `brave_news` 20 every day for 173 days, `brave_web` 20, `reddit` 60, `brave_talent` 20 per role, all of them the page size the collector requests (`count=20`), not a market count; `guardian` 0 for all 166 days it has existed; `mediastack` 0 every day since 2026-06-01; `podchaser` normalized at its 100 ceiling every day; `gofractional` a published marketing figure (15,000, then 19,000) normalized at 100, and down on 26 of the last 31 days (Apify). `serpapi_trends` raw moves between 2.6 and 5.3 but the normalizer floors it at 5 every day since 2026-08-14. `sec_exec_transitions` has been probationary since 2026-09-21 with no decision. Context input `census_acs` has one value in 145 days. |
| 3 Construction an analyst accepts | **0** | `node scripts/seam-impact.mjs`: the replica reproduces 144 of 145 published days within 0.15, so the following is how the live number is made. A pillar is the mean of signal **rows**, so `adzuna` (six role rows) outvotes `sec_edgar` (one) six to one, which no document states. When a source fails, the pillar jumps to the mean of whoever arrived: the supply pillar falls from about 60 to exactly 33.0 on days only `brave_talent`'s constant arrives (2026-10-01, 10-07, 10-08, 10-12), moving the headline by 5 to 7 points; the culture pillar read between 50.3 and 50.6 on every day from 2026-09-28 to 2026-10-12. Holding a missing source at its last value for up to 7 days halves the day-to-day standard deviation (3.6 to 1.8 points over the last 28 days), which means about half the published daily movement is source arrival, not market. |
| 4 Honest precision and band | **0** | Page title, prerendered HTML and history API publish one decimal (`48.0`, `50.3`). No band on any surface. Bootstrap over arriving sources: interquartile range ±3.0, 90% span 15.4 points on 2026-10-23 (`node scripts/quality-metrics.mjs`). |
| 5 Sources visible per number | **0.5** | `/fwi-api/current` lists each pillar's sources, but as a fixed list: it names GoFractional on a day GoFractional did not arrive. Per-source health is shown in the dashboard. The day's actual contributors exist only in `fwi_scores.metadata`, not in the public response. |
| 6 Validation with n | **0.5** | Measured and recorded in `docs/DATA_QUALITY_STRATEGY.md` §1 (rerun 2026-10-23, 20 weeks): Census BFS high-propensity applications r = -0.04, n = 18, CI [-0.50, 0.43]; FRED ICSA week-on-week change r = 0.65, n = 19, CI [0.28, 0.85], exploratory and not claimed. Nothing of this is published on the product; the answer page says only "not yet validated". |
| 7 Methodology page | **0** | `https://pulse.fractionl.ai/methodology` returns the home page (single-page fallback, title "Fractional Working Index: 48.0"), so there is no page to cite. The in-app "Sources and methods" drawer says "21 data inputs" (it is 20), lists a supply source retired on 2026-09-21, and lists the excluded context series (OpenAlex, FRED, BLS, Census) as inputs to the score. |
| 8 Changelog of seams | **0** | `https://pulse.fractionl.ai/changelog` returns the home page. The seams (2026-09-21 retirement, 2026-10-13 LinkedIn ratio guard) are recorded only in repository docs. |
| 9 Citation and machine access | **1** | Suggested citation is published (`/llms.txt`, Dataset JSON-LD `creditText`, `/answers/how-to-cite-the-fractional-working-index`); `/fwi-api/history` returns every dated reading without a key, so a dated reading is retrievable; MCP server and `llms.txt` answer 200. The gap that keeps this from being strong: the API lives on a Supabase hostname, not `pulse.fractionl.ai`. Scored 1 because every requirement in the row is met; the hostname is tracked as a follow-up. |
| 10 Named owner and contact | **0.5** | Publisher (Fractionl, Mindmaker LLC and Mindmaker Ltd) and `data@fractionl.ai` appear on the site. No named, accountable owner, and no correction route on a methodology page. Whether to name Krish is his decision. |

**Total: 1 + 0 + 0 + 0 + 0.5 + 0.5 + 0 + 0 + 1 + 0.5 = 3.5.**

### What this score corrects

Two figures published on the site and in `llms.txt` were measured wrongly, and this sprint found it:

- **"10.7 effective independent inputs of 20".** The script that produced it set the correlation of a constant input to 0, which the participation ratio reads as perfectly independent, so each constant input added about one to the count. Excluding the 8 constants, the measured figure on 2026-10-23 is **4.4** (145 days, 8 moving sources). The pre-registered hypothesis of "closer to 5 than to 20" in `docs/DATA_QUALITY_STRATEGY.md` §2 was right; the note that called it wrong was wrong.
- **"Every source swings less than the band"** (§5 floor rule). Constant inputs move the composite when removed because they set its level, not because they carry information; their leave-one-out swing measured level, not evidence.

## The order of work

Highest score gain first. Rows 7 to 10 are engineering and copy and can land without changing what the number means; rows 2 to 4 change what the number means and are Krish's decisions, prepared with measured impact (`node scripts/seam-impact.mjs`).

1. Methodology and changelog pages at stable URLs, accurate to the code (points 7, 8; +2). Publishing them is Krish's call.
2. The constant-input retirement, source-vote and missing-source rules, applied from one dated seam and chain-linked so the level does not jump (points 2, 3; +2).
3. A whole number with its band on every surface (point 4; +1).
4. The day's actual contributors in the public API (point 5; +0.5).
5. The validation statement, published with n (point 6; +0.5).
6. A named owner and correction route (point 10; +0.5).

## Rulings (Krish, 2026-10-23)

Every methodology decision this sprint needed, ruled in one batch. Each is applied from one dated seam, **effective 2026-10-26**; no published day before it is restated.

1. **Retire eight inputs from the composite:** `brave_news`, `brave_web`, `reddit`, `brave_talent`, `guardian`, `mediastack`, `podchaser`, `gofractional`. Measured reason in point 2 above.
2. **One vote per source, missing source carried forward.** Each source's rows are averaged to one value, then sources are averaged within the pillar; a source missing on a day holds its own last value for up to 7 days, then drops out.
3. **A supply strategy, not a suspension.** Krish rejected suspending the supply pillar ("we need a supply strategy; we don't just give up on stuff like that"). Supply from the seam: Census Business Formation Statistics applications in professional services (NAICS 54, monthly, seasonally adjusted), BLS incorporated self-employed (FRED `LNU02048984`, monthly), each normalized against its own trailing 36 months and holding its latest release until the next, plus the LinkedIn proxy as one vote on a 14-day median. The official series are backfilled from their release record as a separately labelled series, never written into published history.
4. **Chain-linked, whole number with a band.** A fixed additive offset, measured over the 28 published days before the seam, keeps the new series continuous with the old level; the offset and the before-and-after are published on the changelog. Every surface shows a whole number with its band.
5. **Publish** a server-rendered `/methodology` and `/changelog`, the validation result with its n, and the correction of "10.7 effective independent inputs" to the measured 4.4 on every surface.
6. **Named owner:** Krish Raja, corrections to `data@fractionl.ai`. Superseded the same day: Krish shut down the fractionl.ai Google Workspace, so that address no longer receives; every inbound contact moved to `hello@krishraja.com`, his standing address for public-facing work.
7. **`sec_exec_transitions` leaves probation as a permanent held-out anchor**, backfilled from EDGAR full-text search, never fed into the composite.
8. **Retire `serpapi_trends` at the same seam** (later the same day). The audit gate added in this sprint found its vote fixed at the normalizer floor of 5 since 2026-08-14. Krish's condition: a plan to rebuild the evidence base, below.
9. **Deploy now; apply the health-row migration (`021`) after the first v2 run.**
10. **Fold three trials into the same seam** (later the same day): `trial_wikipedia` replaces `wikipedia_pageviews`, `trial_hn_wide` replaces `hn`, and `trial_trends` (Google Trends scored against its own trailing 28 readings) joins culture. Each was a repair of an input that measured the wrong thing or could not move, passed the entry gate and the relevance check, and keeps its trial name so its rebuilt history stays one series for the chain link. The composite has ten inputs. Being scored, they get what every scored input gets: the hold-then-confirm guard and a health row (`supabase/functions/_shared/promoted.ts`); collect-trials moves to 05:40 UTC (migration `023`) so the 06:00 run scores same-day values. Found while wiring it: Wikimedia publishes a day's views the next day, so the trial's daily run had never produced a reading; it now reads the seven days ending the day before, in the daily run and the backfill alike.

## Rebuild plan: adding information back, one dated seam at a time

Krish's concern on 2026-10-23, in his words: "I am worried we are now gutting the data and without a plan to make any improvements." This is the plan.

**What the retirement removes, measured.** The nine retired inputs carried no information: their values never moved, so removing them changes the effective number of independent inputs by zero (4.4 before, measured by `node scripts/quality-metrics.mjs` with constants excluded). What they did was set the composite's level and fake its breadth. The seam adds two official supply series that move, so the evidence base after 2026-10-26 is larger in information than before it, while smaller in count: 9 composite inputs that all move, against 16 of which 7 moved.

**The entry gate, for every new input.** A candidate joins the composite only when it passes all six, and only at a dated Monday seam, chain-linked so the series stays continuous:

1. **Dated provenance:** 28 days collected, or backfilled from a public record that carries its own dates. Never estimated.
2. **It moves:** it passes the audit's 28-day movement gate (`npm run audit`).
3. **It adds information:** |r| < 0.8 against every existing input on 7-day changes, measured by `npm run trial` (Ruling, Krish, 2026-10-23: two series that merely trend together correlate in levels without sharing information; the level r is still printed).
4. **It is not an anchor:** nothing held out for validation (Indeed postings, JOLTS professional services, FRED ICSA, Census BFS weekly, SEC 8-K interim appointments) ever enters the composite.
5. **Impact measured:** the before-and-after from `node scripts/seam-v2-preview.mjs` is written into the decision.
6. **Krish rules on it.** Then it lands on `/changelog` with its effective date.

**Candidates, in order of expected information per unit of cost.** All are free.

| Candidate | Pillar | What it adds | Backfill | Status, 2026-10-23 |
|---|---|---|---|---|
| Podchaser new podcasts per week (the retired collector, re-measured as a flow) | Culture | A count that moves: 25 to 59 new matching podcasts a week since June, against a stock total that sat at the normalizer ceiling | Yes, from the dated totals already stored in `signals` since 2026-06-01 | Measured from stored data; needs a guard for index glitches (-588 and +475 in two weeks of July) |
| GDELT news volume for the fractional terms | Culture | One honest, keyless news-volume series to replace the four constant news inputs | Yes, daily from 2017 in GDELT's own archive | Not verified: GDELT rate-limits this container's shared address; to test from the pipeline's address |
| Hacker News and Wikipedia, already collected, given more terms and pages | Culture | Breadth inside inputs that already move | Yes, both archives are dated | Ready to measure |
| Census Business Formation Statistics by state for NAICS 54 | Supply | Geography inside the new official supply series | Yes, monthly from 2004 | Same file as the 2026-10-26 series |
| Companies House officer appointments (UK) | Supply, UK | The first second-geography input; structured, dated appointment records | Yes | Free key needed; UK only, so a separate UK reading, not the US composite |
| Verified partner engagement records | All three | The only fractional-specific supply and demand data, and the moat in `docs/NORTH_STAR.md` | From each partner's own dated records | Depends on the partner programme in `docs/CORPORATE_STRATEGY.md` |

**The trial lane, built 2026-10-23** (Ruling, Krish, 2026-10-23). Candidates are collected by `supabase/functions/collect-trials` daily (06:30 UTC until migration `023` moved it to 05:40) and stored as `signal_type = 'candidate'`, which neither method reads, so a trial cannot move a published number. `npm run trial` checks each one against the gate above and measures its impact with the same method module the pipeline runs. First read, 2026-10-23, after a 60-day backfill from each trial's dated archive (Google Jobs cannot be backfilled):

| Trial | Days | Highest level r (gate) | On 7-day changes (information) | Impact, last 28 days | Gate |
|---|---|---|---|---|---|
| Podchaser new podcasts per week (added to culture) | 53 | 0.45 vs Census NAICS 54, n = 53 | 0.63 vs HN, n = 31 | +0.2 mean, max 0.9 | **Passes 1 to 5; ready for a ruling** |
| GDELT news volume (added to culture) | 23 | -0.36, n = 23 | -0.14, n = 12 | -0.3 mean, max 3.5 | Fails 1: GDELT's timeline has a gap from 14 Sep to 20 Oct, and it counts only 3 to 7 articles a week |
| Wikipedia, interim and fractional executive articles only (replacing the current list) | 60 | 0.81 vs NewsAPI, n = 51 | 0.34, n = 53 | -5.0 mean, max 7.5 | Fails 3 on levels |
| Hacker News stories and comments for the roles (replacing current HN) | 60 | 0.84 vs SEC Form D, n = 53 | 0.58, n = 40 | +1.4 mean, max 4.8 | Fails 3 on levels |
| Google Jobs at depth 100 (replacing depth 10) | 0 | | | | Collection starts with the 2026-10-24 05:00 UTC preparation |

The two level failures were shared trends rather than shared information: Hacker News mentions rose from 9 to 25 a month while Form D filings rose steadily. **Rulings (Krish, 2026-10-23):** check 3 is read on 7-day changes, which makes Wikipedia (0.34) and wider Hacker News (0.58) ready for a ruling too; GDELT is dropped from the lane (its 23 trial rows are kept as the record); and Podchaser-as-flow was ruled into the culture pillar for **Monday 23 November 2026**. **Cancelled the same day (Ruling, Krish, 2026-10-23)**: it failed the relevance check added afterwards (about 3 in 50 of the podcasts it counted were about fractional work), and its on-topic repair, kept as a trial, is flat at 2 shows per 90 days.

**Repairs before retirement (Krish, 2026-10-23: "make sure you are not treating data sources as unfixable and instead just retiring them when there was a pretty simple fix at play").** The nine retirements were made on the evidence that each input never moved, without testing whether a simple repair would make it move. That was a gap in the process, now closed: every retired input was tested (`collect-trials ?diagnose=repairs`, the pipeline's own keys), and every one with a working repair is back in the trial lane. Today's readings:

| Retired input | Cause | Repair (trial) | 2026-10-23 |
|---|---|---|---|
| Google Trends | normalizer floored raw 2.6 to 5.3 at 5 | score raw on its own trailing 28 days (`trial_trends`) | 72; **passes 1 to 5**, backfilled 60 days |
| Guardian | exact phrases genuinely had 0 hits in 90 days | interim-executive wording plus "fractional" (`trial_guardian`) | 25 articles; **passes 1 to 5**, backfilled. Caveat: "fractional" also matches unrelated uses, to check before a ruling |
| Mediastack | the two-word keyword returned 0 | single keyword "fractional" (`trial_mediastack`) | 21 articles |
| Brave News | one page of 20 over a month, always full | past week, 50 per request (`trial_brave_news`) | 22, uncapped |
| Brave web | one page of 20, always full | past week per role term, paged (`trial_brave_web`) | 50, uncapped |
| Reddit via Brave | one page of 20, always full | past month per role term, paged (`trial_reddit`) | 9, uncapped |
| Podchaser | the total sat at the ceiling | weekly new podcasts (`trial_podchaser_flow`), then relevant new podcasts (`trial_podchaser_relevant`) | **dropped 2026-11-18**: Pulse no longer calls Podchaser (Ruling, Krish, 2026-11-18: all Podchaser attention goes to growth-mindmake and growth-makeyourmindup); this replaces the earlier ruling in for 2026-11-23 |
| LinkedIn talent via Brave | page cap | none works: 0 under any time filter | stays retired; the DataForSEO LinkedIn count remains |
| GoFractional | a published marketing figure | none: not a measurement | stays retired |

The retirement at the 2026-10-26 seam stands, because each input still reads constant in its retired form. A repaired form returns only through the gate and a ruling. The rule going forward, added to the entry gate's spirit: **no input is retired as broken until a repair has been tried and has failed, with the test recorded.**

**Relevance check, 2026-10-23 (gate check 0, Ruling, Krish, 2026-10-23).** Krish asked for the Guardian's "fractional" matches to be checked. They were all unrelated, which showed the gate could pass an input that measures the wrong thing, so every text-match trial was sampled and the dated reviews are in `docs/trial-relevance.json`:

| Trial | Sample | Verdict |
|---|---|---|
| Guardian (repair) | 7 of 7 "fractional" matches unrelated (cricket, F1, fractional jet ownership); "interim CEO" matches name individual executives | **Dropped**; the original retirement was right |
| Mediastack (repair) | about 1 in 21 on topic; the keyword matches "fraction" | **Dropped**; the original retirement was right |
| Podchaser weekly flow (ruled in for 2026-11-23, dropped 2026-11-18) | about 3 of the 50 newest matches on topic; the search is fuzzy | **Fails check 0.** Repair tried: a title-and-description filter keeps 46 of 46 relevant shows, but only 2 started in the last 90 days, so the count has sat at 2 since 2026-09-23 and fails check 2 |
| Brave web | 48 of 49 on topic, top site 18% | passes check 0 |
| Brave News | 22 of 22 on topic, one site 73% | passes by counting distinct sites |
| Hacker News (wide) | 15 of 15 on topic | passes; ready for a ruling |
| Reddit | 2 of 2 on topic | passes; small |

**Dates.** The first review is the 20 November checkpoint, after three weeks of v2 data. Podchaser-as-flow and GDELT are measured against the gate by then, and any that pass are put to Krish for a seam on **Monday 23 November 2026**. The state-level BFS cut and the broader Hacker News and Wikipedia terms follow at the next monthly seam, **Monday 21 December 2026**. Companies House and partner data are 2027 work, and their dates come from the partner programme, not from this file.

## Re-score log

| Date | Score | Commit | What moved |
|---|---|---|---|
| 2026-10-23 | 3.5 | `e4d5572` | First score. |
| 2026-10-23 | 6.5 | `1dd4d1e` | Live on production and read back: `/methodology` and `/changelog` (7, 8); validation with n on the methodology page, `llms.txt` and `product-truth.json` (6); `contributors` in `/fwi-api/current` lists the inputs that made the reading, held-out ones marked (5); owner named, corrections to `hello@krishraja.com` (10, half: the mailbox has not been shown to receive). Method v2 is deployed behind the 2026-10-26 seam but has not published a reading, so 2, 3 and 4 still score 0 on live evidence. `npm run smoke:release` 18/18. |
| 2026-10-23 | 7 | `f7e2e73` | Point 10 to 1: `data@fractionl.ai` stopped receiving when Krish shut the fractionl.ai Workspace; every public contact now reads `hello@krishraja.com`. Migration `020` applied, so the audit reads the run log. |
| 2026-10-26 | 9.5 | `9a4c922` | Points 3 and 4 to 1 and point 2 to 0.5 on the first v2 reading, read back: ten votes, one per source, none carried; `46 (42 to 51)` on every surface, the RSS feed fixed the same morning; publication check 10/10, release smoke 18/18. Point 2 holds at 0.5 until NewsAPI's 13 to 21 October gap leaves the window on 20 November. |
| 2026-10-26 | 9.5 | this commit | Scored by machine from today (`npm run citability`, daily in the publication check, record in `citability-log.jsonl`). Same score, corrected reason: three inputs below the delivery bar, not one; 10 on 17 November at the earliest, not 20 November. |
