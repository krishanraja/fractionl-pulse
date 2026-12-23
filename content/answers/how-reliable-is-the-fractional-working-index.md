---
title: How reliable is the Fractional Working Index?
slug: how-reliable-is-the-fractional-working-index
description: What backs a Fractional Working Index reading: its band, completeness, how much independent evidence it rests on, its guards, and its failed validation.
answer: Treat the index as a directional measure of US market signals. A pre-registered test against Indeed postings failed. Since 26 October 2026 each reading has a band and up to ten inputs can vote. Check the date, coverage and carried votes before citing it. The 4.4 independent-input estimate applies to the previous method.
datePublished: 2026-10-21
dateModified: 2026-12-23
related: what-is-the-fractional-working-index, how-to-cite-the-fractional-working-index, is-fractional-leadership-growing-2026
keywords: Fractional Working Index methodology, FWI reliability, data completeness, fractional market data quality
---
## What you can check on every reading

- **Data completeness.** Since 26 October 2026 the index has tracked 14 inputs. Ten can vote and four provide context. Each carries a weight for coverage. `meta.dataCompleteness` reports the share of that weight that arrived for the reading, from 0 to 1. A carried vote adds no fresh coverage. This figure says nothing about forecast accuracy.
- **Per-source health.** The dashboard's sources and methods view publishes the health of each input next to the number rather than in a footnote.
- **Provenance in history.** Rows returned by `GET /fwi-api/history` carry a data-quality field. Thirty-eight days of early supply history are labelled as a simulated estimate rather than passed off as measured.

## How much independent evidence is there?

Pulse measures this rather than assuming it, as the **effective number of independent inputs**: the participation ratio of the inputs' correlation matrix, where 20 fully independent inputs score 20 and 20 identical ones score 1.

The figure published from 21 September 2026, **10.7 effective inputs of 20 tracked**, was wrong. On 23 October 2026 the calculation was found to count an input whose value never moves as perfectly independent, and eight of the 20 inputs had not moved once since June: four stored a search provider's page size, two stored zero, two sat at the top of their scale. Measured correctly, the figure is **4.4**. The hypothesis written down before the first measurement, about five, was right.

The [method change on 26 October](https://pulse.fractionl.ai/changelog) retired nine inputs, added two official supply series and replaced two culture measures. Search interest returned on a scale relative to its recent history. Ten sources can now vote. They can still overlap or stay flat. During the 28 days ending 22 December 2026 the normalised LinkedIn profile estimate did not move on the days it reported.

## Guards against bad data

- **Anomaly guard.** A reading more than three standard deviations from recent observations is held for confirmation. From 24 December 2026, Google Trends uses a minimum spread of one unit on its standardised scale. A second observation at the new level can confirm a genuine change.
- **One vote per source.** For most sources a vote must come from the seven days through the reading date. An earlier observation keeps its date and adds no fresh coverage. After the window expires, the set of votes can change.
- **Median on volatile counts.** A supply proxy built on a search engine's estimated result count can swing between about 50 and over 100,000 for the same role. From 26 October 2026 it votes the median of its last 14 days, and a reading more than ten times from that median is treated as missing.
- **Health from persisted rows.** Since September 2026 a source counts as healthy only when its readings were actually stored, not merely because the collector reported success.
- **Retiring inputs that add nothing.** In September 2026 a supply input whose search terms sat at a reporting floor, and so measured no real variation, was retired and its weight redistributed within its pillar.

## What has not been established

- **External validation.** The index is not validated. A single test written down before the data was pulled, weekly change in the demand pillar against Indeed's postings index for the matching functions, came out at r = -0.53 over 18 weeks, the opposite sign to the hypothesis. Against Census business applications the correlation is about zero (r = -0.04, n = 18). A positive link with weekly jobless claims (r = 0.65, n = 19) was found by scanning 288 correlations and is not claimed. Every test and its n are on the [methodology page](https://pulse.fractionl.ai/methodology).
- **What the band is and is not.** From 26 October 2026 the band beside each reading is the range the number lands in when its sources are resampled. It says how much the reading depends on which sources voted, not how far it is from the true state of the market.
- **Forecasting.** It has not been backtested and makes no predictive-accuracy claim. SEC Form D filings are included as financing context, not as a validated leading indicator.

## How to use it responsibly

Give the score, label, date and data coverage together. From 26 October 2026, include the band. [Link to the dated reading](/answers/how-to-cite-the-fractional-working-index). Quote a 30-day change only if the comparison is exactly 30 days earlier. The index misses referral-only work, roles beyond the six tracked and markets outside the US.

## Sources

- [Data quality and evolution strategy](https://github.com/krishanraja/fractionl-pulse/blob/main/docs/DATA_QUALITY_STRATEGY.md)
- [Technical specification: composite, completeness and anomaly guard](https://github.com/krishanraja/fractionl-pulse/blob/main/docs/TECHNICAL_SPEC.md)
- [Fractional Working Index, current reading (JSON, no key)](https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-api/current)
- [Pulse machine-readable product truth](https://pulse.fractionl.ai/product-truth.json)

## Frequently asked questions

### Is the Fractional Working Index an official statistic?

No. It is a private composite published by Fractionl. It is not an official, institutional or government index.

### Has the index been validated?

Not yet. Official labour series are collected outside the composite so that it can be tested against them, but the history is still too short for a claim, and Pulse does not make one.

### What does a low completeness figure mean?

That a smaller share of the weighted evidence base arrived for that reading. The number is still published, with the completeness beside it, so a reader can decide how much weight to put on it.

### Why publish its weaknesses?

Because an instrument people cite has to show how much evidence is behind each reading. A count of inputs says nothing about how much information they carry; measuring and publishing it does.
