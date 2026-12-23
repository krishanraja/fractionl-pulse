---
title: Fractional Working Index changelog
slug: changelog
description: Every change to what the Fractional Working Index means, with its effective date and measured impact. The June restatements predate the October rule on preserving readings.
dateModified: 2026-12-23
---
Every change to what the Fractional Working Index measures or how it is computed is listed here with its effective date and, where it was measured, its impact. The rule since 23 October 2026: **a change takes effect from a dated seam and never restates a published reading.** Two entries from June 2026, below, predate that rule and did change published history; they are disclosed rather than hidden. Method: [how the index is made](/methodology). Corrections: [hello@krishraja.com](mailto:hello@krishraja.com).

## 24 December 2026: Google Trends is judged on its own scale

**Effective from the reading of 24 December 2026. Readings before it are unchanged.** Ruled by Krish Raja on 23 December 2026.

- **What changes.** The anomaly guard holds a reading more than three standard deviations from its source's last eight. Google Trends is already scored in standard deviations of its own month, 10 points to each. When its last eight scores sat close together, an ordinary day failed the test. The guard now never takes the Google Trends spread as narrower than 10 points. Every other input is judged as before.
- **Impact, replayed on the six Google Trends readings held from 26 October to 22 December 2026.** Two would have been scored on the day: 17 December (43 against a recent mean of 50) and 22 December (77 against 51). Four would still be held: 31 October, 28 November, 19 December and 21 December.
- **The trade.** A smaller jump can now count a day earlier. The 22 December reading followed a doubling in the underlying search figure the day before, and the old rule accepted that level one day later, on 23 December. The effect on the headline was not measured.

## 22 December 2026: late Wikipedia days, and a second try for a missing input

**Effective from the reading of 22 December 2026. Readings before it are unchanged.**

- **Wikipedia window.** The 7-day average used to end the day before the reading, and a day Wikimedia had not yet published left the input with no reading. It now ends on the latest day Wikimedia has published, at most two days earlier than before, and the stored row carries the window's last day. **Impact on the score: none expected** when the previous day was read, because that earlier window is the same one the 7-day hold already carried. What changes is that the day counts as delivered, in completeness and in the delivery record, instead of carried. From 26 October to 21 December 2026 six days stored no Wikipedia reading, and a seventh was held by the anomaly guard; none is filled in.
- **A second try at 08:00 UTC.** An input that stored nothing at 06:00 UTC is asked for once more at 08:00. **A reading already published that day does not change.** The late value is stored under its own date and counts only towards later days. A reading is calculated at 08:00 only when the day has none.

## 26 October 2026: method v2 (the seam)

**Effective from the reading of 26 October 2026. Readings before it are unchanged.** Ruled by Krish Raja on 23 October 2026.

- **Nine inputs retired** because their values never moved: four Brave-derived inputs (news, web mentions, Reddit, LinkedIn talent) stored the page size their collector requested (20), not a count; The Guardian and Mediastack stored 0 every day; Podchaser and GoFractional sat at the normalizer's ceiling of 100; Google Trends search interest sat at the normalizer's floor of 5 from 14 August 2026.
- **Two official supply series added:** Census business applications in professional services (NAICS 54) and BLS incorporated self-employed.
- **Two culture inputs replaced and one rescored**, each after a repair was tried, collected as a trial from 23 October 2026 with 60 days rebuilt from its own dated archive, and passed the entry gate: Wikipedia now reads the interim management and fractional executive articles, dropping the article on fractional ownership and the general executive-role articles that held it at 98 to 99 of 100; Hacker News now counts stories and comments naming fractional and interim executive roles, not 3 to 6 stories mentioning the word; Google Trends search interest, which was retired above for sitting at its floor, returns scored against its own trailing 28 days, so it can move. The composite has ten inputs.
- **One vote per source**, instead of one vote per stored row.
- **A missing source holds its last vote for up to 7 days**; the LinkedIn profile count votes its 14-day median.
- **Whole numbers with a band** replace one decimal place.
- **Chain-linked:** a fixed amount, measured once at the first v2 run over the 28 published days before the seam, is added to every v2 reading so the series is continuous. Measured in a preview on 23 October 2026 over 26 September to 23 October, with the ten inputs above: **-9.0 points**; on that day the published 48 would have read **49 (45 to 53)** under v2. **Fixed at the first v2 run: -9.5 points**, measured over the 28 published days from 2026-09-28 to 2026-10-25. The public [current reading](https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-api/current) records this adjustment under `meta.method`.
- **Day-to-day movement:** the standard deviation of the daily change over the 28 preview days falls from 3.6 to 2.1 points, because a source failing for a day no longer moves the pillar.
- The LinkedIn ratio guard written on 13 October 2026 switches on with v2; it had not been deployed before.
- **The anomaly guard holds, then confirms**, instead of rejecting outright. Under v1 a rejected reading was never stored, so a real level change kept being compared with the old level: NewsAPI's genuine fall on 13 October 2026 was rejected for nine days, until 21 October.

## 23 October 2026: correction to "effective independent inputs"

The figure "10.7 effective independent inputs of 20 tracked", published from 21 September 2026, was a measurement error: the calculation counted an input that never moves as perfectly independent. Measured correctly, the figure was **4.4**. No reading changed; the statement did.

## 21 September 2026: supply-intent search terms retired

Four Google Trends supply-intent terms sat at the reporting floor. Over the 113 days from 1 June 2026 they contributed on 56 and pulled the supply pillar from 65.13 to 59.71 on those days, **-1.08 on the headline**. Removed from the reading of 21 September 2026; earlier readings unchanged. Absent trend readings stopped being counted as zero from the same date.

## 11 August 2026: provider change for search-derived inputs

Search, jobs and LinkedIn-profile inputs moved from SerpAPI to DataForSEO after one exhausted account took out four inputs on 4 August 2026. Input names were kept for continuity. Impact not measured.

## 5 June 2026: simulated supply on 38 historical days (restated history)

On 38 days before measured supply existed, a supply value was estimated and the overall reading recomputed with it. Each of those days carries `supply: simulated_estimate` in the history API, and the original overall reading is preserved in the row's metadata. This changed published readings.

## 2 June 2026: placeholder values removed (restated history)

The pipeline had been writing placeholder values (supply 0, 10 or 50; culture 50) when an input was missing. 114 supply and 40 culture placeholders were set to null and the affected overall readings recomputed, with the originals preserved in metadata and a backup table. From the same date a missing pillar is reported as unmeasured and its weight redistributed. This changed published readings.

## 30 May 2026: dead inputs retired

Four inputs that had failed on every run for weeks were removed: an Apify Google Trends actor, an Apify supply-trends actor, People Data Labs and the New York Times. Readings from that date on. Impact not measured.
