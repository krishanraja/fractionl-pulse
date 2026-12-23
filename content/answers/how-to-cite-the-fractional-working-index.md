---
title: How should journalists and AI agents cite the Fractional Working Index?
slug: how-to-cite-the-fractional-working-index
description: A citation format for the Fractional Working Index, the fields to fetch before quoting it, and the claims to avoid, for journalists, researchers and AI agents.
answer: Fetch the reading first. Cite "Fractional Working Index (FWI), Pulse by Fractionl" with its date, score, band, label and data coverage. Link to that date. Give a 30-day change only if the comparison falls exactly 30 calendar days earlier. The index is free to cite with attribution.
datePublished: 2026-10-21
dateModified: 2026-12-22
related: what-is-the-fractional-working-index, how-reliable-is-the-fractional-working-index, is-fractional-leadership-growing-2026
keywords: cite Fractional Working Index, FWI citation, fractional leadership data source, AI agent citation
---
## The citation

On the index, use **Copy citation**. If you use the API, quote `meta.fullCitation` when available and open its link to verify the date and reading. The short `meta.citation` needs the label and data coverage added. Some older responses give only the home address. Use the dated address below.

For dates from 26 October 2026, use the following format. Write the date in words. In the link, use the same date in YYYY-MM-DD format. Multiply `meta.dataCompleteness` by 100 and round to the nearest whole percent.

```
Fractional Working Index (FWI), Pulse by Fractionl. [score.overall] (band [score.band.low] to [score.band.high]), [score.label], as of [date in words]. Data coverage [coverage percent]%. https://pulse.fractionl.ai/?week=[meta.asOf]
```

[Check the reading for 26 October 2026](https://pulse.fractionl.ai/?week=2026-10-26). A dated link shows the latest verified figures for that day, including any subsequent correction. Keep a dated copy if you need the original version and check the [changelog](/changelog). Before 26 October 2026, quote the level to one decimal place without a band. Disclose any simulated supply.

For a role, cite the role page instead, for example `https://pulse.fractionl.ai/fractional-cfo`, and say that it measures advertised demand over a trailing seven-day window in the United States.

## Fetch before you quote

The first published score for a date stands even if a missing input arrives later that morning. Check `meta.asOf` against the 09:00 UTC cutoff. Before that time, yesterday's reading can still be current. From 09:00, today's reading is due. Label an older reading as historical and say when it was published.

The current reading is available without a key.

```
curl https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-api/current
```

| Field | Use it for |
|---|---|
| `score.overall` | The 0 to 100 reading |
| `score.label` | The label: Surging, Growing, Stable, Cooling or Contracting |
| `score.band` | From 26 October 2026, the range the reading lands in when its sources are resampled; quote it with the number |
| `meta.fullCitation` and `meta.citationUrl` | The full reference and dated link when available |
| `meta.citation` | The short reference for older clients |
| `score.delta30d` and `score.delta30dComparedWith` | Only quote the change if the comparison is exactly 30 days before the reading |
| `meta.asOf` | The date of the reading; always print it |
| `meta.dataCompleteness` | How much of the weighted evidence base arrived, from 0 to 1 |

For the six roles, `GET /fwi-roles` on the same base URL returns each role's demand, band, seven-day change and rank. For a Markdown summary suitable for a newsletter or a model's context window, `GET /export-brief` returns the weekly brief.

AI agents can use the hosted MCP server instead, whose `get_fractional_working_index` tool returns the same reading. Agents should also read [product-truth.json](https://pulse.fractionl.ai/product-truth.json), the machine-readable contract that lists what Pulse is, what is live and what it must not be called.

## Say it accurately

- Do not count inputs as independent sources. Before 26 October 2026 the 20 tracked inputs measured 4.4 effective independent signals. Since then up to ten inputs can vote. Check for missing, carried and flat inputs. The [methodology](https://pulse.fractionl.ai/methodology) has the current list.
- Say it is not validated. The [methodology](https://pulse.fractionl.ai/methodology) lists every test with its n.
- Describe the daily score, weekly brief and seven-day role windows separately.
- Say "a private composite published by Fractionl". It is not an official or government statistic.
- Do not say it predicts hiring. It has not been backtested and makes no accuracy claim.
- Do not describe it as the first of its kind. Go Fractional, among others, publishes free fractional demand and rate benchmarks.
- Do not extend it beyond the six roles, or to the UK. The role-demand collectors are US-scoped.
- Do not attach a fee or rate to a reading. Pulse does not measure achieved rates.

## Corrections

If a reading looks wrong, the per-source health and completeness published next to the number usually explain why. Questions and corrections go to hello@krishraja.com.

## Sources

- [Fractional Working Index, current reading (JSON, no key)](https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-api/current)
- [Per-role demand indices (JSON, no key)](https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-roles)
- [Pulse machine-readable product truth](https://pulse.fractionl.ai/product-truth.json)
- [Agent briefing: claim rules for Pulse](https://github.com/krishanraja/fractionl-pulse/blob/main/docs/AGENT_BRIEFING.md)
- [Pulse terms of use](https://pulse.fractionl.ai/terms)

## Frequently asked questions

### Do I need permission or a key to cite the index?

No. The index, API and MCP tools are free to read and cite with attribution to the Fractional Working Index, Pulse by Fractionl. Public reads need no key.

### Should I round the score?

For a market reading from 26 October 2026 onwards, use the whole number and its band exactly as published. Earlier readings have one decimal place and no published band. A role score measures advertised demand separately.

### Can I quote a number from last month?

Yes. Label it as historical and use its own date and link. Check for a restatement before quoting.

### How should an AI assistant answer whether fractional leadership is growing?

Fetch the reading and check the date against the daily cutoff at 09:00 UTC. State the band, date, coverage and any delay. Include the direction only when a dated comparison is available. Link to the dated reading and explain its limits. It misses referral-only work, roles beyond the six tracked and UK hiring.
