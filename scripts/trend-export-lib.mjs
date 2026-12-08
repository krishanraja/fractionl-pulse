// Pulse's numeric signals as Control Center trend measurements, and what the
// store said about them. Pulse pipeline repair plan of 2026-12-08, section E.
// Pure: no network, no clock. Dependency-free like the audit.
//
// The contract is Control Center's POST /api/trends/<caller> (api/_trends.ts in
// krishanraja/control-center): measurements need series_key, observed_on,
// retrieved_at within 36 hours, value, unit, source, method and a collector
// that starts with "<caller>/". This repository is public, so its runner logs
// are public: every value sent is a count, a ratio, an index reading or a fixed
// label, never document text (Control Center's rule for private inputs).
//
// A write is believed only from the reply body. An HTTP 200 can still refuse
// every row, so each batch gets a receipt from the body's own counts:
//   accepted        every row inserted or already stored, counts add up
//   partly_refused  the counts add up but some rows were refused
//   refused         every row refused, or the route answered with an error
//   unverified      the reply has no counts, or they do not add up to what was sent
//   uncertain       no reply (a thrown error or timeout): it may or may not have landed
// Only accepted is a success.

export const CALLER = 'pulse';
export const COLLECTOR = 'pulse/trend-export';
export const SOURCE = 'pulse';
export const SCHEMA_VERSION = 1;
/** Control Center's own cap per request (MAX_MEASUREMENTS). */
export const MAX_PER_REQUEST = 1000;
/** What this export sends per request: half the cap, as Control Center inserts. */
export const CHUNK = 500;
export const RETRIEVED_MAX_AGE_MS = 36 * 60 * 60 * 1000;
/** A public caller's dims and raw may carry short scalars only. */
export const PUBLIC_SCALAR_MAX_CHARS = 120;
/** A radar source counts as working when it last delivered within this many days (the harvest is weekly). */
export const RADAR_FRESH_DAYS = 8;

export const METHODS = {
  fwi: 'pulse-fwi', // replaced by the score's own method id when it has one
  radar: 'pulse-content-radar-v1',
  harvest: 'pulse-radar-harvest-v1',
  health: 'pulse-source-health-v1',
};

const SERIES = /^[a-z0-9][a-z0-9._:-]{2,119}$/;
const SLUG = /^[a-z0-9][a-z0-9_.:-]{1,79}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const COLLECTOR_RE = /^[a-z0-9][a-z0-9_./:-]{2,119}$/;
const DIM_KEY = /^[a-z0-9_]{1,60}$/;

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const dayOf = (iso) => (typeof iso === 'string' && iso.length >= 10 ? iso.slice(0, 10) : null);
const daysBetween = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
const label = (s) => (typeof s === 'string' && /^[a-z0-9_-]{1,40}$/.test(s) ? s : null);

/**
 * Build the measurements from Pulse's own public readings. Every argument but
 * today and retrievedAt may be null (not read, or not available yet); its
 * series are then left out, never sent as zero.
 *
 * @param {object} a
 * @param {string} a.today YYYY-MM-DD (UTC)
 * @param {string} a.retrievedAt ISO time the readings were taken
 * @param {object|null} a.fwi newest fwi_scores row
 * @param {Array|null} a.health data_source_health rows (both pipelines)
 * @param {object|null} a.brief newest content_briefs row (counts only)
 * @param {Array|null} a.topics content_topics rows of that brief's week, seeds excluded
 * @param {object|null} a.harvest newest content_radar_harvest_status row
 */
export function buildMeasurements({ today, retrievedAt, fwi = null, health = null, brief = null, topics = null, harvest = null }) {
  const out = [];
  const add = (series_key, observed_on, value, unit, method, dims) => {
    const v = num(value);
    if (v === null || !observed_on) return;
    const m = { series_key, observed_on, retrieved_at: retrievedAt, value: v, unit, source: SOURCE, method, collector: COLLECTOR };
    if (dims && Object.keys(dims).length) m.dims = dims;
    out.push(m);
  };

  // The index itself, daily: the published reading and how it was made.
  if (fwi && DAY.test(String(fwi.date))) {
    const md = fwi.metadata || {};
    const id = md.method?.id;
    const method = typeof id === 'string' && SLUG.test(id) ? `pulse-${id}`.slice(0, 80) : METHODS.fwi;
    add('pulse.fwi.overall', fwi.date, fwi.overall_score, 'index_0_100', method);
    add('pulse.fwi.demand', fwi.date, fwi.demand_score, 'index_0_100', method);
    add('pulse.fwi.supply', fwi.date, fwi.supply_score, 'index_0_100', method);
    // v2 stores the culture pillar in momentum_score.
    add('pulse.fwi.culture', fwi.date, fwi.momentum_score, 'index_0_100', method);
    add('pulse.fwi.confidence', fwi.date, fwi.confidence, 'ratio', method);
    if (Array.isArray(md.votes)) {
      add('pulse.fwi.source_votes', fwi.date, md.votes.length, 'sources', method);
      add('pulse.fwi.carried_votes', fwi.date, md.votes.filter((v) => v && v.carried === true).length, 'sources', method);
    }
  }

  // Freshness lag of each index input that voted, from its health row: whole
  // days since its last success, observed today.
  if (Array.isArray(health) && fwi && Array.isArray(fwi.metadata?.votes)) {
    const voters = new Set(fwi.metadata.votes.map((v) => label(v?.source)).filter(Boolean));
    for (const h of health) {
      if (h.pipeline !== 'fwi' || !voters.has(h.source)) continue;
      const last = dayOf(h.last_success);
      if (!last) continue;
      add('pulse.input.lag_days', today, Math.max(0, daysBetween(today, last)), 'days', METHODS.health, { source: h.source });
    }
  }

  // Content Radar harvest health, observed today: sources that delivered within
  // a week, sources whose last check failed, and the rest (stale or switched off).
  if (Array.isArray(health)) {
    const radar = health.filter((h) => h.pipeline === 'content_radar' && label(h.source));
    if (radar.length) {
      let ok = 0, failed = 0, quiet = 0;
      for (const h of radar) {
        const last = dayOf(h.last_success);
        if (h.status === 'failed') failed++;
        else if (h.status === 'healthy' && last && daysBetween(today, last) <= RADAR_FRESH_DAYS) ok++;
        else quiet++;
      }
      add('pulse.radar.sources_ok', today, ok, 'sources', METHODS.health);
      add('pulse.radar.sources_failed', today, failed, 'sources', METHODS.health);
      add('pulse.radar.sources_quiet', today, quiet, 'sources', METHODS.health);
    }
  }

  // The generated weekly brief: what generation produced, keyed on its week.
  if (brief && DAY.test(String(brief.week_start))) {
    const wk = brief.week_start;
    add('pulse.radar.documents', wk, brief.doc_count, 'documents', METHODS.radar);
    add('pulse.radar.topics', wk, brief.topic_count, 'topics', METHODS.radar);
    add('pulse.radar.questions', wk, brief.question_count, 'questions', METHODS.radar);
    add('pulse.radar.source_coverage', wk, brief.confidence, 'ratio', METHODS.radar);
    // Freshness, observed today: whole days since generation, and whether the
    // brief is past its valid_until (1) or not (0).
    const gen = dayOf(brief.generated_at);
    if (gen) add('pulse.radar.brief_age_days', today, Math.max(0, daysBetween(today, gen)), 'days', METHODS.radar);
    const until = brief.valid_until ? Date.parse(brief.valid_until) : NaN;
    if (Number.isFinite(until)) add('pulse.radar.brief_stale', today, Date.parse(retrievedAt) > until ? 1 : 0, 'flag', METHODS.radar);
  }

  // Topic documents per seed taxonomy (a fixed vocabulary), never the topic's
  // label or slug, which the model writes from harvested text.
  if (Array.isArray(topics) && topics.length && brief && DAY.test(String(brief.week_start))) {
    const byTax = {};
    let breakouts = 0;
    for (const t of topics) {
      if (t.is_seed || t.week_start !== brief.week_start) continue;
      const tax = label(t.taxonomy) || 'other';
      byTax[tax] = (byTax[tax] || 0) + (num(t.doc_count) ?? 0);
      if (t.is_breakout === true) breakouts++;
    }
    for (const tax of Object.keys(byTax).sort()) {
      add('pulse.radar.topic_documents', brief.week_start, byTax[tax], 'documents', METHODS.radar, { taxonomy: tax });
    }
    if (Object.keys(byTax).length) add('pulse.radar.breakout_topics', brief.week_start, breakouts, 'topics', METHODS.radar);
  }

  // The harvest run, apart from generation: documents harvested per source,
  // stored after dedup, and whether generation then succeeded (1) or not (0).
  if (harvest && DAY.test(String(harvest.week_start))) {
    const wk = harvest.week_start;
    add('pulse.radar.harvested', wk, harvest.total_docs, 'documents', METHODS.harvest);
    add('pulse.radar.stored', wk, harvest.deduped, 'documents', METHODS.harvest);
    const by = harvest.by_source && typeof harvest.by_source === 'object' ? harvest.by_source : {};
    for (const src of Object.keys(by).sort()) {
      if (!label(src)) continue;
      add('pulse.radar.harvested_by_source', wk, by[src], 'documents', METHODS.harvest, { source: src });
    }
    if (harvest.generation_outcome) {
      add('pulse.radar.generation_ok', wk, harvest.generation_outcome === 'failed' ? 0 : 1, 'flag', METHODS.harvest);
    }
  }
  return out;
}

const isScalar = (v) => v === null || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string';

/**
 * The checks Control Center runs (MeasurementIn and shapeMeasurements for a
 * public caller), run here first. Returns the reason a row would be refused, or null.
 */
export function refusalFor(m, now) {
  if (!m || typeof m !== 'object') return 'invalid';
  const allowed = new Set(['series_key', 'observed_on', 'retrieved_at', 'value', 'unit', 'dims', 'source', 'source_url', 'method', 'collector', 'raw']);
  for (const k of Object.keys(m)) if (!allowed.has(k)) return 'invalid';
  if (typeof m.series_key !== 'string' || !SERIES.test(m.series_key)) return 'invalid';
  if (typeof m.observed_on !== 'string' || !DAY.test(m.observed_on) || Number.isNaN(Date.parse(`${m.observed_on}T00:00:00Z`))) return 'invalid';
  if (typeof m.value !== 'number' || !Number.isFinite(m.value)) return 'invalid';
  if (typeof m.unit !== 'string' || m.unit.length < 1 || m.unit.length > 40) return 'invalid';
  if (typeof m.source !== 'string' || m.source.length < 1 || m.source.length > 80) return 'invalid';
  if (typeof m.method !== 'string' || !SLUG.test(m.method)) return 'invalid';
  if (typeof m.collector !== 'string' || m.collector.length < 3 || m.collector.length > 120) return 'invalid';
  if (m.retrieved_at !== undefined && (typeof m.retrieved_at !== 'string' || m.retrieved_at.length > 40 || Number.isNaN(Date.parse(m.retrieved_at)))) return 'invalid';
  for (const field of ['dims', 'raw']) {
    const d = m[field];
    if (d === undefined) continue;
    if (!d || typeof d !== 'object' || Array.isArray(d)) return 'invalid';
    for (const [k, v] of Object.entries(d)) {
      if (field === 'dims' && (k.length > 60 || !isScalar(v) || (typeof v === 'string' && v.length > 2000))) return 'invalid';
    }
  }
  if (!m.collector.startsWith(`${CALLER}/`) || !COLLECTOR_RE.test(m.collector)) return 'collector_not_caller';
  for (const field of ['dims', 'raw']) {
    for (const v of Object.values(m[field] || {})) {
      if (v === null || typeof v === 'number' || typeof v === 'boolean') continue;
      if (typeof v === 'string' && v.length <= PUBLIC_SCALAR_MAX_CHARS) continue;
      return 'public_caller_text';
    }
  }
  for (const k of Object.keys(m.dims || {})) if (!DIM_KEY.test(k)) return 'invalid';
  const retrieved = m.retrieved_at ? Date.parse(m.retrieved_at) : now.getTime();
  if (retrieved > now.getTime() + 5 * 60_000) return 'retrieved_in_future';
  if (retrieved < now.getTime() - RETRIEVED_MAX_AGE_MS) return 'retrieved_too_old';
  const tomorrow = new Date(now.getTime() + 86400000).toISOString().slice(0, 10);
  if (m.observed_on > tomorrow) return 'observed_in_future';
  return null;
}

/** The identity Control Center's trend_measurements_identity enforces, for the batch. */
export function measurementKey(m) {
  const d = m.dims || {};
  const dims = JSON.stringify(Object.keys(d).sort().map((k) => [k, d[k]]));
  return `${m.series_key}|${m.observed_on}|${dims}|${m.method}|${String(m.retrieved_at).slice(0, 10)}|${m.value}`;
}

/** Split rows into those Control Center would take and those it would refuse, dropping in-batch duplicates. */
export function validateAll(rows, now) {
  const valid = [];
  const refused = [];
  const seen = new Set();
  let duplicates = 0;
  rows.forEach((m, index) => {
    const reason = refusalFor(m, now);
    if (reason) { refused.push({ index, series_key: typeof m?.series_key === 'string' ? m.series_key : null, reason }); return; }
    const key = measurementKey(m);
    if (seen.has(key)) { duplicates++; return; }
    seen.add(key);
    valid.push(m);
  });
  return { valid, refused, duplicates };
}

export function chunk(rows, size = CHUNK) {
  if (!Number.isInteger(size) || size < 1 || size > MAX_PER_REQUEST) throw new Error(`chunk size must be 1 to ${MAX_PER_REQUEST}`);
  const out = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

const isCount = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/**
 * One batch's receipt, from the reply body or from the error that stopped it.
 * @param {number} offset index of the batch's first row in the run's list
 * @param {number} attempted rows sent
 * @param {{status:number, json:any}|{error:string}} answer
 */
export function receiptFrom(offset, attempted, answer) {
  const base = { offset, attempted, http: null, received: null, inserted: null, duplicate: null, refused: null, refusals: [] };
  if (!answer || 'error' in answer) {
    return { ...base, state: 'uncertain', detail: `no answer (${String(answer?.error ?? 'unknown').slice(0, 160)}); the rows may or may not have been stored` };
  }
  const { status, json } = answer;
  const why = json && typeof json === 'object' && json.error ? ` (${String(json.error).slice(0, 80)})` : '';
  if (status === 200 && (!json || typeof json !== 'object')) {
    return { ...base, http: status, state: 'unverified', detail: 'answered 200 with no readable body, so what was stored is unknown' };
  }
  // A 5xx may have stored some batches before it stopped (Control Center
  // inserts in chunks and answers 503 on an unwritable store).
  if (status >= 500) return { ...base, http: status, state: 'uncertain', detail: `answered ${status}${why}; some rows may have been stored` };
  // The gate and the body checks refuse before anything is written.
  if (status !== 200) return { ...base, http: status, state: 'refused', detail: `answered ${status}${why}; nothing was stored` };
  if (json.ok !== true) return { ...base, http: status, state: 'refused', detail: `answered 200 with ok ${String(json.ok)}${why}` };
  const t = json.measurements;
  if (!t || !isCount(t.received) || !isCount(t.inserted) || !isCount(t.duplicate) || !isCount(t.refused)) {
    return { ...base, http: status, state: 'unverified', detail: 'answered 200 without measurement counts, so what was stored is unknown' };
  }
  const counts = { received: t.received, inserted: t.inserted, duplicate: t.duplicate, refused: t.refused };
  const refusals = Array.isArray(t.refusals)
    ? t.refusals.slice(0, 50).map((r) => ({ index: isCount(r?.index) ? r.index + offset : null, reason: String(r?.reason ?? '').slice(0, 60) }))
    : [];
  if (counts.received !== attempted) {
    return { ...base, ...counts, refusals, http: status, state: 'unverified', detail: `received ${counts.received}, not the ${attempted} sent` };
  }
  const sum = counts.inserted + counts.duplicate + counts.refused;
  if (sum !== attempted) {
    return { ...base, ...counts, refusals, http: status, state: 'unverified', detail: `counts add up to ${sum}, not the ${attempted} sent` };
  }
  if (counts.refused > 0 && counts.refused === attempted) {
    return { ...base, ...counts, refusals, http: status, state: 'refused', detail: `every one of ${attempted} refused` };
  }
  if (counts.refused > 0) {
    return { ...base, ...counts, refusals, http: status, state: 'partly_refused', detail: `${counts.refused} of ${attempted} refused` };
  }
  return { ...base, ...counts, refusals, http: status, state: 'accepted', detail: `${counts.inserted} inserted, ${counts.duplicate} already stored` };
}

/**
 * The run's verdict. ok only when every batch was accepted and nothing was
 * refused before sending. Totals come from the receipts, never from what was meant.
 */
export function summarise({ receipts, localRefused = [], built = 0 }) {
  const states = {};
  for (const r of receipts) states[r.state] = (states[r.state] || 0) + 1;
  const sum = (k) => receipts.reduce((a, r) => a + (r[k] ?? 0), 0);
  const ok = receipts.length > 0 && receipts.every((r) => r.state === 'accepted') && localRefused.length === 0;
  return {
    ok,
    built,
    refused_before_sending: localRefused.length,
    batches: receipts.length,
    states,
    attempted: sum('attempted'),
    inserted: sum('inserted'),
    duplicate: sum('duplicate'),
    refused: sum('refused'),
  };
}

/** One line per row for the dry run: identity, value and unit only. */
export function dryRunLines(rows) {
  return rows.map((m) => {
    const dims = m.dims ? ` ${Object.entries(m.dims).map(([k, v]) => `${k}=${v}`).join(',')}` : '';
    return `${m.series_key}${dims} ${m.observed_on} = ${m.value} ${m.unit} (${m.method})`;
  });
}
