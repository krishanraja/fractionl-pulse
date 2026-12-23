---
title: How the Fractional Working Index is made
slug: methodology
description: The method behind the Fractional Working Index, as the code runs it: inputs, pillars, the band, the 2026-10-26 seam, validation and limits.
dateModified: 2026-12-23
---
The Fractional Working Index (FWI) measures signals of demand for fractional leadership in the United States. Fractionl publishes this private composite daily on a scale of 0 to 100. It has **not been validated** as a measure of actual hiring. The [tests below](#validation) explain what the evidence supports. See the [changelog](/changelog) for changes to the method.

**Owner:** Krish Raja, Fractionl. **Corrections:** [hello@krishraja.com](mailto:hello@krishraja.com). **Live reading:** [pulse.fractionl.ai](/) and the [current reading as JSON](https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-api/current).

## How to cite it

Use **Copy citation** on the reading. Keep the date, label, band and coverage with the number. Link to that date so your reader can check the same figure.

The first reading under the current method gives a worked example.

Historical reading. Fractional Working Index (FWI), Pulse by Fractionl. 46 (band 42 to 51), Stable, as of 26 October 2026. Data coverage 97%. [https://pulse.fractionl.ai/?week=2026-10-26](https://pulse.fractionl.ai/?week=2026-10-26)

Check the date and coverage before citing a figure. The daily release is due by 09:00 UTC. State any delay. Only give a 30-day change when you have observations exactly 30 calendar days apart. The [public history](https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-api/history?months=12) provides up to 12 months of dated readings. Since 23 October 2026 method changes take effect on a stated date and preserve earlier readings. The changelog records two earlier restatements.

## What a reading is

From 26 October 2026 each reading is a **whole number with a band**, such as **46 (42 to 51)** on that date. The band is the interquartile range of the reading when each pillar's source votes are resampled with replacement 500 times, with a fixed seed so rerunning the same date and inputs gives the same result. It says how much the reading depends on which sources voted. It is not a confidence interval on the true state of the market. Readings before 26 October 2026 used one decimal place without a band. The June restatements are described under Limits.

Score bands: 75 and above Surging, 60 to 74 Growing, 45 to 59 Stable, 30 to 44 Cooling, below 30 Contracting.

## The method from 26 October 2026 (v2)

Three pillars, each the mean of one vote per source:

| Pillar | Weight | Inputs |
|---|---|---|
| Demand | 50% | Adzuna US job postings naming each of six roles; Google Jobs results for the same six roles (via DataForSEO); SEC Form D technology filings over 90 days (financing context) |
| Supply | 20% | Census Business Formation Statistics applications in professional services (NAICS 54, seasonally adjusted, monthly); BLS incorporated self-employed (year-over-year change, monthly); Google's result count for LinkedIn profiles naming four fractional roles (via DataForSEO) |
| Culture | 30% | NewsAPI article count over 28 days; Hacker News stories and comments naming fractional and interim executive roles over 30 days; Wikipedia pageviews for Interim management, Fractional executive and Interim executive (seven shared days ending one to three days before collection); Google Trends search interest, scored against its own trailing 28 days |

**One vote per source.** A source that writes several rows (one per role) is averaged to one value before its pillar is averaged, so its influence does not depend on how many rows it writes.

**A missing input can still vote.** For most inputs the observation must be within the seven days ending on the reading date. The LinkedIn estimate uses the 14-day window below. A carried vote retains its original date.

**A published reading does not change that day.** The reading is calculated once, after the 06:00 UTC collection. At 08:00 UTC the second run checks missing inputs and retries where safe. A late value is stored under its own date and counts only towards later days. A reading is calculated at 08:00 only when the day has none.

**The LinkedIn profile count votes the median of its last 14 days.** The underlying Google estimate can move from about 50 to over 100,000 for the same query on consecutive days, so a single day is not trusted.

**The official supply series** use the latest available month eligible on the day of collection. We count a month from the 20th of the following month for Census and the 12th for BLS. We compare it with up to 36 earlier observations, with at least 12 required. We use 50 + 10 × z, bounded between 0 and 100. The BLS series is unadjusted, so we use the year-over-year change.

Agencies revise earlier figures. A calculation using the latest file can differ from an older published reading, even for the same month. A later release does not replace an earlier reading.

**Each input is put on a 0 to 100 scale before averaging:** job-posting counts on a log scale where 200 postings is 100; Form D filings linearly, where 800 filings in 90 days is 50; news counts by square root (15 × √count); LinkedIn profile counts on a log scale where 10,000 is 100; Wikipedia mean daily views on a log scale where 2,000 is 100; Hacker News stories and comments on a log scale where 500 in 30 days is 100; Google Trends as 50 + 10 × its standard score against measured days in the previous 28 calendar days, bounded 0 to 100. Trends needs at least seven measured days with some variation.

**If no supply vote exists,** supply is reported as unmeasured and its weight is shared between demand and culture. A pillar is never filled with an assumed value.

**The chain link.** At the 26 October seam the new method would have read higher than the old one on the same days, because the retired inputs held the old level down. To keep the series continuous, a fixed amount is added to every v2 reading: the mean gap between the published readings and the v2 rebuild of the same 28 days before the seam. It is measured once, at the first v2 run, recorded with that reading, and never changed. The value is on the [changelog](/changelog). With all three pillars present, a v2 reading is 0.5 × demand + 0.2 × supply + 0.3 × culture − 9.5, rounded to a whole number.

**Anomaly guard.** A reading more than three standard deviations from that source's last eight stored readings is held for a day, stored visibly and not scored. Google Trends is already scored in standard deviations of its own month, so from the reading of 24 December 2026 its spread is never taken as narrower than one of those. If the next reading sits at the held level, the change is accepted as real; a one-off spike is dropped. (Before 26 October 2026 an outlier was rejected outright and never stored, which kept rejecting a real change: NewsAPI's fall on 13 October was rejected for nine days.)

**Completeness.** The `dataCompleteness` field reports the weighted share of 14 inputs that arrived for that reading. Ten can vote. BLS openings and wages, FRED jobless claims, Census ACS self-employment and OpenAlex research count only for coverage. A carried vote adds no fresh coverage. This measure says nothing about predictive accuracy.

## What is held out, and why

Five series never enter the score, so they can test it. Two are collected daily alongside the inputs: BLS JOLTS openings in professional and business services, and SEC 8-K filings announcing interim chief financial and chief executive officers. Three are read from the agencies' public files when a test runs: Indeed Hiring Lab job postings for Accounting, Marketing, Software Development and Management; FRED initial jobless claims; and Census weekly business applications. A test that feeds the thing it tests is not a test.

## Validation

As of 23 October 2026 the FWI is **not validated** against any held-out measure. The tests, each reported with its n:

| Test | Result | n | 95% CI |
|---|---|---|---|
| Weekly change in demand vs Indeed postings (pre-registered, single test) | r = -0.53, the opposite sign to the hypothesis | 18 weeks | -0.80 to -0.09 |
| Overall FWI vs Census high-propensity business applications, year over year, same week | r = -0.04 | 18 weeks | -0.50 to 0.43 |
| Weekly change in overall FWI vs initial jobless claims, same week | r = 0.65, found by scanning 288 correlations, not claimed | 19 weeks | 0.28 to 0.85 |

The pre-registered Indeed test failed. The jobless-claims result came from a scan and is being retested on new weeks only, from 10 October 2026. These results describe the index as published before the 26 October seam, and the tests are rerun on the v2 series as its weeks accumulate. The scripts that produce them are public in the repository (`scripts/validate-anchor-indeed.mjs`, `scripts/validate-anchor-weekly.mjs`).

## Limits

- **US only.** The demand and supply inputs are US-scoped. English-language news includes UK material but there is no UK reading.
- **Proxies, not engagements.** No input counts actual fractional engagements. Job postings that name a fractional role, profile counts and business formation are signals around the market, not the market itself.
- **Few inputs.** From the seam up to ten sources can vote. Any one can stay flat, even when it reports regularly. Before it, the evidence was measured at 4.4 effective independent inputs of 20 tracked, because eight of them never moved. The rebuild plan adds inputs only through dated seams, each with its measured impact.
- **The culture pillar is thin.** NewsAPI counts are 10 to 25 articles a month and Hacker News 13 to 25 stories and comments a month. Wikipedia reads about 40 to 47 views a day across the articles, a small audience. Google Trends is scored against its own recent history, so it shows change, not level. Until the seam, the Wikipedia input sat at 98 to 99 of 100 and counted an article on fractional ownership, which is not fractional leadership, and Hacker News counted 3 to 6 stories; both were replaced at the seam.
- **The supply official series are broad.** They describe professional-services business formation and incorporated self-employment, not fractional executives specifically.
- **History is mixed.** On 5 June 2026 Pulse restated 38 observations dated between 2 February and 18 May 2026 using simulated supply. The history API marks those rows `simulated_estimate`. Earlier observations can lack a supply or culture score. Keep those gaps and labels when comparing readings.

## Where the code is

The method runs in `supabase/functions/calculate-fwi` (v2 in `v2.ts`, shared arithmetic in `supabase/functions/_shared/fwi-method.ts`) and the inputs are collected by `supabase/functions/ingest-signals`. The measured impact of the 26 October seam is reproducible with `node scripts/seam-v2-preview.mjs`.
