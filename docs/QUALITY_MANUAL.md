# Quality manual

This repository makes a free daily 0 to 100 index of US demand for fractional executives, with the dashboard, role pages, brief, API and answer pages that publish it.
11 out of 10 means the index is right about something outside itself. Write down each week, before the data arrives, which way a held-out official series will move over the next four weeks. The index's own four-week direction must match in at least 20 of 26 weeks. This test was proposed on 24 December 2026 and Krish has not ruled on it.
On 24 December 2026 the index publishes every day and says what is wrong with itself. It has never scored 10 out of 10 on [the citability test](CITABILITY.md) in 57 recorded days, and the outside test fixed in advance on 23 October 2026 failed.

## How to use this

Pick one part, from the top unless you have a reason. Read its entry. Follow [The loop](#the-loop). Change one thing, prove it with the part's check, then write the new result and its date back into the entry. If something got through, add a row to the misses table.

"Blocks the merge" means the check runs on every pull request in `.github/workflows/checks.yml`, and [AGENTS.md](../AGENTS.md) lets nothing merge with a failed check. Whether GitHub itself would refuse is not recorded here. A merge to `main` publishes the site, and a change under `supabase/functions/` deploys those functions too.

## The parts

### The ten scored inputs

- **Bar.** Each input stores a reading on at least 27 of the last 30 days, shows more than one value in 28 days, and measures the thing it names. A new text-match input needs 80% relevant items in a dated sample (Krish, 23 October 2026). The full gate is in [CITABILITY.md](CITABILITY.md).
- **Good.** The three trial inputs that joined on 26 October 2026. Each replaced one that measured the wrong thing or could not move, and passed the gate first ([CITABILITY.md](CITABILITY.md), "Rulings", 10).
- **Bad.** 23 October 2026: eight of the 16 weighted inputs had not moved once since 1 June. Four stored the page size the collector asked for (e4d5572).
- **Check.** Blocks the merge: `npm test` runs `scripts/observations.test.mjs`, `scripts/trial-evidence.test.mjs`, `scripts/input-watch-lib.test.mjs` and `scripts/purchase-recovery.test.mjs`. They prove the rules on made-up records and never see today's data. A daily run at 09:15 UTC reads the live inputs and opens an issue. It cannot stop a publication.
- **Judge.** Krish rules on every input that joins or leaves. The gate's numbers are fixed before he looks.
- **Last result.** 23 December 2026: seven of ten pass. The profile-count input arrived on 18 of 30 days and did not move in 28. Two more are short on delivery, at 26 and 22 of 30 ([log](citability-log.jsonl)).
- **Raise it.** Put a new scale for the profile-count input to Krish: two options, their effect and a recommendation are in [DATA_QUALITY_STRATEGY.md](DATA_QUALITY_STRATEGY.md) section 7. `normalizeSupplyCount` in `supabase/functions/ingest-signals/index.ts` reaches 100 at 10,000 profiles, and every role counts more, so it always reads 100. A higher ceiling costs nothing to run. It changes what the number means, so it needs his ruling, a dated Monday start and a changelog entry with the measured effect.
- **Stop when.** Every input has passed for 30 days in a row. Add none before then to raise the count.

### The method and its band

- **Bar.** One vote per input, the published weights, and a band that shows how far the reading depends on which inputs voted. The method page states every outside test with its sample size, passed or failed.
- **Good.** 23 October 2026: the test was written and committed before the data was pulled (e4d5572), and its failure was published the same day (9058cf2).
- **Bad.** That result: r = -0.53 over 18 weeks, the opposite sign to the one predicted. The cause is unknown ([DATA_QUALITY_STRATEGY.md](DATA_QUALITY_STRATEGY.md) section 1).
- **Check.** Blocks the merge: `npm test` runs `supabase/functions/_shared/fwi-method.test.ts` and `scripts/reading-evidence.test.mjs`. They prove the sums. They cannot say whether the index tracks the market. Run by hand: `npm run validate:weekly`, which reads public series.
- **Judge.** An official series kept out of the index for good. Nobody here can move it.
- **Last result.** Not validated: three comparisons recorded by 23 October 2026 gave r = -0.53, -0.04 and 0.65 on 18 or 19 weeks. The third was found by scanning and is not claimed.
- **Raise it.** Run the two tests already written down in [DATA_QUALITY_STRATEGY.md](DATA_QUALITY_STRATEGY.md) section 1 and record both results there. The first is overdue: it was to be read at 24 weeks, about 21 November, with `node scripts/validate-anchor-weekly-20261001.mjs`. The second needs ten new weeks after 10 October, and the tenth ended on 19 December. No script runs it alone: `scripts/validate-anchor-weekly.mjs` always starts on 1 June, so give it a start date first. Say in the write-up that both cross the method change of 26 October.
- **Stop when.** One test fixed in advance passes. If the next two fail as well, stop calling it a measure of demand and take that to Krish.

### The guard on odd readings

- **Bar.** A reading far from its own recent level waits one day. A real change is accepted on the next reading, and a one-day spike never enters the score.
- **Good.** The guard judges the search-interest input on a spread no narrower than its own unit from 24 December 2026, after a replay of six held days (79f272d).
- **Bad.** 13 to 21 October 2026: a news count fell to a new level and the first guard refused it every day, because it kept comparing with the old one (015a40b).
- **Check.** Blocks the merge: `node --test supabase/functions/_shared/outlier.test.ts`. It includes a spike that must be refused and a change that must be confirmed. It cannot tell a real shock from a supplier fault.
- **Judge.** The next day's reading. Krish rules on the thresholds.
- **Last result.** 24 December 2026: passes. The first live reading under the new rule was not read here.
- **Raise it.** Count held days per input in the next weekly audit. An input held more than three times in 30 days fails delivery for that alone. Test a narrower rule on its stored readings before proposing one.
- **Stop when.** No input misses its delivery bar because of the guard.

### The daily reading and its archive

- **Bar.** One reading a day by 09:00 UTC. The first one published stands. Every past day opens at its own address with the same date, score and band everywhere.
- **Good.** The dated page works without JavaScript and answers 404 for a missing day; it never shows a nearby one (`api/reading.ts`).
- **Bad.** 22 December 2026: a change let the 08:00 run recalculate a day already on the site. It was corrected the same day (8340ea7).
- **Check.** Blocks the merge: `npm test` runs `supabase/functions/_shared/backstop.test.ts`, `scripts/dated-page.test.mjs` and `scripts/publication-evidence.test.mjs`, and `npm run smoke:local` rehearses a release on the built site. The live reading is only checked after it is out, at 09:15 UTC (`.github/workflows/publication-check.yml`).
- **Judge.** Anyone with a dated link. The archive is public.
- **Last result.** 23 December 2026: all 23 live publication checks passed ([PULSE_OPERATIONS.md](PULSE_OPERATIONS.md), release record).
- **Raise it.** Confirm the first scheduled day after that release against the record in [PULSE_OPERATIONS.md](PULSE_OPERATIONS.md). Then ask someone outside to rebuild one day's score from the public archive, and fix whatever stopped them.
- **Stop when.** One outsider has reached the same whole number unaided.

### The dashboard and role pages

- **Bar.** In under one minute a reader can say whether demand is growing, which roles are moving and how complete the evidence is ([NORTH_STAR.md](NORTH_STAR.md)). Nothing runs off the side at thirteen widths from 320 to 1920 pixels.
- **Good.** When evidence is missing the page says so and shows no number (`e2e/index-availability.spec.ts`).
- **Bad.** 20 December 2026: an empty feed fell back to zero, and the page called the market contracting (202faad).
- **Check.** Blocks the merge: `npm run test:journeys` opens the screens in a browser, 75 checks on made-up readings, and `npm run test:references` opens the role pages with scripts off. They measure fit, dates, focus, failure messages, paper and high contrast. Content cut off inside a panel can pass, and nothing here knows whether anyone understands the page. Run by hand: `npm run test:e2e`, which also compares pictures with the reviewed ones.
- **Judge.** Five readers who have never seen it. Nobody has asked them yet.
- **Last result.** 26 December 2026, after the new look ([DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)): all 75 pass, and the Linux pictures were taken again and looked at one by one. The Windows pictures still show an earlier design. Understanding has never been measured.
- **Raise it.** Show the page to five people for one minute on a phone and write down their three answers. Change the one line most of them got wrong. Then check the question box on a real Android phone: [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) asks for it and no result is recorded.
- **Stop when.** Four of five answer all three correctly.

### The API, agent tools and feed

- **Bar.** Five public reads and four agent tools answer without a key, agree with each other to the digit, and refuse to quote a date they cannot support.
- **Good.** `scripts/mcp-evidence.test.mjs` feeds the agent tools broken, late and oversized answers. Each must be refused with no part of it quoted.
- **Bad.** 22 December 2026: the public key shipped in the website was enough to start a paid collection or send an alert email (63b45ca).
- **Check.** Blocks the merge: `npm test` runs `scripts/current-reading.test.mjs`, `scripts/mcp-evidence.test.mjs`, `scripts/agent-discovery.test.mjs` and `supabase/functions/_shared/service-auth.test.ts`. They use local handlers, so a failed deployment would not show. Run by hand: `npm run smoke:release -- --skip-metered` against the live service, after a release.
- **Judge.** An agent that has only the public instructions in `public/llms.txt`.
- **Last result.** 23 December 2026: 19 live checks passed ([PULSE_OPERATIONS.md](PULSE_OPERATIONS.md)).
- **Raise it.** Give three different assistants only the site's address, ask each for today's reading with its date and band, and record what each got wrong. Fix the wording in the file it read.
- **Stop when.** All three quote it correctly in two different weeks.

### Accounts and API keys

- **Bar.** Reading and quoting need no account. A developer who wants a key can sign up, make one, use it and delete it without help. The key is shown once, and a count that could not be confirmed says so.
- **Good.** One account cannot hold a sixth key, even when the count the function read was out of date (`scripts/key-management.test.mjs`).
- **Bad.** Until 30 May 2026 every new sign-up failed on the live site, because the database wrote to a table that did not exist. It was found by hand, by making a test account (9623e2c).
- **Check.** Blocks the merge: `npm test` runs `scripts/key-management.test.mjs`, `scripts/key-list.test.mjs` and `scripts/auth-flow.test.mjs` on a local database and made-up accounts. None of them signs anyone up, so a fault like the one in May would pass.
- **Judge.** A developer who has never used it.
- **Last result.** 24 December 2026: passes. No live sign-up is recorded since the repair of May.
- **Raise it.** On Krish's yes, sign up on the live site with a test address, make a key, read the index with it and delete the key. It costs nothing. The test account stays until Krish removes it.
- **Stop when.** That works once after each release that touches accounts. A key unlocks nothing, so add no more to it.

### The method page and the changelog

- **Bar.** Both describe the method as the code runs it. Every change to what the number means has a date and a measured effect, and old readings are not rewritten.
- **Good.** The changelog corrects our own published error: a count of 10.7 independent inputs was really 4.4 (`content/pages/changelog.md`, 23 October 2026).
- **Bad.** 22 December 2026: one source window had been changed with no changelog entry, and the drawer on the dashboard described an old rule for the 08:00 run (8340ea7, ddf2319).
- **Check.** Blocks the merge: `npm test` runs `scripts/surface-evidence.test.mjs`, and `npm run docs:audit` compares the published input list and counts with the code. Neither notices a rule that changed without an entry.
- **Judge.** A labour-market analyst who tries to repeat the method from the page alone.
- **Last result.** 24 December 2026: both pass. No analyst has tried.
- **Raise it.** Make a pull request that changes `supabase/functions/_shared/fwi-method.ts` or `supabase/functions/_shared/outlier.ts` say in its description which changelog entry covers it, or why none is needed.
- **Stop when.** One analyst repeats it without asking a question.

### The weekly brief

- **Bar.** A reader can paste it into a newsletter as it stands: the date, the band, a true seven-day comparison and the limits.
- **Good.** A week with no reading is reported as unknown even when a nearby day exists (`scripts/publication-exports.test.mjs`).
- **Bad.** 22 December 2026: the live text version still said 20 inputs while the data version counted 14 ([AGENT_INTEGRATION.md](AGENT_INTEGRATION.md)).
- **Check.** Blocks the merge: `npm test` runs `scripts/publication-exports.test.mjs` and `scripts/insight-receipts.test.mjs`. They hold figures, dates and the evidence behind the commentary. They cannot tell a dull brief from a useful one.
- **Judge.** An editor who might print it. None has been asked.
- **Last result.** 24 December 2026: passes. Usefulness has never been measured.
- **Raise it.** Give readers a way to it. The pricing page lists a weekly brief, but the only button that opens one is in `src/components/layout/Navbar.tsx`, which no page uses. The role pages link to it; the dashboard does not. A link is a visible change, so show Krish first. Then ask three people who write about hiring which sentence they would print.
- **Stop when.** One of them prints a line from it.

### Ask the Index

- **Bar.** It answers a question from the published evidence only, never gives half an answer, and never asks the model again without the reader.
- **Good.** If the reading changes while the box is open, the reader's draft stays and they decide whether to ask again (`e2e/reading-journeys.spec.ts`).
- **Bad.** 23 December 2026: the one authorised live question stopped before it finished. The old code recorded no reason, so the cause is unknown (94ffaeb).
- **Check.** Blocks the merge: `npm test` runs `scripts/verdict.test.mjs`, and `npm run test:journeys` follows a question through delays, stops and retries. All of it uses simulated answers. No check reads a real one.
- **Judge.** Somebody who knows the market and did not write the prompt.
- **Last result.** 24 December 2026: the simulated checks pass. No finished live answer is recorded since the repair of 23 December.
- **Raise it.** One live question, paid for and approved by Krish: `npm run smoke:release` sends one. Then collect 20 real questions, with names removed, and mark the answers right, wrong or evasive.
- **Stop when.** 18 of 20 are right and none invents a figure.

### The answer pages

- **Bar.** A journalist could print the first two sentences as they stand. The page never states a live number. The full list is in [ANSWER_HUB.md](ANSWER_HUB.md), "Quality bar".
- **Good.** `content/answers/how-reliable-is-the-fractional-working-index.md` tells the reader in its second sentence that the outside test failed.
- **Bad.** 21 October 2026: the first version of that page told readers the inputs were worth 10.7 independent ones (c8972f9). The true figure was 4.4.
- **Check.** Blocks the merge: `npm run answers:check`, and `npm test` runs `scripts/answers-lib.test.mjs`. They check length, sources, dates and banned claims. A wrong figure with a source beside it passes.
- **Judge.** Krish, or a journalist who has not read the repository.
- **Last result.** 24 December 2026: all five pass. No page has been added since 21 October, against a target of one a week.
- **Raise it.** Write the next open question in `content/answers-backlog.md`, or change the weekly target to one that will be met.
- **Stop when.** A question has no reader. Do not write one to fill a week.

### The partner application

- **Bar.** A specialist firm can see what the proposed pilot is, what it is not, and how to apply, without sending records, fees or names.
- **Good.** The email it opens asks for the firm, its roles and its volume, and says what to leave out (`src/components/PublicOffers.tsx`).
- **Bad.** 31 October 2026: the date set for proving the offer passed with no result recorded ([CORPORATE_STRATEGY.md](CORPORATE_STRATEGY.md) section 8).
- **Check.** Blocks the merge: `npm run test:journeys` walks from the menu to the email in `e2e/reading-journeys.spec.ts`. It stops before anything is sent. It cannot tell whether a firm wants this.
- **Judge.** A firm that pays.
- **Last result.** 24 December 2026: the walk passes. Nothing here records an application or a payment.
- **Raise it.** Krish decides first: record the results, set a new date, or stop the offer. Improve the page only after that.
- **Stop when.** He stops the offer. Then take it off the pricing page.

### The content radar

- **Bar.** Once a week, a list of topics and questions people are raising, each tied to a source that can be opened. It is served through the agent tools and a feed. The dashboard tab is off unless a setting turns it on (`src/lib/radar.ts`).
- **Good.** An answer from the model that names a source it was not given cannot replace a complete week (`supabase/functions/_shared/radar-generation.test.ts`).
- **Bad.** Until 14 December 2026 a failed or stale run could overwrite a good week (f01c9f3).
- **Check.** Blocks the merge: `npm test` runs `supabase/functions/_shared/radar-generation.test.ts`, `supabase/functions/_shared/radar-health.test.ts` and `supabase/functions/_shared/radar-sample.test.ts`. They hold the shape and the sources, and say nothing about whether a topic is worth writing about.
- **Judge.** Whoever writes from it.
- **Last result.** Never measured for usefulness. Whether anyone reads it is not recorded.
- **Raise it.** Take the last four weeks, mark each topic used or not used, and see whether the top three beat a guess.
- **Stop when.** Nobody has used a topic in four weeks. It pays for searches and a model call every Monday, so propose switching it off.

## The loop

1. For an input or the method, follow [DATA_QUALITY_STRATEGY.md](DATA_QUALITY_STRATEGY.md) section 5: one measured result a week, and four weeks below the floor before a retirement is proposed. The floor rule still waits for Krish.
2. A new input passes the entry gate in [CITABILITY.md](CITABILITY.md) and joins on a dated Monday, after his ruling.
3. For the pipeline, run `/weekly-audit` and answer section 8 of [WEEKLY_PIPELINE_AUDIT.md](WEEKLY_PIPELINE_AUDIT.md). It asks for one improvement a week. Nobody is scheduled to do it.
4. For a page or a tool, write the failing test first, fix it, then run the commands under "Verification" in the [README](../README.md).
5. After a merge, read the live result back with [PULSE_OPERATIONS.md](PULSE_OPERATIONS.md). A green merge is not a live fix.

## Focus on

- The scale of the profile-count input. It alone stops the 30-day streak. If it moves and no input misses again, the streak can start on 16 January 2027 and end on 14 February, one day before the deadline ([log](citability-log.jsonl), 23 December 2026).
- Proof from outside. One test failed, one is overdue and one is now due ([DATA_QUALITY_STRATEGY.md](DATA_QUALITY_STRATEGY.md) section 1).
- The weekly improvement step. Its last recorded result was committed on 15 November 2026, for the week of 22 October (5a45c17).
- Collection. Point 2, the inputs, lost marks on every one of the 57 days in the [log](citability-log.jsonl).

## Avoid

- Adding an input because it returns a number. Eight of 16 never moved (e4d5572).
- Taking a merge for a release. The deployment key was invalid from 18 November to 8 December 2026, and four changed functions merged in that time did not go live (`.github/workflows/deploy-functions.yml`).
- Changing a reading that is already public (8340ea7).
- Judging a day before its data is due. Late runs scored five days wrongly between 11 and 16 December 2026 (adac18c).
- Searching many correlations and quoting the best. One of 288 looked good and is not claimed ([DATA_QUALITY_STRATEGY.md](DATA_QUALITY_STRATEGY.md) section 1).

## Misses that became checks

| Date | What got through | What stops it now |
|---|---|---|
| 23 October 2026 | Inputs that never moved counted as evidence (e4d5572) | The movement rule in point 2 of the daily score |
| 23 October 2026 | A trial input's matches were about something else, seven out of seven | A dated relevance sample before any text input can join: `scripts/trial-evidence.test.mjs` |
| 13 to 19 November 2026 | One supplier refused the account and three inputs were dark for six days with no notice (3fbb3fd) | An issue on the first refused day: `scripts/input-watch-lib.test.mjs` |
| 11 to 16 December 2026 | Late runs scored days that were not due (adac18c) | `scripts/publication-day.test.mjs` |
| 20 December 2026 | An empty feed read as a contracting market (202faad) | `e2e/index-availability.spec.ts`, on every pull request |
| 22 December 2026 | Pull requests ran no tests (63b45ca) | `.github/workflows/checks.yml` |
| 23 December 2026 | The API's suggested citation linked to the home page, which shows a different day tomorrow (501e3b6) | `scripts/current-reading.test.mjs` |
| 24 December 2026 | 14 browser checks of the phone layout ran in no workflow | `npm run test:journeys` now runs every browser test |
| 24 December 2026 | The operations guide was missing from both document lists, and four guides were never checked for broken links | `npm run docs:audit` reads the whole folder and both lists |
| 1 December 2026 | Every role of one input passed the top of its scale, so it stopped moving | No check yet. The daily score notices after 28 days. A daily notice when every role reads 100 would take one |
| 22 December 2026 | A rule changed with no changelog entry (8340ea7) | No check yet |
| 28 to 30 December 2026 | Our 25 second limit cut off nine paid LinkedIn searches, and each day was emailed as a failed ingest although its reading was published | The limit is 50 seconds, held inside the collector budget by `supabase/functions/_shared/dataforseo.test.ts`. Since 30 December the email checks the archive and says whether the reading was published, held by `scripts/daily-ingest.test.mjs` |
| 26 October to 30 December 2026 | One input averaged only the roles that answered, so an outage moved its value from 29 to 77.5 | No check yet |

## Open

- Krish: the new scale for the profile-count input, the floor rule, the commercial result of 31 October, and one paid live question. [NOW.md](../NOW.md) lists what else waits for him.
- Krish: [NORTH_STAR.md](NORTH_STAR.md) still gives 13 January 2027 as the earliest start. The log now says 16 January.
- Next session: three trial inputs are listed as ready for a ruling, but their relevance samples are dated 23 October 2026 (`docs/trial-relevance.json`) and a sample expires after 60 days. They need a fresh one first.
- Not proven: that a stranger understands the dashboard, that an assistant quotes the index correctly, or that any firm wants the partner benchmark.
