# Pulse by Fractionl

**Pulse is the independent market instrument for fractional leadership.** It publishes the Fractional Working Index (FWI), a free 0 to 100 composite showing whether demand is expanding, which C-suite roles are moving, and how strong the evidence is.

**What this repository is for:** Pulse becomes the number journalists, firms and AI agents cite when they ask whether fractional leadership is growing. It is measured by consecutive days of perfect citability, scored daily by `npm run citability`; [the North Star](docs/NORTH_STAR.md) holds the target and the deadline. [NOW.md](NOW.md) says how far off it is and what to do next.

[Live product](https://pulse.fractionl.ai) · [Current FWI JSON](https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-api/current) · [Corporate strategy](docs/CORPORATE_STRATEGY.md) · [Technical specification](docs/TECHNICAL_SPEC.md)

## Product scope

Pulse covers fractional CFO, CMO, CTO, COO, CRO, and interim CEO roles. Current role-demand collectors are US-scoped; English-language cultural inputs can include UK material but do not create a UK market benchmark. Since 26 October 2026 (method v2) ten inputs, one vote each, contribute to three pillars:

```text
FWI = (Demand × 0.50) + (Supply × 0.20) + (Culture × 0.30)
```

Pulse recalculates after each successful scheduled ingest. DataForSEO job tasks are prepared at 05:00 UTC, Vercel calls the main ingest at 06:00 UTC daily, and a Supabase backstop at 08:00 UTC collects only what the first run did not deliver, without changing a reading already published that day. Weekly describes the briefing cycle and the seven-day role windows, not the score calculation frequency. Pulse is a private composite published by Fractionl, not an official or government index. It is not real-time, peer-reviewed, academically validated, backtested, or a promise of future market performance.

## Who it serves

### Free public audience

- Fractional executives reading market and role movement
- Companies considering a fractional leader
- Researchers and journalists citing the public instrument
- Developers and AI agents using the public REST API or MCP tools

Fractional executives are an important audience, but they are not the primary payer. The public index, role pages, brief, REST API, and MCP tools remain free.

### Primary paying ICP

The first commercial hypothesis is a specialist fractional-executive marketplace, staffing or placement firm, or collective in the United States or United Kingdom that:

- Places several C-suite functions
- Completes at least 50 engagements per year
- Is typically around 5 to 50 staff or £1 million to £30 million in revenue, used as a targeting heuristic rather than a hard gate
- Stores structured engagement data in an ATS, CRM, or marketplace
- Lacks an independent market-intelligence function
- Can contribute privacy-safe anonymised engagement records

The economic buyer is usually the founder, CEO, managing director, or COO. They are not buying a larger quota for the public score. The proposed paid value is a private comparison of their book against a verified, multi-partner cohort.

### Explicitly not the ICP

Pulse is not an adtech product and is not for publishers as a paid product. Advertising buyers, media outlets, journalists, individual executives, single-hire companies, generic staffing firms, and AI-agent builders may use the public instrument. They are not the primary economic buyer.

## Problem and positioning

> The fractional leadership market still runs on anecdotes.

Specialist firms see their own pipeline but struggle to separate company-specific performance from market movement. Pricing, supply allocation, expansion, and client advice are often based on a small internal sample, public job searches, peer conversations, and generic staffing reports.

Public promise:

> Read the fractional leadership market like an instrument.

Partner promise:

> Benchmark your book against the market before your pipeline tells you too late.

Go Fractional already publishes free role, demand, and compensation benchmarks. Pulse must not claim to be the first or only fractional index. The paid thesis becomes differentiated only when Pulse combines the transparent public instrument with privacy-safe first-party engagement data from several independent partners.

## Offers and pricing

Paid prices are strategic hypotheses until customers pay. Conditional plans are not generally available.

| Offer | Price | Status |
|---|---:|---|
| Public instrument | £0 | Live, including score, history, role pages, brief, REST API, MCP tools, methodology, and source health |
| Founding Benchmark Partner | £1,500 for 90 days | Application-only validation offer, maximum ten organisations, subject to data and privacy review |
| Benchmark Membership | £6,000 per year | Conditional on ten active partners, 500 verified trailing-12-month engagements, and safe cohorts |
| Enterprise and portfolio | From £15,000 per year | Conditional on 1,500 verified engagements and sufficient cohort coverage |

Every displayed partner cohort must meet the approved minimum record count and contain data from at least three independent organisations. Exact privacy and suppression rules must be approved before partner-data ingestion launches.

See [docs/CORPORATE_STRATEGY.md](docs/CORPORATE_STRATEGY.md) for the evidence matrix, assumptions, ICP, go-to-market plan, and validation gates.

## What is live

- Current FWI, demand, supply, and culture components
- Twelve months of mixed-frequency history, with daily observations accumulating since June 2026
- Six role-demand pages and cross-sectional role movement
- Weekly market brief, Ask the Index, and machine-readable discovery surfaces
- Public REST endpoints and four hosted MCP tools
- Data completeness and per-source health
- Supabase Auth for saved account context
- Daily scheduled ingestion, a daily backstop, a daily publication check, and pipeline alerts
- Question-led answer pages at `/answers`, plus `/methodology` and `/changelog`, each with a Markdown copy for AI agents

Historical coverage is not uniform. Supply and culture do not have live coverage across the entire displayed period. Role pages measure demand, not role-specific supply.

## Agent and developer access

Public reads require no authentication:

```bash
curl https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-api/current
curl "https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/fwi-api/history?months=3"
curl https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/export-brief
```

Base URL: `https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1`

| Endpoint | Purpose |
|---|---|
| `GET /fwi-api/current` | Latest composite, components, prior-period change, movers, source details, and completeness |
| `GET /fwi-api/history?months=N` | Historical score observations, with `N` clamped to 1 through 12 |
| `GET /fwi-roles` | Demand readings for the six covered roles |
| `GET /export-brief` | Weekly brief as Markdown or JSON |
| `GET /fwi-feed` | Up to 26 recent readings as RSS or JSON |
| `POST /fwi-api/trigger` | Service-role-only ingestion trigger, not public |

The [OpenAPI 3.1 description](public/openapi.json) covers five public reads. See [agent integration](docs/AGENT_INTEGRATION.md) for citation rules, limits and a worked example. The optional key tracks operating limits.

Hosted MCP server:

```text
https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/mcp
```

Tools:

- `get_fractional_working_index`
- `get_fwi_weekly_brief`
- `get_content_radar`
- `get_content_brief`

Discovery surfaces:

- `/product-truth.json`
- `/llms.txt`
- `/.well-known/ai-plugin.json`
- `/sitemap.xml`
- `/feed.xml`

## Methodology and integrity

The weighting is Demand 50%, Supply 20%, and Culture 30%. If a pillar has no live data for a reading, its weight is redistributed proportionally and the response exposes the effective weights and completeness.

The ten inputs are Adzuna and Google Jobs postings and SEC Form D filings (demand); LinkedIn profile counts, Census business applications and BLS incorporated self-employment (supply); and NewsAPI, Hacker News, Wikipedia and Google Trends (culture). `supabase/functions/_shared/fwi-method.ts` is the list. Macro context is stored beside them. Context signals enrich interpretation but are excluded from the composite where documented.

Integrity controls include:

- Per-source provenance and health status
- Anomaly checks against rolling history
- Weighted completeness in each score response
- Prior-period comparisons based on observed records
- Idempotent signal writes
- Pipeline execution logs and failure alerts
- A read-only weekly pipeline audit

The SEC Form D input is treated as a financing-context signal that may precede some fractional hiring. Its predictive relationship has not been validated, so Pulse must not attach a forecast-accuracy claim to it.

## Architecture

| Layer | Stack |
|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui, CSS motion, inline SVG charts, React Query |
| Backend | Supabase Postgres and Edge Functions |
| Auth | Supabase Auth |
| AI summaries | OpenAI model invoked from server-side functions, with caching and rate controls |
| Scheduling | Supabase `pg_cron` prepares DataForSEO Jobs at 05:00 UTC; Vercel schedules the main ingest at 06:00 UTC daily; Supabase runs the backstop at 08:00 UTC |
| Deployment | Vercel at `pulse.fractionl.ai` |

Core Edge Functions:

| Function | Responsibility |
|---|---|
| `prepare-dataforseo-jobs` | Submit six idempotent async DataForSEO Google Jobs tasks at 05:00 UTC, record task IDs, and leave retrieval to the 06:00 ingest |
| `ingest-signals` | Collect and normalise tracked inputs |
| `calculate-fwi` | Produce the composite and movers |
| `fwi-api` | Serve current, historical, and protected trigger routes |
| `fwi-roles` | Serve role-demand readings |
| `export-brief` | Produce the weekly market brief |
| `generate-pulse-insights` | Produce cached summaries grounded in the index pipeline |
| `fwi-verdict` | Answer a scoped index question with origin, rate, and prompt controls |
| `mcp` | Expose the hosted MCP server |
| `send-pipeline-alert` | Send operational alerts |

## Local development

Requirements: Node 22.15 or newer, and npm.

```bash
git clone https://github.com/krishanraja/fractionl-pulse
cd fractionl-pulse
npm install
cp .env.example .env
npm run dev
```

The browser bundle requires:

```text
VITE_SUPABASE_URL
VITE_SUPABASE_ANON_KEY
```

Server routes and scheduled jobs use:

```text
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
CRON_SECRET
```

See [.env.example](.env.example) for the main provider settings. Never commit private keys or service-role credentials.

### Check a dated citation

A link such as [26 October 2026](https://pulse.fractionl.ai/?week=2026-10-26) takes a temporary redirect to `/reading?week=2026-10-26`. The server reads one public archive date and returns uncached HTML that works without JavaScript. The number is the latest verified version for that date. Save the quote and retrieval date if you need a particular edition.

When quoting the current API response, keep the complete `meta.citation` including its dated link. The date must match `meta.asOf`, even if publication is late. Open the link and confirm the number before quoting it.

Run `node --test scripts/dated-page.test.mjs` on Node 22.24 or 24. On a hosted deployment, check the date, score, band and citation against the archive. Check that a plain `/` still opens the latest reading. An invalid, repeated or future date returns 400. A missing day returns 404. A failed lookup or inconsistent evidence returns 503. Never substitute the current score for a missing day.

The handler needs `VITE_SUPABASE_URL` and the matching public `VITE_SUPABASE_ANON_KEY` or `VITE_SUPABASE_PUBLISHABLE_KEY` at runtime. Keep service keys out of this route. If a link returns 503, check the variable names, anonymous read policy and archived evidence before retrying. If a release serves the wrong day, suspend affected citations and restore the last verified handler and routing rules together.

### Checkpoints placement exercise

Use the [Checkpoints guide](scripts/fixtures/benchmark/README.md) to compare client acceptance by days 7, 14 and 30 for a simulated US or UK placement desk. The example runs locally and uses invented searches. It has no intake, account or payment route and does not contribute to the public index.

Run `npm run benchmark:verify` with Node 22.24 or 24, then `npm run benchmark:local`. Open `http://127.0.0.1:3630/`. The terminal prints the command to reopen the same journal. For a disposable copy, run `npm run --silent benchmark:offline > Pulse-Checkpoints.html` and open the file in a browser.

## Verification

Use Node 22.15 or newer. From a clean checkout, run the checks below. The build reads two public endpoints for static rendering and can finish with number-free pages if either is unavailable. The rehearsal uses only the built files, local handlers, simulated providers and an in-memory database.

```bash
npm ci --no-audit --no-fund
npx tsc --noEmit -p tsconfig.app.json
npx tsc --noEmit -p tsconfig.node.json
npx tsc --noEmit -p tsconfig.api.json
npx tsc --noEmit -p tsconfig.e2e.json
npm run lint
npm test
npm run answers:check
npm run docs:audit
node scripts/check-quality-manual.mjs
npm run build
npm run test:references
npm run smoke:local
```

Run `npm run test:journeys` with the Chromium version installed for Playwright or point `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` at Chrome. See [reader checks](docs/DESIGN_SYSTEM.md) and the [operations runbook](docs/PULSE_OPERATIONS.md) for the remaining device and release checks.

These separate diagnostics read public services. Investigate degraded results. Keep recording and recovery separate from diagnosis.

```bash
npm run audit
npm run audit:json
npm run citability
node scripts/publication-check.mjs --json
```

For an approved live check without a paid question, run `npm run smoke:release -- --skip-metered`. This checks public pages, data, agent tools and request validation. It skips only the streamed answer. Use `npm run smoke:local` to exercise that answer with simulated services.

**Reserve `npm run smoke:release` for an explicitly authorised live release.** It sends requests to real functions, including a metered Ask question when the current reading verifies. `--skip-site` skips the site pages only. `PULSE_URL` changes the site target and browser origin, while the functions stay live. A completed check cannot establish mailbox delivery.

## Documentation map

| Document | Purpose |
|---|---|
| [Agent entry file](AGENTS.md) | What a coding agent reads first: routes to `NOW.md`, then this repository's own rules. Carries the marker-delimited canon block rendered from `krishanraja/ai-harness` |
| [Where it is right now](NOW.md) | Current-state router: lifecycle, the `main` commit it was reconciled against, recent changes, what to read next, and what not to trust |
| [History log](docs/history/LOG.md) | Append-only record of reconciliations, decisions, and superseded documents moved into `docs/history/` |
| [Corporate strategy](docs/CORPORATE_STRATEGY.md) | Canonical ICP, buyer pains, positioning, pricing, evidence, and validation gates |
| [North star](docs/NORTH_STAR.md) | The ambition, the number and its ladder, user and buyer outcomes, moat metric, and commercial gate |
| [Monetization strategy](docs/MONETIZATION_STRATEGY.md) | Packaging, price tests, and commercial rules |
| [Sales playbook](docs/SALES_PLAYBOOK.md) | Qualification, discovery, pilot, objections, and outreach |
| [Agent briefing](docs/AGENT_BRIEFING.md) | Current claims, offers, and prohibited language for AI agents |
| [Autonomous GTM playbook](docs/AUTONOMOUS_GTM_PLAYBOOK.md) | Research, scoring, messaging, qualification, and proposal rules for autonomous marketing and sales agents |
| [Documentation governance](docs/DOCUMENTATION_GOVERNANCE.md) | Truth hierarchy, status labels, ownership, and reconciliation rules |
| [Design system](docs/DESIGN_SYSTEM.md) | Information architecture, branding, device-specific layouts, interaction rules, and release acceptance widths |
| [Quality manual](docs/QUALITY_MANUAL.md) | Read it before you change or judge any one part: what good means, the last result, and the change most likely to raise it |
| [Technical specification](docs/TECHNICAL_SPEC.md) | Architecture, schema, functions, and calculations |
| [Pulse operations](docs/PULSE_OPERATIONS.md) | Daily schedule, incidents, releases, rollback and recovery |
| [Agent integration](docs/AGENT_INTEGRATION.md) | REST response and integration reference |
| [MCP tool guide](docs/MCP_TOOL.md) | MCP tools and implementation examples |
| [Data-sources roadmap](docs/DATA_SOURCES_ROADMAP.md) | Input inventory and future data work |
| [Weekly pipeline audit](docs/WEEKLY_PIPELINE_AUDIT.md) | Operational audit runbook |
| [Citability](docs/CITABILITY.md) | The ten-point test behind the North Star number, the rulings, and the input entry gate |
| [Data quality strategy](docs/DATA_QUALITY_STRATEGY.md) | Validation against official statistics, and the weekly step that promotes or retires one input |
| [Fleet wiring](docs/FLEET_WIRING.md) | What Pulse sends to Mindmaker OS, and what is not yet connected |
| [Harness context](docs/HARNESS_CONTEXT.md) | Generated record of the shared rules this repository follows. Do not edit it |
| [Answer hub](docs/ANSWER_HUB.md) | Question-led answer pages at `/answers`: cadence, sourcing, quality bar, how to add a post |

## Contact

- Product: [pulse.fractionl.ai](https://pulse.fractionl.ai)
- Fractionl: [fractionl.ai](https://fractionl.ai)
- Benchmark Partner applications: [hello@krishraja.com](mailto:hello@krishraja.com?subject=Pulse%20Benchmark%20Partner)
