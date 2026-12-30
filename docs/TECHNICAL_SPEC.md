# Technical Specification: Fractionl Pulse

**Status**  Engineering reference. The [operations guide](PULSE_OPERATIONS.md) covers release checks, migration ordering, rollback and recovery.

**Last reconciled:** 21 September 2026 against `main` at `c319148`. Section 3 (views) and section 4 (LinkedIn proxy guard) were updated 2026-10-18 from the `68967f1` diff only; the lazy-route list in Performance was updated 2026-10-19 from the `43948c4` diff. The 23 December 2026 [release record](PULSE_OPERATIONS.md#23-december-2026-release-record) covers the hosted migrations, service permissions, edge versions and public checks. The Supabase job times in section 1 were checked against active schedules. Other historical production observations retain their original dates.

_Source of truth for the system as it ships today. Ten composite inputs and four context inputs, core and supporting edge functions, Supabase and Vercel scheduling, and an agent-native API. Generated from the live codebase; see commit history for last update._

---

## 1. System Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│                  CLIENT (React 18 + Vite SPA)                     │
│  Index · Your Role · Signals · Interpretation · Sources · Ask · Auth│
│  React Query (5min refetch) + Supabase Realtime subscriptions     │
└──────────────────────────────┬───────────────────────────────────┘
                               │ HTTPS
                               ▼
┌──────────────────────────────────────────────────────────────────┐
│                 VERCEL (pulse.fractionl.ai)                       │
│  Static SPA · /api/cron/daily-ingest · /api/health                │
│  Vercel Cron triggers                                             │
└──────────────────────────────┬───────────────────────────────────┘
                               │ Service-role JWT
                               ▼
┌──────────────────────────────────────────────────────────────────┐
│              SUPABASE (Postgres + Deno Edge Functions)            │
│  Auth · Database · Realtime · edge functions (see §2)             │
└──────────────────────────────┬───────────────────────────────────┘
                               │
        ┌──────────────────────┼─────────────────────────────────┐
        ▼                      ▼                                  ▼
   external                OpenAI                            Resend
   data sources         (gpt-4o-mini                      (failure email
   (see §4)             insights)                          alerts)
```

---

## 2. Edge Functions

| Function | Purpose | Trigger |
|----------|---------|---------|
| `prepare-dataforseo-jobs` | Submits six idempotent, normal-priority Google Jobs tasks and records their non-secret task IDs in `pipeline_runs`; a POST whose answer was lost is settled by asking DataForSEO which tagged tasks it holds, and only tasks proven missing are bought again, once a day at most. A manual `retry_rejected_auth=true` is accepted only for a definitive HTTP 401 ledger with zero task IDs | Supabase `pg_cron` at 05:00 UTC + manual |
| `ingest-signals` | Collects and guards observations, records health and verifies the dated calculation. A second slot repairs missing evidence. The first published score stands | Vercel daily 06:00 UTC (primary), Supabase `pg_cron` 08:00 UTC (backstop), and manual |
| `calculate-fwi` | Composites signals into FWI and writes `fwi_scores`; role movers compare with the current six-role average, while non-role movers compare with the prior observation | Called by `ingest-signals` |
| `generate-pulse-insights` | GPT-4o-mini insight cards, 12-hour cache via `valid_until`; anchors related queries to the latest score date. Authentication is the gateway's JWT verification (`verify_jwt = true` in `supabase/config.toml`) plus the origin allowlist. Since 2026-12-22 every function with `verify_jwt = true` also refuses any role but `service_role` (`_shared/service-auth.ts`), because the gateway accepts the public anon token too. It reads the role claim rather than comparing keys: a key comparison returned 403 to every daily cron call from 2026-08-10 to 2026-08-29, when `7df98a5` removed it | Internal pipeline invocation from `api/cron/daily-ingest.ts` with the service-role bearer, and Supabase `pg_cron` at 06:20 UTC |
| `fwi-api` | Free public `/current` and `/history?months=N` reads accept an optional `x-api-key` for rate accounting. `POST /trigger` requires the configured service bearer and only confirms verified collection work | Always-on |
| `export-brief` | Markdown weekly intelligence brief, `?format=json` available | Always-on (`/export-brief`) |
| `manage-api-key` | Self-serve operational API-key issuance for signed-in users: mint (POST), list (GET), revoke (DELETE). Plaintext key returned exactly once at creation; only the SHA-256 hash is stored | Called from the dashboard `/pricing` page (user JWT) |
| `backfill-historical` | Read-only legacy weekly estimates. Requires explicit `dry_run=true`. No signal, run or score writes. Supplier requests can still incur fees | Manual preview |
| `send-pipeline-alert` | Sends Resend transactional email (critical/warning) on cron failures | Called by Vercel cron handlers |
| `collect-trials` | Collects two of the promoted inputs and the trial lane | Supabase `pg_cron` at 05:40 UTC |
| `fwi-roles` | Public demand for each of the six roles over two seven-day windows | Always-on |
| `fwi-feed` | Daily readings as a feed, each with its dated link | Always-on |
| `fwi-verdict` | Ask the Index: streams an explanation checked against the published reading | Called from the dashboard |
| `mcp` | Hosted MCP server, four tools ([guide](MCP_TOOL.md)) | Always-on |
| `content-api`, `content-feed` | Public reads of the weekly Content Radar | Always-on |
| `harvest-content-signals` | Collects the text behind the weekly Content Radar, then calls `generate-content-radar`, which writes it | Supabase `pg_cron`, Mondays 06:50 UTC |
| `send-content-brief` | Radar email. Dormant: it sends nothing unless it is switched on and has active subscribers | Supabase `pg_cron`, Mondays 07:10 UTC |
| `pulse-export` | Private export of measurement revisions with receipts (section 3) | A named consumer with a token |
| `emit-event` | Passes browser events to the warehouse. Does nothing until it is configured ([fleet wiring](FLEET_WIRING.md)) | Called from the browser |
| `create-checkout-session`, `stripe-webhook` | The retired consumer checkout. Legacy dormant ([governance](DOCUMENTATION_GOVERNANCE.md)) | None in the current product |

### Vercel Cron (`vercel.json`)

```json
{
  "crons": [
    { "path": "/api/cron/daily-ingest", "schedule": "0 6 * * *" }
  ]
}
```

- Both Vercel collection routes require the configured `CRON_SECRET` bearer. A missing value degrades `/api/health`. Check the hosted configuration before deployment.
- `daily-ingest.ts` is the only Vercel schedule. Each invocation may retry eligible transport failures twice within 210 seconds. One cycle ID lets the collector recover a committed response for the same invocation. A separate invocation must verify the parent, collection, commentary and any required alert before confirming a completed skip. Pending work returns 202. An unresolved skip returns 503. Neither repeats paid work or sends an alert.
- `weekly-ingest.ts` remains an authenticated manual alias for the same daily path. The separate Monday schedule was removed on 21 September 2026.

### Daily schedule in code and migrations

| UTC | Job | Where | What it does |
|---|---|---|---|
| 05:00 | `pulse-prepare-dataforseo-jobs` | Supabase `pg_cron` | Submits the paid Google Jobs tasks |
| 05:40 | `pulse-daily-trials` | Supabase `pg_cron` | Collects the two public promoted inputs plus the trial lane |
| 06:00 | `daily-ingest` | Vercel Cron | **Primary.** Full collection, insights, alerting |
| 06:20 | `pulse-daily-insights` | Supabase `pg_cron` | Insights refresh |
| 06:40 | `pulse-daily-redeploy` | Supabase `pg_cron` | Prerender rebuild via the Vercel deploy hook |
| 08:00 | `pulse-daily-ingest` | Supabase `pg_cron` | **Backstop.** Collects everything when the primary did not run, or only the scored inputs it failed to deliver. Never changes a reading already published that day |
| 08:40 | `pulse-backstop-redeploy` | Supabase `pg_cron` | Second rebuild, for the day the backstop ran |

The primary and backstop have separate daily slots. Only missing inputs, incomplete derivations and failed receipts need repair after a primary. Live provider measurements require their own reservations and cannot be bought again by `?force=true`. A published reading survives later collection. The calculation can change only through a separately authorised correction. Inspect the date and caller in the private receipt. Check [the runbook](PULSE_OPERATIONS.md) before a retry.

- Neither Vercel route submits paid DataForSEO Jobs tasks.
- The legacy `SERP_API_KEY` may remain in deployed secrets temporarily for rollback, but no current function reads it or calls `serpapi.com`.

---

## 3. Database Schema

All tables live in `public`. RLS is enabled on every domain table; see migrations `001_defensible_signals.sql` and `005_tighten_signals_rls.sql`.

### `signals`

Raw ingested data. One row per `(date, source, signal_type, category)`.

```sql
CREATE TABLE signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL,
  source text NOT NULL,                                  -- e.g. 'adzuna', 'sec_edgar', 'people_data_labs'
  signal_type text NOT NULL CHECK (signal_type IN
    ('demand', 'supply', 'momentum', 'context', 'candidate')),  -- 'candidate' since migration 022: trial inputs
  category text NOT NULL,                                -- role name or signal category
  normalized_value numeric(5,2)
    CHECK (normalized_value BETWEEN 0 AND 100),
  raw_value numeric(10,2),                               -- pre-normalization value
  metadata jsonb DEFAULT '{}',                           -- source-specific context, backfilled flag, etc.
  created_at timestamptz DEFAULT now()
);
CREATE UNIQUE INDEX signals_date_source_category_idx
  ON signals(date, source, signal_type, category);
CREATE INDEX signals_date_type_idx ON signals(date, signal_type);
```

`signal_type = 'context'` covers BLS, FRED, Census ACS, and OpenAlex signals. They are stored and exposed in API responses but **excluded** from the composite score. BLS is primary for JOLTS, unemployment, and wages; FRED contributes only Initial Jobless Claims at the lower 0.01 confidence weight.

### `fwi_scores`

Score observations written after successful calculation runs.

```sql
CREATE TABLE fwi_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL UNIQUE,
  overall_score numeric(5,2) NOT NULL,
  demand_score numeric(5,2) NOT NULL,
  supply_score numeric(5,2), -- nullable when no valid supply reading exists
  momentum_score numeric(5,2) NOT NULL,                  -- "culture" pillar (legacy column name)
  weights jsonb DEFAULT '{"demand":0.5,"supply":0.2,"momentum":0.3}',
  confidence numeric(3,2) DEFAULT 1.0,                   -- weighted source-completeness 0-1
  notes text,
  metadata jsonb DEFAULT '{}',                           -- prior_week snapshot, has_supply_data, methodology
  created_at timestamptz DEFAULT now()
);
```

When supply has no data for a given week, `weights` is rewritten to redistribute the 20% supply weight proportionally to demand and culture, and `metadata.has_supply_data = false`.

### `movers`

Top-moving roles and signals per calculation run.

```sql
CREATE TABLE movers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL,
  skill text NOT NULL,                                   -- e.g. "Fractional CFO"
  signal_type text NOT NULL,
  change_pct numeric(6,2),                               -- vs role market avg (Adzuna) or prior-week (others)
  note text,                                             -- humanized insight
  rank integer CHECK (rank >= 1),
  created_at timestamptz DEFAULT now()
);
CREATE INDEX movers_date_rank_idx ON movers(date, rank);
```

### `cached_insights`

GPT-4o-mini insight cards.

```sql
CREATE TABLE cached_insights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  insights_json jsonb NOT NULL,
  generated_at timestamptz DEFAULT now(),
  valid_until timestamptz,                               -- 12h TTL
  model text DEFAULT 'gpt-4o-mini',
  model_used text,                                       -- alias for forward compat (synced via trigger)
  context jsonb DEFAULT '{}',                            -- FWI snapshot used to generate
  metadata jsonb DEFAULT '{}'
);
```

A `BEFORE INSERT OR UPDATE` trigger keeps `model` and `model_used` in sync (migration `004_fix_cached_insights_columns.sql`).

### `pipeline_runs`

Full execution log.

```sql
CREATE TABLE pipeline_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL,                                  -- 'ingest-signals', 'daily-cron', etc.
  started_at timestamptz NOT NULL,
  completed_at timestamptz,
  status text NOT NULL CHECK (status IN ('running','success','error')),
  records_inserted integer DEFAULT 0,
  confidence numeric(3,2),
  error text,
  metadata jsonb DEFAULT '{}'
);
```

### `data_source_health`

Per-source health monitoring, one row per (pipeline, source) from migration 024.
`pipeline = 'fwi'` is the index; `content_radar` is the weekly radar harvest, so a
source both collect (newsapi) has a row in each. Readers that mean the index filter
`pipeline = 'fwi'` or read the `data_source_health_fwi` view.

```sql
CREATE TABLE data_source_health (
  pipeline text NOT NULL DEFAULT 'fwi' CHECK (pipeline IN ('fwi','content_radar')),
  source text NOT NULL,
  last_checked timestamptz,
  last_success timestamptz,
  status text DEFAULT 'unknown'
    CHECK (status IN ('healthy','degraded','failed','unknown')),
  error_count integer DEFAULT 0,
  avg_response_time_ms numeric(8,2),
  metadata jsonb DEFAULT '{}',
  updated_at timestamptz DEFAULT now(),
  PRIMARY KEY (pipeline, source)
);
```

What each source measures (unit, method, cadence, when an empty day is normal) is
in the typed registry `supabase/functions/_shared/source-registry.ts`.

### `measurement_revisions`, `export_checkpoints`, `export_receipts` (migration 026)

Every insert, changed value or delete on `signals` and `fwi_scores` is appended to
`measurement_revisions` by trigger; the table refuses update and delete. Its
`revision_id` is the cursor of the `pulse-export` function:

- `GET /pulse-export/revisions?after=<id>&limit=<1..1000>&include=candidate,context,trial`:
  measured rows by default, each with unit, method, geography and provenance
  (schema_version 1).
- `POST /pulse-export/ack`: a consumer records what its store said about a batch
  (inserted, duplicate, refused) and moves its checkpoint forward, never back.
- `GET /pulse-export/coverage?consumer=<name>`: per index input, its window, last
  accepted reading, lag, the consumer's last receipt and one state: delivered,
  no_evidence, not_collected, too_stale, not_exported or rejected.

Migration [031](../supabase/migrations/031_revision_evidence.sql) serialises
revision writers before reserving cursor IDs. A later commit cannot advance the
reader beyond an earlier uncommitted change. Changes to the band, weights,
coverage, voter observations or carried dates generate a revision even when
the score is unchanged. Reordered votes and repeated calculations do not.
New score revisions can expose `coverage`, `method_id`, `band` and typed `votes`
in the existing provenance object. Historic rows remain as recorded.

A change to the date or series identity produces a withdrawal and a new
entry. An update that reclassifies an earlier record as simulated produces
a withdrawal in the default export. Only an explicit `include=synthetic`
diagnostic request can see its replacement, with `measured=false`. Treat
`op=delete` as a withdrawal of the dated identity. Both value fields are
null. The insert-only observatory counts withdrawals without erasing
measurements already posted. Reconcile those separately with the owner.

Migration [033](../supabase/migrations/033_export_receipts.sql) keeps the v1 adapter and validates
the measured export range. The cursor refers to every scanned revision. The
tally refers to the destination's measurements, which can include both raw
and normalized scales from one revision. The receiver rejects a vintage over
36 hours old once per revision before posting. A withdrawal posts no scale.
Acknowledgement always starts at the consumer's existing cursor. Duplicate
or idle acknowledgements leave counts, refusals and timestamp untouched.
A conflicting range returns 409. If a reply is lost, read the named coverage
checkpoint before retrying. A missing migration or unreadable receipt returns
503. The handler never returns the underlying database error.

A named recipient's `delivered` state needs a checked receipt for each
active measurement on its last observed day. A named refusal stays visible
for the active revision in the requested window, even after a clean sibling
or a later batch. A withdrawal also requires review. `last_accepted_on`
is null unless delivery is confirmed. Unnamed reads show `not_exported`
for otherwise current observations, with a reason that delivery is unknown.
The default window is 60 UTC dates including today. Receipt coverage proves
what the adapter acknowledged. It cannot prove a remote store's current
contents. See the [runbook](PULSE_OPERATIONS.md) for reconciliation.

Auth is `Authorization: Bearer <PULSE_EXPORT_TOKEN>` (a function secret); with no
secret the function answers 503. History before migration 026 is not in the record.

### `content_radar_generations` (migration 025)

Each radar run is recorded under a generation id and published by
`publish_content_radar(...)` in one transaction: topics, questions and the brief
land together or not at all. `content-api/topics` pages with `limit` and an opaque
`cursor`, refused with 409 once a newer week is published.

### `waitlist`

```sql
CREATE TABLE waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  role_focus text,
  source text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- anon insert allowed, service-role read only
```

### `api_keys` (operational rate-control backing store)

This is the live backing store for optional API-key rate controls. Each row is one issued key, owned by the user who minted it, with usage counted per day. It is not a paid-plan entitlement table.

```sql
-- Columns exercised by manage-api-key (issuance) and fwi-api (metering):
--   id              uuid    primary key
--   user_id         uuid    references auth.users(id) on delete cascade   -- added in migration 015
--   key_hash        text    SHA-256 hex of the plaintext key (the plaintext is NEVER stored)
--   label           text    human label shown in the dashboard
--   tier            text    'free' | 'pro' | 'enterprise'
--   requests_limit  integer per-day cap (free = 1000; enterprise = unlimited)
--   requests_used   integer per-day counter, reset when last_used_at rolls to a new UTC day
--   last_used_at    timestamptz  drives the daily reset
--   is_active       boolean revoked keys set this false
--   created_at      timestamptz
-- Indexes (migration 015): api_keys_user_id_idx, api_keys_key_hash_idx.
```

Rows are created, metered, and revoked **only** by the service-role edge functions (`manage-api-key` and `fwi-api`), so there is no client-facing RLS beyond the existing service-role-only policy. A signed-in user gets at most 5 active keys. See §6 for how `fwi-api` validates and meters a supplied `x-api-key`.

### Security and metering migrations (014–016)

- **`014_audit_security_hardening.sql`** (2026-07-06): a security-advisor hardening pass from the product audit. Sets `security_invoker = on` on the `data_quality_summary` and `pipeline_health` views (they no longer bypass RLS), revokes `EXECUTE` on the trigger functions `handle_new_user()`, `update_updated_at_column()`, and `trigger_google_sheets_sync()` from `anon` and `public` (triggers still fire as the function owner), pins `search_path = public` on `check_data_freshness()` and `sync_cached_insights_model()`, and drops a redundant, mis-keyed `user_profiles` policy. Tenant-data isolation (subscriptions, user_profiles, api_keys, waitlist) was already correct and left untouched.
- **`015_api_keys_user_owned.sql`**: adds `api_keys.user_id` (references `auth.users(id) on delete cascade`) plus the `api_keys_user_id_idx` and `api_keys_key_hash_idx` indexes, so operational keys can be scoped to their owner.
- **`016_ai_rate_limits.sql`**: creates an RLS-protected hourly counter and service-role-only RPC for the public Ask the Index route. The function stores a salted network hash, not a raw IP address, and prunes windows older than 48 hours.

### Views

- `data_quality_summary` — per-source signal volume, weeks-with-data, avg score, stddev, backfilled count
- `pipeline_health` — last 20 runs with duration, status, confidence, errors

Both views are publicly readable for the dashboard's `DataHealthCard`.

- `pipeline_run_status` (migration `020_pipeline_run_status_view.sql`, in the repo 2026-10-13; applied state not read back) - a narrow view over `pipeline_runs` for the weekly audit, which could not read the closed table and reported permission-denied as "no rows". It exposes only the two sources the audit verifies, with no raw metadata or error text, and reduces the alert sender to `primary`, `fallback` or `unknown`. `pipeline_runs` itself stays closed to the public key. The audit says "could not be read" when the view is absent.

---

## 4. Signal Collection

**Current, method v2, since 2026-10-26** (`supabase/functions/_shared/fwi-method.ts`, read 2026-12-21):

Ten inputs vote, one vote each. The list by pillar is in [`DATA_SOURCES_ROADMAP.md`](DATA_SOURCES_ROADMAP.md) section 1.

`collect-trials` collects Wikipedia and Hacker News at 05:40 UTC. At 06:00 UTC `ingest-signals` collects the other inputs and derives the Trends vote from its raw observation. The two monthly official series are read from their release records. The context inputs (BLS, FRED, Census ACS, OpenAlex) are stored and never vote.

`serpapi_linkedin` normalizes as `min(100, log10(count+1) / log10(10,000) x 100)`. Every role has counted more than 10,000 on every stored day since 2026-12-01, so the input reads 100 and cannot move (read from `signals`, 2026-12-21).

### Method v1 tables, until 2026-10-25 (history)

The three pillar tables below list the 16 composite inputs of method v1. Endpoints still hold for the inputs that stayed.

### Demand pillar (50% weight)

| Source | Endpoint | Roles / scope | Normalization |
|--------|----------|---------------|---------------|
| **Adzuna** | `https://api.adzuna.com/v1/api/jobs/us/search/1` per role with `what_phrase` | 6 roles: fractional CFO/CMO/CTO/COO/CRO + interim CEO | `min(100, log10(count+1) / log10(200) × 100)`, floor 15 |
| **DataForSEO Google Jobs** | Standard async Google Jobs tasks, exact phrase per role | Same 6 roles | Sqrt scale matched to Adzuna for cross-check |
| **SEC EDGAR Form D** | `https://efts.sec.gov/LATEST/search-index?forms=D&dateRange=custom&q="software" OR "technology" OR "SaaS"` | Tech/SaaS Form D filings, 90-day rolling | `min(100, count/800 × 50)` — 800 filings/90d = 50 |

### Supply pillar (20% weight, redistributes if empty)

| Source | Endpoint | Method | Normalization |
|--------|----------|--------|---------------|
| **DataForSEO LinkedIn proxy** | `site:linkedin.com/in "fractional CFO"` etc. | Result count proxy | Log scale |
| **Brave Talent** | Brave Web Search on the same public profile phrases | Provider-independent backstop | Log scale |
| **GoFractional published network** | Official `apify/web-scraper` actor against the first-party homepage, with `maxTotalChargeUsd=0.02`. Since 2026-08-29 (`7df98a5`) the run URL carries no `build` pin (Apify retired the `latest` tag; the actor's default build is used) and the body sets `proxyConfiguration: { useApifyProxy: true }`, which the newer build requires. A rejected proxied run (Apify Proxy allowance exhausted) is retried once without the proxy as of 2026-09-21 | Published operator count (currently advertised as 15,000+) | Log scale |

The LinkedIn proxy stores a search engine's estimated result count, which flips between about 50 and 40,000 or more for the same role. In code since 2026-10-13, deployment not read back (`68967f1`, `supabase/functions/_shared/outlier.ts`) a role reading more than 10x above, or below a tenth of, its own 14-day median is treated as missing (a ratio guard, applied only with at least five usable history points). Before the guard, 44 of 347 role readings since 2026-06-14 were published as a collapse in talent supply. History is not restated.

DataForSEO supply-intent Trends (`serpapi_supply_trends`) was retired 2026-09-21: its four search terms sat at Google Trends' reporting floor and normalized to a constant 5-6 on the days they returned anything, pulling the supply pillar down by 5.42 on roughly half of all days in the 113-day sample measured. Its weight was redistributed pro rata within this pillar (`docs/DATA_SOURCES_ROADMAP.md` section 2). The retirement is a code change; the last production verification in the commit history still showed 21 healthy sources, so the deploy had not landed as of the last commit in this range.

### Culture pillar (30% weight)

| Source | Endpoint | Normalization |
|--------|----------|---------------|
| **DataForSEO Google Trends** (primary) | Trends interest-over-time, 90-day, US geo | Mean of last 4 weekly values |
| **NewsAPI** | `everything?q="fractional CMO" OR "fractional CFO" OR …&from=28d` | `min(100, sqrt(count) × 15)` |
| **Mediastack** | News articles, exact phrase | Sqrt scale |
| **Brave News** | News-vertical search | Sqrt scale |
| **Brave Web Search** | Web mentions of fractional terms | Sqrt scale |
| **The Guardian** | Article search, 90-day window | Linear |
| **Podchaser** | GraphQL podcast episode search | Sqrt scale |
| **Reddit** | Apify Reddit scraper, relevant subreddits | Engagement-weighted |
| **Hacker News** | Algolia HN Search API | Points + comments scale |
| **Wikipedia pageviews** | Wikimedia REST API across a fixed six-article set | Log scale of seven-day views |

### Context (stored, not in composite)

| Source | Series |
|--------|--------|
| **BLS** | JOLTS openings, unemployment, and wages |
| **FRED** | Initial Jobless Claims only; BLS is primary for JOLTS, unemployment, and wages |
| **Census ACS** | US self-employment household percentage |
| **OpenAlex** | Academic and thought-leadership coverage |

### Probationary sources

`sec_exec_transitions` (SEC EDGAR full-text search on 8-K Item 5.02 filings, two terms: "interim chief financial officer" and "interim chief executive officer") was added 2026-09-21. It is collected and stored but carries zero weight, is excluded from the composite and from the published tracked-input count, and is declared in `PROBATIONARY_SOURCES` in `ingest-signals`; the weekly audit reports it as under evaluation rather than as drift.

### Source skip list

`SKIP_SOURCES` env var (comma-separated source keys) lets ops disable any source without code changes — used during rate-limit incidents.

---

## 5. Normalization & Composite

**Method v2, since 2026-10-26** (`calculateV2` in `supabase/functions/calculate-fwi/v2.ts`): one vote per source, the mean of its rows that day; a missing source holds its last vote for up to 7 days; each pillar is the mean of its votes; the weighted sum takes the fixed link of -9.5 measured at the seam and is rounded to a whole number. The band is the interquartile range of 500 seeded draws that resample each pillar's votes. A public account is at `/methodology`.

**Method v3, built for 2027-01-11 and switched off:** LinkedIn counts score on a log scale to 1,000,000, and a missing LinkedIn or Adzuna role holds its own last answer for up to 7 days. `methodFor(date)` picks the method. The checks and the steps to switch it on are in [DATA_QUALITY_STRATEGY.md](DATA_QUALITY_STRATEGY.md) section 8.

**Method v1, until 2026-10-25:**

```
demand_score   = avg(all 'demand' signals)
supply_score   = avg(all valid 'supply' signals) // = null if none reported
culture_score  = avg(all 'momentum' signals)

if no supply data:
  effective_demand_weight  = 0.50 / (0.50 + 0.30) = 0.625
  effective_culture_weight = 0.30 / (0.50 + 0.30) = 0.375
  effective_supply_weight  = 0
else:
  weights = { demand: 0.50, supply: 0.20, culture: 0.30 }

FWI = round( demand_score × W_d + supply_score × W_s + culture_score × W_c , 1)
```

### Confidence (data completeness)

Each tracked input has a quality-and-uniqueness weight in `COMPLETENESS_WEIGHTS_V2` in `_shared/fwi-method.ts`. `SOURCE_CONFIDENCE_WEIGHTS` in `ingest-signals` is a copy. The [weights table](DATA_SOURCES_ROADMAP.md#2-source-confidence-weights) lists them. Completeness = `Σ achieved_weight / Σ total_weight`, rounded to 2 decimals.

Confidence is **not** a prediction-accuracy metric — it surfaces in API responses as `meta.dataCompletenessNote`.

### Anomaly guard

Each new value is compared with the last eight stored readings for `(source, category)`. If `|value − mean| / stddev > 3`, it is held for a day: stored as a `guard_held` row and not scored. If the next reading sits at the held level, the change is accepted. Holding requires at least 3 historical points and `stddev > 1`. From the reading of 2026-12-24 `trial_trends` is judged on a `stddev` of at least 10, its own unit (`Z_SCORED_MIN_SD` in `_shared/outlier.ts`).

---

## 6. Public Agent API (`fwi-api`)

The `fwi-api` function serves two public reads with anonymous browser access and a separate authenticated trigger. The local read routes support GET and HEAD. Unsupported methods on a read URL return 405 before any key accounting.

| Route | Method | Auth | Caching |
|-------|--------|------|---------|
| `/fwi-api/current` | GET | none (optional `x-api-key`) | At most 300 seconds, revalidate at the UTC cutoff. Stale, unavailable and keyed replies use `no-store` |
| `/fwi-api/history?months=N` | GET | none (optional `x-api-key`) | Up to 300 seconds until the next cutoff. Stale, empty, unavailable and keyed replies use `no-store` |
| `/fwi-api/trigger` | POST | exact configured service bearer | 200 for confirmed work or a duplicate, 202 pending, 502 unconfirmed |

Example headers from a dated `/current` response

```
X-FWI-Score: 49
X-FWI-Band: 44-54
X-FWI-Label: Stable
```

### Optional `x-api-key` rate accounting

`fwi-api` accepts an **optional** `x-api-key` header (`config.toml` keeps `verify_jwt = false`, and CORS allows the header). The read endpoints stay free and no-auth:

- **No key supplied**: the application serves the public reading without key metering.
- **Key supplied**: `fwi-api` SHA-256-hashes the key, looks it up in `api_keys` by `key_hash`, and meters it per day. An unknown or revoked key returns HTTP 401 (`invalid_or_revoked_api_key`). Within the tier limit, `requests_used` is incremented (reset to 0 when `last_used_at` rolls to a new UTC day) and the response carries `X-RateLimit-Limit` and `X-RateLimit-Remaining`. Over the limit returns HTTP 429 (`rate_limit_exceeded`) with `X-RateLimit-Remaining: 0`.

Technical limits (`TIER_LIMITS` in `fwi-api`): `free` = 1,000 requests/day, `pro` = 10,000 requests/day, `enterprise` = unlimited (`X-RateLimit-Limit: unlimited`). These labels are retained in the current schema for compatibility and do not represent the current commercial packaging. Users self-serve a free key at `/pricing` via `manage-api-key`.

The [OpenAPI 3.1 description](../public/openapi.json) defines the five public index GET routes. [Agent integration](AGENT_INTEGRATION.md) covers citations, rollout and recovery.

### Markdown brief

`GET /export-brief` returns a Markdown weekly intelligence brief styled for press, newsletter, or LLM ingestion. `?format=json` returns the structured payload.

---

## 7. Frontend Architecture

- **Framework:** React 18 + TypeScript + Vite
- **Styling:** Tailwind CSS + shadcn/ui (`components.json`)
- The instrument uses CSS motion with reduced-motion handling. `RecentReadings` renders an inline SVG with a dated text equivalent and gaps for withheld observations.
- **State:** React hooks + `@tanstack/react-query` v5
- **Data freshness:** Supabase Realtime channel `pulse-data-changes` subscribing to `fwi_scores`, `signals`, `cached_insights`, `data_source_health`. React Query cache is invalidated on every change event.
- **Stale detection:** `useFWIData` expects yesterday’s UTC reading before 09:00 and today’s thereafter. A newer verified reading can appear early. A dated archive link keeps its own date.
- **Auth:** Supabase Auth with email/password, password reset, and Google OAuth; fractional role is captured in profile state
- **Routing:** `react-router-dom` v7

### Key Components

| Component | Purpose |
|-----------|---------|
| `PulseInstrument` | Primary desktop and mobile instrument: index level, 30-day movement, timeline, your role, data coverage, decision cues, navigation, and Ask the Index entry. It owns `overlayOpen` so fixed mobile navigation is removed while a modal surface is active. Secondary views mount once in a responsive surface; Sources and Methods has one navigation entry. |
| `AskIndexModal` | Streams an evidence-bounded, rate-limited explanation grounded in the current public FWI response. Below 1024px it is a full-height composer sized from `window.visualViewport`, with `100dvh` fallback and a keyboard-safe fixed composer. |
| `SignalsTable` | Daily Adzuna role comparisons against the same-day measured role mean |
| `AIInsights` | Pulse-native editorial interpretation register from `generate-pulse-insights` |
| `DataHealthCard` | Pulse-native per-source health register (`data_source_health`) with explicit text status |
| `MethodologyDrawer` | Plain-first Sources and Methods explainer. It uses a branded viewport-safe drawer below 1024px and a branded right sheet on larger screens, with technical detail disclosed through native expandable sections. |

### Hooks

| Hook | Job |
|------|-----|
| `useFWIData` | Reads at most 31 score rows and checks the exact 30-day comparison. `useMovers` reads the dated signal register separately |
| `useRoleBreakdown` | Loads public per-role demand, current role-average comparisons, and seven-day movement |
| `useUserRole` | Persists the visitor's selected role and reconciles authenticated profile state |
| `useAuth` | Supabase auth state |

### Performance

- Index and role pages render through the eager Pulse instrument; Login, Pricing, Terms, Privacy, and NotFound are route-level lazy imports
- Methods, Ask, source checks, the signal register and interpretation load on request
- The history API exposes up to 12 months of mixed-frequency observations; daily score rows accumulate from June 2026
- React Query `refetchInterval: 5min` + Realtime invalidation

---

## 8. Environment Variables

These lists are the main settings, not all of them. [`.env.example`](../.env.example) and the code that reads each value are the fuller record.

### Frontend (`.env.local`)

```
VITE_SUPABASE_URL
VITE_SUPABASE_ANON_KEY
```

### Edge Functions (Supabase Dashboard → Project Settings → Functions)

```
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
ADZUNA_APP_ID
ADZUNA_APP_KEY
APIFY_API_KEY
DATAFORSEO_LOGIN
DATAFORSEO_PASSWORD
NEWS_API_KEY
MEDIASTACK_API_KEY
BRAVE_API_KEY
GUARDIAN_API_KEY
PODCHASER_API_KEY
PODCHASER_CLIENT_ID
PODCHASER_CLIENT_SECRET
YOUTUBE_API_KEY
CENSUS_API_KEY
FRED_API_KEY
OPENAI_API_KEY
RESEND_API_KEY
SKIP_SOURCES                # optional, comma-separated
SKIP_CONTENT_SOURCES        # optional, comma-separated Content Radar collectors
```

### Vercel Project (`vercel env`)

```
SUPABASE_SERVICE_ROLE_KEY   # used by /api/cron handlers to call Supabase
CRON_SECRET                 # asserted in /api/cron handlers
```

---

## 9. Deployment

- **Frontend:** Vercel auto-deploy on push to `main` → `pulse.fractionl.ai`.
- **Edge functions** deploy through [GitHub Actions](../.github/workflows/deploy-functions.yml). The job installs locked test dependencies, runs the suite, computes affected functions since the last successful push and reads back deployed versions. Workflow repairs also run that comparison. A successful site build does not confirm an edge rollout. Check the deployment job separately.
- **Database** changes precede dependent edge deployments. Use the [release runbook](PULSE_OPERATIONS.md#release-and-rollback-boundary) for rehearsal, migration order and recovery.
- **Database:** Supabase Postgres. Migrations live in `supabase/migrations/` and are applied via Supabase CLI or Supabase Management API.
- **Cron:** declared in `vercel.json`. Vercel manages execution; alerting routes through `send-pipeline-alert` → Resend.

---

## 10. Operational Playbook

Krish owns the daily incident. Use [Pulse operations](PULSE_OPERATIONS.md) to verify the schedule, identify a degraded reading, trace a missing or held input, check the stored result, reconcile an uncertain request and roll back. Do not replay an entire day to repair one step. The [citability procedure](CITABILITY.md#daily-check-and-recovery) covers the separate first daily score and streak.

---

## 11. Recent Major Changes

| Commit | What changed |
|--------|--------------|
| `7df98a5` | 2026-08-29: two production fixes brought into `main`. `ingest-signals`: the GoFractional Apify run drops `&build=latest` and adds `proxyConfiguration.useApifyProxy` (the collector had failed since 2026-07-03). `generate-pulse-insights`: the in-code service-role bearer check is removed; gateway `verify_jwt = true` is the auth (generation had failed since 2026-08-10). The commit states both were already running in production; the steward did not read that back |
| `8d3a3e5` | React Query + Realtime subscriptions, daily cron, Resend alerts on failure |
| `b2760de` | 13 source fixes, code splitting, PR export kit, 12-week backfill, SEO |
| `658c355` | Vercel Cron pipeline + anomaly guard + WoW deltas |
| `3feecfd` | UI overhaul + expansion to 21 sources |
| `f653feb` | Brave Search integration |
| `a07f401` | PDL fix activated supply pillar + supply-side Google Trends |
| `b1fa21f` | Role-level breakdowns, raw-data context, alert banners, PDL supply integration |

For full history: `git log --oneline`.
