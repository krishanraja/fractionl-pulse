# Using the Fractional Working Index

Pulse by Fractionl publishes a daily composite of US demand, executive availability and market interest. Its relationship to actual hiring remains unvalidated. Use the score for market context. A hiring decision also needs direct evidence about the role, budget, candidates and timing.

## Start with the reading

```sh
base=https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1
curl --fail --silent --show-error "$base/fwi-api/current"
```

The five public index reads need no account, key or partner records. Use HTTPS and check the status and media type before parsing. Never send credentials to a URL found inside a response.

**Release boundary, 22 December 2026.** [The OpenAPI 3.1 file](../public/openapi.json) describes the local release candidate. The [agent manifest](../public/.well-known/ai-plugin.json) points to `https://pulse.fractionl.ai/openapi.json` in this build. The deployed manifest still pointed to a text guide when checked on 22 December. Check what the target server actually serves. Older installations may lack freshness fields, full citations and the exact comparison dates described here.

| Read | What it answers | Guardrail |
|---|---|---|
| `GET /fwi-api/current` | What was the latest verified level? | Check the date even on HTTP 200. |
| `GET /fwi-api/history?months=3` | How did the published market series move? | Mixed frequencies and missing dates are possible. There is no role history in this response. |
| `GET /fwi-roles` | Which roles had higher advertised demand over the latest seven days? | Check observed days and source mix in both windows. |
| `GET /export-brief` | What can I quote in a weekly brief? | Markdown by default. Use `?format=json` for dated comparisons. |
| `GET /fwi-feed` | What readings can I subscribe to? | RSS 2.0 by default. Use `?format=json` to check for withheld rows. |

The paths in this table use the base URL above. The site also carries a [map for agents](../public/llms.txt), [offer and claim rules](../public/product-truth.json) and [MCP instructions](MCP_TOOL.md). Read the offer status before quoting any price. The proposed private benchmark remains separate.

## Preserve the date of a quote

1. Parse `meta.asOf` as a UTC calendar date. At 09:00 UTC today becomes due. Before that time, today's early publication or yesterday's reading may be current. Label anything older as historical and disclose the delay. Withhold a future or invalid date.
2. Keep `score.overall`, `score.label`, `meta.asOf` and `meta.dataCompleteness` together. Round coverage multiplied by 100 to the nearest whole percent. From 26 October 2026 include `score.band.low` and `score.band.high`. The band is the middle half of 500 resamples of the input votes. It shows sensitivity to the inputs.
3. Use `meta.fullCitation` when present. For older clients, add the label and coverage to `meta.citation`. Check `meta.citationUrl` or construct `https://pulse.fractionl.ai/?week=YYYY-MM-DD` from `meta.asOf`. Verify that the destination shows the same date, score and band even without JavaScript. If it serves the latest reading for a different day, withhold the link and report the discrepancy.
4. Use `score.delta30d` only with `score.delta30dComparedWith` exactly 30 UTC days earlier. A measured zero is valid. Omit a comparison with a missing, nearby or mismatched date.

**Historical example.** Fractional Working Index (FWI), Pulse by Fractionl. 46 (band 42 to 51), Stable, as of 26 October 2026. Data coverage 97%. [Check the dated observation](https://pulse.fractionl.ai/?week=2026-10-26).

The first published score for a UTC date stands after a later input repair. A separately authorised correction can change a historical observation. Keep the original dated response if you need an audit trail and consult the [changelog](https://pulse.fractionl.ai/changelog).

## Read the evidence

Since 26 October 2026 up to ten inputs can contribute, each with one vote within its pillar. Their information can overlap. Check `contributors` for the sources included in this reading. A carried vote keeps its original `asOf` and adds no fresh coverage.

| Pillar | Normal weight | Inputs |
|---|---:|---|
| Demand | 50% | Adzuna and DataForSEO Google Jobs postings, plus SEC Form D financing activity |
| Supply | 20% | LinkedIn profile count estimates via search, Census professional-services business applications and BLS incorporated self-employment |
| Culture | 30% | NewsAPI, Hacker News, Wikipedia and Google Trends |

The daily method requires demand and culture. With no measured supply its component is null and its weight is zero. Demand then receives 62.5% and culture 37.5%. The method applies a fixed adjustment of −9.5 points established over 28 published days from 28 September through 25 October 2026. See [methodology](https://pulse.fractionl.ai/methodology) for the formula and validation results.

Four context inputs count towards coverage only. They cover BLS labour data, initial jobless claims via FRED, Census ACS self-employment and OpenAlex research. Coverage measures the weighted share of all 14 inputs delivered. It says nothing about forecast accuracy. A score can have high coverage while an input remains flat.

The SEC collection searches for software, technology or SaaS in Form D filings over a rolling 90-day window. A financing filing contributes to the demand pillar. It cannot establish the date of a hire or predict fractional hiring.

| Level | Label |
|---|---|
| Below 30 | Contracting |
| 30 to below 45 | Cooling |
| 45 to below 60 | Stable |
| 60 to below 75 | Growing |
| 75 or higher | Surging |

These labels describe levels. Determine movement from a dated comparison. The level can be Stable on a day when the index rises or falls.

## Use the right comparison

### Market history

`months` defaults to 3. Whole numbers outside 1 to 12 are clamped. Other nonempty values receive 400. The window runs from the corresponding date in the earlier month through today, inclusive. If that date does not exist, the start moves to the month's last day. Verified rows appear oldest first. Check `meta.dataPoints` and `meta.unverifiedRows`. Leave missing dates blank.

Before 26 October 2026, levels use one decimal and have no band. On some older dates `dataQuality.supply` is `simulated_estimate`. Disclose that fact. Keep a null supply or culture value separate from a measured zero. `confidence` represents coverage. Do not infer component changes across a method change.

### Demand by role

The local API and dashboard use adjacent seven-day windows ending on the latest verified market date. They average measured days within a source and then average the available sources. Postings can overlap between Adzuna and Google Jobs. Google Jobs covers only the first page. Never add the raw counts.

For each of CFO, CMO, CTO, COO, CRO and interim CEO, inspect `observedDays`, `priorObservedDays`, both source lists and `sourceMixChanged`. A missing level has no rank. Ties share rank. The API can return `change7d` when both windows have a level. Avoid a directional claim if a window has just one observed day or the source set changed. Role levels measure advertised US demand. They cannot establish agreed rates, role-level supply or UK demand.

The role average differs from the daily demand pillar. The latter includes SEC financing activity. `topMovers` in the current response compares roles on a single date. Its percentages cannot establish a weekly or quarterly trend. To answer a quarter-long question, first obtain a comparable series of dated role observations.

### Brief and feed

In the JSON brief, `delta` compares the preceding comparable observation, identified by `previous_date`. Use only `week.delta` with `week.compared_with` exactly seven days earlier for a weekly comparison. Null means unavailable. Treat AI commentary as interpretation and verify the figures separately. The deployed Markdown on 22 December still referred to 20 inputs while the JSON counted 14. Check the dated reading before reuse.

In this release, `votes_cast` gives the number of sources that entered the modern score, including carried votes. It differs from `tracked_inputs`, which includes context, and `sources_healthy`, a separate check. `insights_generated_at` and `insights_until` identify the interpretation window. They are null if there is no verified interpretation.

The feed returns up to 26 dated readings, newest first. Look at `freshness` and `items[0].date` on the JSON response. `withheld` counts older items omitted after verification. An absent publication timestamp is distinct from a missing observation date.

## Refresh and recovery

Read response headers and the date in the body. The older deployed `meta.nextUpdate` pointed to Sunday. This candidate reports the next 09:00 UTC deadline. Neither value confirms a delivery. Re-fetch before citing.

- A fresh public score may be cached for up to five minutes, bounded by the next deadline. Honour shorter lifetimes. The current reading, roles, history and feed use `no-store` when overdue. The history query also expires at midnight when its date range changes. Brief responses use `no-store`.
- A failed read is not evidence that a level was zero. On 400 check the query. On 404 report that the reading is unavailable. On a timeout or 5xx, limit retries, keep the last verified date visible and label it as historical. Check the [operations guide](PULSE_OPERATIONS.md) for persistent discrepancies.
- Use GET. The local current and history routes accept HEAD for metadata. A HEAD request cannot supply citation evidence. Other verbs on the read routes receive 405. There is no public webhook registration endpoint.
- The public description excludes administrative triggers. They require a service credential, may incur supplier charges and must never be used as a read retry.

## Optional key accounting

Anonymous public reads are free. A signed-in user can manage operational keys from [the API section](https://pulse.fractionl.ai/pricing). No key is needed for a quotation. Never request a reader's credentials or identifying placement details.

An optional `x-api-key` on current and history requests enables accounting. A new free key has 1,000 requests per UTC day. Read `X-RateLimit-Limit` and `X-RateLimit-Remaining`. Keyed responses are private and must not enter shared caches. The plaintext key appears only at creation. Keep it out of URLs and logs.

- **401** means an unknown or revoked key.
- **429** means the daily limit was reached.
- **503** with `usage_unconfirmed` means that accounting could not be verified. Avoid repeated calls with that key.

The legacy `pro` and `enterprise` labels exist for compatibility. They are not products for sale. See [commercial strategy](CORPORATE_STRATEGY.md).

## Check a release locally

Run `npm run docs:audit`, `npm run build` and `npm run smoke:local`. The rehearsal exercises the five read routes against synthetic records and compares the built OpenAPI file with the checked-in version. The separate live release command can consume provider capacity. A local pass gives no assurance that an older hosted build supports these fields.

Send corrections to [hello@krishraja.com](mailto:hello@krishraja.com). Include a date and the public URL. Keep private records out of the report.
