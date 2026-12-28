# Data Sources: Live Inventory + Roadmap

The credibility and value of the FWI depend entirely on the quality, breadth, and freshness of underlying data. This document is the living source of truth for what's live today, what's planned, and how we monitor data quality.

---

## 1. Live Source Inventory (14 sources)

**Total since 2026-10-26 (method v2): 10 composite + 4 context (stored, not scored).** Read against `V2_SOURCES` and `SOURCE_CONFIDENCE_WEIGHTS` in code, and `contributors` in `/fwi-api/current`, on 2026-12-21.

| Pillar | Weight | Inputs that vote |
|---|---|---|
| **Demand** | 50% | Adzuna (`adzuna`), DataForSEO Google Jobs (`serpapi_jobs`), SEC Form D filings (`sec_edgar`) |
| **Supply** | 20% | DataForSEO LinkedIn count on a 14-day median (`serpapi_linkedin`), Census business applications in professional services (`census_bfs_pbs`), BLS incorporated self-employment (`bls_incorporated`) |
| **Culture** | 30% | NewsAPI (`newsapi`), Hacker News (`trial_hn_wide`), Wikipedia pageviews (`trial_wikipedia`), Google Trends on its own trailing 28 days (`trial_trends`) |
| **Context** | none | BLS (`bls`), FRED (`fred`), Census ACS (`census_acs`), OpenAlex (`openalex`) |

**What to fix first:** `serpapi_linkedin` has read a constant 100 for 28 days, because its scale tops out at 10,000 profiles and every role now counts more. It holds the citability streak at zero. The [quality manual](QUALITY_MANUAL.md#the-ten-scored-inputs) says how to work on it, and [`NOW.md`](../NOW.md) lists the rulings that wait for Krish.

### Method v1 inventory, until 2026-10-25 (history)

**Everything from here to section 2 describes the 20 inputs of method v1**, kept because readings before the seam were made with them. Nine were retired and two replaced at the seam ([`CITABILITY.md`](CITABILITY.md), "Rulings").

**Total under v1**: 16 composite + 4 context. Last reconciled against `ingest-signals` code: **2026-09-21** at `c319148`. Last reconciled against the live database: **2026-08-11**; the 2026-08-29 collector fix, the 2026-09-21 integrity and dedup fixes, and the `serpapi_supply_trends` retirement below have not been read back. The retirement is a code change only: the 2026-09-21 production verification in the code history still observed 21 healthy sources, so the deploy had not landed as of the last commit in this range.

> For the live source-by-source state at any moment, query `data_source_health` — this table, not this doc, is the operational truth.

> **Pre-cutover production readback, 2026-08-11 02:16 UTC:** the pipeline wrote the day's observation successfully at FWI **51.5 (Stable)**, but the read was degraded at **0.63 weighted completeness** with **13 contributing sources**. The principal incident was an exhausted SerpAPI account affecting four inputs. Guardian returned 401, GoFractional returned 403, NewsAPI was silent, and FRED had never delivered. This historical readback is retained as the rollout baseline; the DataForSEO cutover must be verified against the release gates below before this note is superseded.

> **Post-cutover production readback, 2026-08-11:** the latest score is **51.4 (Stable)** with **0.81 persisted confidence** from 17 contributing sources. The live health table contains the 21 current tracked source IDs. GoFractional was the only current source marked failed and its last successful observation was 2026-07-03. DataForSEO Trends, NewsAPI, and DataForSEO supply-intent trends were marked healthy but their most recent persisted signals were 12, 4, and 7 days old respectively. All four legacy `serpapi_*` IDs use DataForSEO provider metadata. Source health is dynamic, so query `data_source_health` before making a current operational claim.

> **Code change, 2026-08-29 (`a123e81`, merged as `7df98a5`):** the GoFractional collector's Apify run URL dropped `&build=latest` and the request body gained `proxyConfiguration: { useApifyProxy: true }`. The commit records that Apify retired the `latest` build tag for `apify/web-scraper` (the current default is version-3), so every run since 2026-07-03 had failed, and that the fix was already running in production before the merge. This reconciliation did not read production, so GoFractional's current health is unverified here; query `data_source_health`.

### Demand pillar (50% weight)

| Source | Signal | Method | Cost / call |
|--------|--------|--------|-------------|
| **Adzuna** | Fractional job postings, 6 C-suite roles | REST API, `what_phrase` exact-phrase | $0 (free tier) |
| **DataForSEO Google Jobs** | Second Google Jobs discovery source; may overlap Adzuna results | Six async Google Jobs tasks, exact phrase per role | ~$0.0036 |
| **SEC EDGAR Form D** | VC funding pipeline, tech/SaaS, 90-day rolling | EDGAR full-text search | $0 (gov) |

### Supply pillar (20% weight, redistributes if empty)

| Source | Signal | Method | Cost / call |
|--------|--------|--------|-------------|
| **DataForSEO LinkedIn** | `site:linkedin.com/in "fractional CFO"` proxy | Four DataForSEO organic `site:` queries | ~$0.040 |
| **Brave Talent** | Provider-independent LinkedIn-profile backstop | 4 Brave Web Search calls | ~$0.020 gross |
| **GoFractional** | First-party published operator-network size | Official `apify/web-scraper` actor on its default build, Apify proxy on; $0.02 hard cap | $0.011 canary |

DataForSEO Trends (supply intent) was retired 2026-09-21; see below.

### Culture pillar (30% weight)

| Source | Signal | Method | Cost / call |
|--------|--------|--------|-------------|
| **DataForSEO Google Trends** | Search interest, 90-day, US geo | DataForSEO Trends | ~$0.011 |
| **NewsAPI** | Article volume, 28-day, exact phrase | REST API | $0 (free tier) |
| **Mediastack** | Separate news-API cross-check; article sets may overlap | REST API | $0 (free tier) |
| **Brave News** | News-vertical search | 1 Brave Search API call | ~$0.005 gross |
| **Brave Web Search** | Total web mentions across sites | 4 Brave Search API calls | ~$0.020 gross |
| **The Guardian** | Elite UK media, 90-day | Guardian Open Platform API | $0 |
| **Podchaser** | Podcast episodes mentioning fractional terms | Podchaser GraphQL API | $0 |
| **Reddit** | Recent fractional discussions | 3 Brave `site:reddit.com` searches | ~$0.015 gross |
| **Hacker News** | Stories + points | Algolia HN Search | $0 |
| **Wikipedia pageviews** | Article-interest volume for fractional-work topics | Wikimedia REST API | $0 |

### Context (stored, excluded from composite)

| Source | Signal | Method | Notes |
|--------|--------|--------|-------|
| **BLS** | JOLTS openings, unemployment, wages | BLS API | Live since 2026-02 |
| **Census ACS** | Self-employment household percentage | Census API | Live |
| **OpenAlex** | Academic / thought-leadership coverage | OpenAlex API | Live since 2026-02 |
| **FRED** | Initial Jobless Claims only | FRED API | Unique claims context; retained at the lower 0.01 confidence weight |

### Historical provenance snapshot

Production held 206 score rows on 11 August 2026. Seventy-one rows had measured supply, 76 had unmeasured supply, and 38 older rows carried an explicit `simulated_estimate` supply label from the bounded June backfill. The history API carries the `dataQuality` provenance object for these observations. Do not present the history as uniform measured data and do not remove provenance labels from exports or agent summaries.

### Retired sources (2026-05-30)

These had been failing every run for weeks and are fully covered by replacements. Their historical signals remain in the `signals` table.

| Source | Retired because | Replaced by |
|--------|-----------------|-------------|
| **Apify Google Trends** (`google_trends`) | Persistent failures; last signal 2026-04-13 | DataForSEO Trends |
| **Apify supply trends** (`supply_trends`) | Persistent failures | DataForSEO supply trends (itself retired 2026-09-21) |
| **People Data Labs** | HTTP 404 every run | DataForSEO LinkedIn + Brave Talent |
| **NY Times** | HTTP 401 every run | Guardian |

### Retired 2026-09-21

| Source | Retired because | Replaced by |
|--------|-----------------|-------------|
| **DataForSEO supply trends** (`serpapi_supply_trends`) | Not a failure. The four search terms sit at Google Trends' reporting floor, so the reading had no variance: absent most days, a constant 5–6 when present, and worth −1.08 on the headline on the days it contributed | Nothing. Supply rests on `serpapi_linkedin`, `brave_talent` and `gofractional`, and its weight moved to them. See §2 |

Historical signals for all retired sources remain in the `signals` table, and
scores published before a retirement are not restated.

> The 2026-08-04 incident demonstrated provider concentration risk when one SerpAPI quota took out four inputs. DataForSEO replaces that provider, while Brave remains the independent profile-search backstop.

---

## 2. Source-Confidence Weights

Each source has a domain-weighted contribution to the data-completeness score. The owner is `COMPLETENESS_WEIGHTS_V2` in `supabase/functions/_shared/fwi-method.ts`. `SOURCE_CONFIDENCE_WEIGHTS` in `supabase/functions/ingest-signals/index.ts` is a copy of it, so change both together. This table matched both on 2026-12-24, method v2:

| Source | Weight |
|--------|--------|
| Adzuna | 0.12 |
| SEC EDGAR | 0.09 |
| DataForSEO Jobs (`serpapi_jobs`) | 0.07 |
| Census business applications (`census_bfs_pbs`) | 0.06 |
| DataForSEO LinkedIn (`serpapi_linkedin`) | 0.06 |
| Wikipedia pageviews (`trial_wikipedia`) | 0.06 |
| BLS incorporated self-employed (`bls_incorporated`) | 0.05 |
| Google Trends (`trial_trends`) | 0.05 |
| BLS | 0.04 |
| NewsAPI | 0.04 |
| OpenAlex | 0.02 |
| Census ACS | 0.01 |
| FRED | 0.01 |
| Hacker News (`trial_hn_wide`) | 0.01 |

Total: **0.69**. The table is a denominator, not the pillar weights — a source's
share of completeness is its weight over that total, so `adzuna` is 17.4% of the
evidence base, not 12%. The pillar weights (Demand 50%, Supply 20%, Culture 30%)
are `PILLAR_WEIGHTS` in `supabase/functions/_shared/fwi-method.ts` and are a separate thing.

**Retired 2026-09-21: `serpapi_supply_trends` (was 0.03).** Krish's decision. It
measured four supply-intent search terms — "become fractional executive",
"fractional consulting business", "how to be a fractional CFO", "fractional
executive career" — that sit at Google Trends' reporting floor. Most days it
returned no reading for any of them; on the days it did, the four-term average
normalised to a constant 5 or 6. That is not a broken collector, which is why
nothing flagged it for months: it worked, and measured something with no
variance. A floor value entering a mean is not a neutral input.

Measured impact over the 113 days from 2026-06-01: it contributed on 56, and on
those days it pulled the supply pillar from **65.13 to 59.71** — −5.42 on the
pillar, −1.08 on the headline FWI, on roughly half of all days.

Its 0.03 is redistributed pro rata across the three remaining supply sources
(`serpapi_linkedin` 0.05 → 0.06, `brave_talent` 0.05 → 0.06, `gofractional`
0.04 → 0.05), so the supply pillar keeps its 0.17 share of the denominator and a
supply outage still costs the same completeness it did before. The total was
unchanged at 0.84 (the v1 table, `SOURCE_CONFIDENCE_WEIGHTS_V1` in code), so no other source's share moves.

**History is not restated.** Every day before 2026-09-21 keeps the reading it was
published with, computed the way it was computed at the time. An index that
silently rewrites its own past is worth less than one that does not, and the
change is dated here so a reader can see exactly where the series changes method.

Weights reflect signal quality and uniqueness, not raw volume. They affect reported confidence only. The three score pillars average their valid normalized observations and then use the published 50/20/30 pillar weights. Source-confidence weights do **not** alter the score and do **not** measure prediction accuracy.

---

## 3. Data Quality Architecture

### Anomaly guard

A reading more than three standard deviations from its last eight stored readings is **held** for a day, stored but not scored, and accepted only if the next reading confirms it. The rule and its limits are in [the technical specification](TECHNICAL_SPEC.md#anomaly-guard).

### Cross-source triangulation

- 3 supply sources (DataForSEO LinkedIn, Census business applications, BLS incorporated self-employment)
- 4 culture sources, one per kind of attention (NewsAPI, Hacker News, Wikipedia, Google Trends)
- 2 demand sources for jobs (Adzuna, DataForSEO Google Jobs)

Single-source disruptions do not take the index down. Three inputs (Google Jobs, LinkedIn and Google Trends) rest on one provider, DataForSEO: when it refused the login from 13 November 2026, all three went dark for six days. A costed shortlist of second sources is [proposed for a decision](DATA_QUALITY_STRATEGY.md#7-proposal-28-december-2026-an-input-stuck-at-100-and-three-inputs-on-one-supplier).

### Idempotent writes

`UPSERT ON CONFLICT (date, source, signal_type, category)` — re-running the pipeline on the same date is safe.

### Per-source health monitoring

Every ingest run updates `data_source_health.{status, last_checked, last_success, error_count}`. The dashboard's `DataHealthCard` surfaces health badges in real time via Supabase Realtime.

### Pipeline run log

Every cron + manual run writes a `pipeline_runs` row with status, records inserted, confidence, error, and metadata (which sources succeeded, which failed). Two views — `pipeline_health` and `data_quality_summary` — expose this for the dashboard.

DataForSEO Google Jobs uses a two-stage ledger. `prepare-dataforseo-jobs` submits six idempotent daily tasks at 05:00 UTC and stores task IDs in `pipeline_runs`; `ingest-signals` retrieves the completed results at 06:00 UTC. An unconfirmed submission is settled by asking DataForSEO, for free, which tagged tasks it holds: found tasks are adopted, tasks proven missing are bought once more at most, and an unclear answer buys nothing and raises an alert ([operations](PULSE_OPERATIONS.md#how-a-lost-paid-receipt-is-settled)). The manual override `retry_rejected_auth=true` applies solely to a definitive HTTP 401 ledger with zero task IDs.

### Email alerts

`send-pipeline-alert` fires Resend transactional emails to `ALERT_EMAILS` (env, comma-separated) on:

- **critical** — the daily ingest failed after retries, or its daily receipt is missing
- **warning** — insights generation failed after a successful ingest
- **warning** — the run "succeeded" but is degraded: data completeness below `COMPLETENESS_ALERT_THRESHOLD` (default 0.75) or fewer than ten of the 14 tracked inputs healthy (the default in `api/cron/daily-ingest.ts`). The email names the affected inputs. Read `data_source_health` for the last error and last success. The rules for each alert are in [Pulse operations](PULSE_OPERATIONS.md#notifications-and-closeout).

Deliverability: sends go from `ALERT_FROM` (default `alerts@fractionl.ai`). The 2026-08-07 note that fractionl.ai was not a verified domain on the Pulse Resend account was six weeks stale: as of 2026-09-21 the domain carries the full Resend DNS set (DKIM at `resend._domainkey`, SPF and the feedback-smtp MX at `send.`, and DMARC). Rather than assert the primary path now delivers, every alert records which address actually delivered it, and the weekly audit reads that record instead of the domain-verification comment; `onboarding@resend.dev` (`ALERT_FALLBACK_TO`, default `hello@krishraja.com`) remains the last-resort path when the primary send is refused.

---

## 4. API & Agent-Native Surfaces

### Live now

- 🟢 **Public no-auth REST API** — as of 2026-05-30, `supabase/config.toml` sets `verify_jwt=false` for `fwi-api` and `export-brief`, and `fwi-api` was redeployed. The documented bare curl now returns HTTP 200 (previously 401 `UNAUTHORIZED_NO_AUTH_HEADER` from the gateway). The agent-native, query-in-two-minutes, no-auth claim is now true.
  - `GET /fwi-api/current` (no auth): latest score observation, components, weights, delta30d, top movers, source breakdown, and meta fields. `meta.nextUpdate` is the next 09:00 UTC cutoff. Returns `Cache-Control` and `X-FWI-Score` / `X-FWI-Label` headers.
  - `GET /fwi-api/history?months=N` (no auth, N clamped 1–12) — observed score rows across the requested period.
  - `GET /export-brief` (no auth) — `?format=markdown` (default, downloadable .md) or `?format=json`.
  - `POST /fwi-api/trigger` — service-role bearer only (NOT public).
  - Example: `curl https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-api/current`
- 🟢 **Markdown brief export** — working via `/export-brief`.
- 🟢 **Machine-readable discovery surfaces** — `/product-truth.json` and `/llms.txt` shipped this pass for agent and LLM discovery.
- 🟢 **MCP tools + hosted server** — four tools (`get_fractional_working_index`, `get_fwi_weekly_brief`, `get_content_radar`, `get_content_brief`) exposed by a live stateless Streamable HTTP server at `https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/mcp`. Agents can also call the REST API directly.
- 🟢 **`/.well-known/ai-plugin.json`** — live discovery surface (HTTP 200).
- 🟢 **Public API + optional operational keys (live):** `fwi-api` accepts an optional `x-api-key` and counts usage per key per day against `api_keys`; anonymous reads stay free. A signed-in user mints, lists, or revokes a free key (1,000 requests/day) via `manage-api-key` from `pulse.fractionl.ai/pricing` (plaintext shown once, SHA-256 hash stored). Keyed responses carry `X-RateLimit-Limit` and `X-RateLimit-Remaining`. This is an operational control, not the paid product.

### Roadmap (not yet shipped)
- ⛔ **Paid generic API tiers:** not on the commercial roadmap. Public REST and MCP access remain free. Paid value depends on proprietary, privacy-safe partner cohorts.

---

## 5. Roadmap

### Near-term (next 1–2 quarters)

- 🚧 **Webhook threshold alerts:** push notifications on band changes, role-level deltas, score crossings
- ✅ **Operational API key accounting** (shipped 2026-07): self-serve free keys and `x-api-key` rate accounting on `fwi-api` are live; see Section 4.
- ✅ **Hosted MCP server** (shipped): live at `https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/mcp`; see Section 4.
- 🚧 **Partner benchmark ingestion:** define the data dictionary, privacy agreement, suppression rules, and partner-quality checks before accepting first-party engagement data.
- 🚧 **Partner cohort delivery:** private dashboard and export for approved, privacy-safe benchmark cells after dataset release gates are met
- 🚧 **CSV / Parquet export** for data-licensing customers

### Source expansion candidates

| Candidate | Pillar | Why | Status |
|-----------|--------|-----|--------|
| **Crunchbase** | Demand | Funding velocity cross-check beyond Form D | 🟡 Evaluating cost vs uplift |
| **Indeed job-listing access** | Demand | Cross-check on Adzuna + DataForSEO jobs | 🟡 Evaluating official access |
| **A.Team marketplace** | Supply | Direct fractional listings | 🟡 Partnership outreach |
| **Catalant** | Supply | Project marketplace listings | 🟡 Partnership outreach |
| **Twitter/X API v2** | Culture | Recent fractional discourse | 🟡 Evaluating cost vs ToS risk |
| **Eventbrite** | Culture | Industry-event signals | 🔴 Backlog |
| **Substack** | Culture | Newsletter coverage volume | 🔴 Backlog (RSS-based) |
| **Glassdoor** | Demand | Company reviews mentioning fractional | 🔴 Backlog (ToS-restricted) |
| **LinkedIn Talent Insights** | Demand + Supply | Direct LinkedIn data | ❄️ Cost-prohibitive ($25K+) — proxy via DataForSEO for now |

### Geographic expansion

- 🟢 US — primary; the current job, professional-profile, SEC, Census, and BLS collectors are US-scoped
- 🟡 UK — some English-language news inputs include UK material, but the current demand collectors do not support a UK benchmark
- 🟡 EU — partial English-language media context only; no current market benchmark
- 🔴 APAC — backlog, requires regional sources

### Role expansion

Currently 6 C-suite roles (CFO, CMO, CTO, COO, CRO, CEO). Candidates for a future partner benchmark after the core dataset gate:

- Fractional VPs (Sales, Engineering, People)
- Fractional Heads of (Growth, Product)
- Industry-vertical sub-indices (FinTech FWI, SaaS FWI, etc.) — only with sufficient partner-contributed coverage

---

## 6. Quality Targets

| Metric | Target | Alert Threshold |
|--------|--------|-----------------|
| Daily pipeline success rate | > 98% | < 95% over rolling 7d |
| Source freshness (composite) | < 24h | > 48h sets `is_stale` in the SQL function `check_data_freshness` (migration 002) |
| Source coverage per run | No target set for method v2 (v1: ≥ 17 / 21) | < 10 of 14 healthy |
| Anomaly rejection rate | < 5% of signals | > 15% |
| Data completeness | > 0.85 | < 0.75 |

---

## 7. Cost Model

**Measured on 2026-08-11 under method v1.** It includes collectors that retired on 2026-10-26 (`RETIRED_AT_V2` in `supabase/functions/_shared/fwi-method.ts`). No total for method v2 is recorded here. Read current usage live in each provider's account.

### Variable per-run costs

A normal daily ingest uses the completed Google Jobs tasks plus the live search inputs. The bounded 2026-08-11 canary measured the DataForSEO portion at approximately **$0.0656**: $0.0036 for six Jobs tasks, $0.040 for four LinkedIn `site:` queries, and $0.022 for two Trends tasks.

Provider prices were last checked on 2026-08-11 against [DataForSEO SERP pricing](https://dataforseo.com/apis/serp-api/pricing), [DataForSEO Google Trends pricing](https://dataforseo.com/pricing/keywords-data/google-trends), and [Brave Search API pricing](https://brave.com/search/api/).

| Source family | Estimated cost / run |
|---------------|---------------------|
| Adzuna + 6 roles | $0 |
| DataForSEO (jobs + two Trends tasks + LinkedIn) | ~$0.0656 |
| Apify (Reddit + GoFractional) | ~$0.016 measured/estimated; GoFractional has a $0.02 hard cap |
| Weekly DataForSEO Content Radar (7 related-query Trends + 7 PAA tasks) | ~$0.091 per weekly harvest |
| Brave (12 searches across talent, Reddit, news, and web) | ~$0.060 gross; covered by the recurring $5 monthly credit at current volume |
| ~~People Data Labs~~ (retired 2026-05-30) | $0 |
| OpenAI (insights) | ~$0.005 |
| Free APIs (NewsAPI, Mediastack, FRED, Census, Guardian, Podchaser, HN, BLS, OpenAlex, SEC) | $0 |
| **Total per daily run** | **~$0.14 gross; about $0.08 after the current Brave credit** |

At 30 daily runs, the index collectors consume about **$1.97/month** of DataForSEO credit. At 4.33 weekly harvests, Content Radar adds about **$0.39/month**, for a combined DataForSEO estimate of **$2.36/month** before exceptional manual reruns. Daily Brave usage is about $1.80/month gross and is currently covered by Brave's recurring $5 credit. GoFractional's measured Apify usage adds about $0.33/month at daily cadence. DataForSEO's $50 minimum funded balance does not expire.

The first full Content Radar canary completed on 2026-08-11 with 494 documents (488 after deduplication) and 28 People Also Ask records. Its related-query API responses exposed an object-vs-array parser defect; version 20 fixes that parser using the documented response shape. The paid canary was not repeated automatically.

### Fixed costs

| Service | Cost / month |
|---------|--------------|
| Adzuna API | $0 (free tier ample for 6 roles) |
| NewsAPI | $0 (free dev tier) — $449 if upgraded |
| Mediastack | $0 (free tier) |
| DataForSEO | No monthly fee; $50 minimum funded balance, which does not expire |
| ~~PDL~~ (retired 2026-05-30) | $0 |
| Apify | $49 (starter plan) |
| Brave Search | $5 per 1,000 Search requests, with $5 in recurring monthly credits |
| Resend | $0–$20 |
| OpenAI | $20–$100 |
| Supabase Pro | $25 |
| Vercel | $0 (Hobby) — $20 (Pro) |
| **Total** | **Varies by optional Apify, Brave, OpenAI, Resend, and hosting plans** |

This is the actual operating cost behind the FWI — useful when prospects ask why a single API can't replicate the index.

---

## 8. Source Disruption Playbook

| Scenario | Detection | Response |
|----------|-----------|----------|
| Single source rate-limited | `data_source_health.status = 'failed'` | Add to `SKIP_SOURCES` env, monitor; composite continues |
| Single source returns garbage | Anomaly guard holds it for a day | Investigate metadata; if persistent, add to `SKIP_SOURCES` |
| Two sources in same pillar fail | Pillar score still computed from remaining; confidence drops | Review within 24h, source replacement plan |
| All supply sources fail | Supply weight redistributes to demand + culture | Surfaced in API response; fix within 48h |
| Anomalous WoW delta (>15 points) | Manual review on `pipeline_runs.metadata` | Compare against priors, and keep the published reading. A correction needs its own approval ([Pulse operations](PULSE_OPERATIONS.md)) |
| API schema change | Edge function logs error | Fix the function in a pull request. A merge to `main` deploys it (`.github/workflows/deploy-functions.yml`) |
| Provider retires a pinned build tag or adds a required run option | `data_source_health.status = 'failed'` with the same HTTP 4xx error type on the run request for weeks, while the pipeline run itself reports success | Read the provider's current defaults, drop the pin, add the option, redeploy. GoFractional, 2026-07-03 to 2026-08-29, is the case |

---

## 9. Legal & Terms-of-Service

The table keeps retired sources, because their past readings are still stored. Section 1 lists what is collected now.

| Source | Use type | Notes |
|--------|----------|-------|
| Adzuna | API, commercial | Within ToS for derivative analytics |
| DataForSEO | API, commercial | Paid usage, aggregate derivative values only |
| SEC EDGAR | Public government data | Free, no restrictions |
| FRED, Census | Public government data | Free, attribution best practice |
| NewsAPI | API, commercial | Free tier limited, paid tier full commercial |
| Mediastack | API, commercial | Within ToS |
| Brave Search | API, commercial | Within paid plan ToS |
| Guardian | API, commercial | Open Platform allows commercial w/ key |
| NY Times | API, non-commercial dev key | Article counts only — within fair use |
| Podchaser | API, commercial | Within ToS |
| People Data Labs | API, commercial | Aggregate counts only, within ToS (retired 2026-05-30; historical signals retained) |
| Reddit (via Brave) | API, commercial | Three aggregate `site:reddit.com` result-set searches; no Reddit content is redistributed |
| Hacker News | Public Algolia API | Free, no restrictions |
| GoFractional (via Apify) | Scraper | Aggregate first-party published operator count via the official Apify actor; no profile or listing content is redistributed |
| Google Trends (DataForSEO) | API proxy | Aggregate score values only, within proxy terms |

We store and expose **aggregate signal values**, not raw third-party content. No source is redistributed verbatim.

---

## 10. Recent Changes

See `git log` and `supabase/migrations/`. Highlights:

- 2026-09-21 (`183393a`, `3d05a30`, `a6815c7`, `c319148`; migrations `017`-`019`): source health is now attributed from persisted rows, not the collector's success flag; duplicate same-day collection (up to four runs, three on Mondays) is closed to one run per calendar day with a `?force=true` override; absence in the trends parser no longer counts as a measured zero; `serpapi_supply_trends` is retired in code (weight redistributed within supply, §2) though the last production verification in this range still showed 21 healthy sources, so the deploy had not landed; `sec_exec_transitions` (SEC 8-K Item 5.02 filings) added as a probationary, zero-weight source excluded from the published count; the alert sending domain's DNS is verified and the pipeline now records which address actually delivered rather than assuming it.
- 2026-08-29 (`a123e81`, `7df98a5`): GoFractional Apify collector repaired (no `build` pin, Apify proxy on) after failing since 2026-07-03; `generate-pulse-insights` in-code bearer check removed after rejecting the daily cron since 2026-08-10. No migration; no document was updated until 2026-09-07.
- `001_defensible_signals.sql` — initial 4-source schema
- `002_pipeline_scheduling.sql` — pg_cron safety net + freshness function + quality views
- `003_expand_signal_sources.sql` — added 17 sources to `data_source_health`, added `context` signal type
- `004_fix_cached_insights_columns.sql` — `model_used`/`context` schema sync trigger
- `005_tighten_signals_rls.sql` — RLS hardening (public read, service-role-only writes)
- `016_ai_rate_limits.sql` - privacy-preserving hourly rate limit for Ask the Index
- `20260811162916_prepare_dataforseo_jobs_cron.sql` — DataForSEO attribution metadata, idempotent Jobs ledger index, and 05:00 UTC preparation cron
- 2026-08-11 DataForSEO cutover — all four legacy `serpapi_*` index IDs retained for API compatibility while runtime provider metadata identifies DataForSEO
- 2026-08-11 Content Radar v20 — DataForSEO related-query and People Also Ask collectors, including the documented object-shaped Trends parser fix
- `20260402_create_waitlist.sql` — waitlist table + anon-insert policy
- `f653feb` — Brave Search integration
- `a07f401` — PDL fix activated supply pillar
- `b2760de` — fixed 13 failed sources, 12-week backfill, code splitting

For the live source-by-source state at any moment: `SELECT * FROM data_source_health ORDER BY status, source;`
