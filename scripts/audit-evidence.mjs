// The operational audit covers the fourteen configured inputs. Raw trial,
// held and retired rows are useful for diagnosis but cannot satisfy delivery.
import { addDays, distinctObservations, V2_SOURCES, COMPLETENESS_WEIGHTS_V2 } from '../supabase/functions/_shared/fwi-method.ts';
import { calendarDay, indexValue, instant, publicationDay } from '../supabase/functions/_shared/reading.ts';
import { archiveReading, publishedReading } from '../supabase/functions/_shared/published.ts';
import { sourceChecks, TRACKED, VOTERS } from '../supabase/functions/_shared/source-health.ts';
import { supportedReading } from './reading-evidence.mjs';
import { dailyEvidence, MONTHLY } from './observations.mjs';
import { sourceState } from './receipt-lib.mjs';

const known = source => TRACKED.includes(source);

export function inventoryMatches(weights) {
  return Object.keys(weights).length === TRACKED.length &&
    TRACKED.every(k => weights[k] === COMPLETENESS_WEIGHTS_V2[k]);
}

export function observedDays(scores, now) {
  const due = publicationDay(now);
  const calendar = now.toISOString().slice(0, 10);
  const rows = new Map();
  const invalid = new Set();
  for (const row of scores) {
    if (!calendarDay(row?.date)) {
      invalid.add('unknown date');
      continue;
    }
    if (!archiveReading(row, now) || rows.has(row.date)) invalid.add(row.date);
    rows.set(row.date, row);
  }
  for (const day of invalid) rows.delete(day);
  // A completed early publication may be inspected. It never excuses
  // yesterday's missing reading. Until then the prior day is still current.
  const end = rows.has(calendar) ? calendar : due;
  const dates = Array.from({ length: 30 }, (_, n) => addDays(end, -n));
  const missing = dates.filter(date => !rows.has(date));
  const week = first => dates.slice(first, first + 7).map(d => rows.get(d)?.confidence);
  const mean = values => values.every(Number.isFinite) ? values.reduce((a, x) => a + x, 0) / 7 : null;
  return {
    end, due, dates, rows, missing, invalid: [...invalid],
    current: rows.get(end), trend: { last7: mean(week(0)), prior7: mean(week(7)) },
  };
}

export function operationalInputs(raw, days, now) {
  const { dates, end } = days;
  const valid = raw.filter(r => calendarDay(r?.date) && r.date <= end &&
    typeof r.source === 'string' && /^[a-z][a-z0-9_]{0,79}$/.test(r.source));
  const recent = valid.filter(r => r.date >= dates.at(-1));
  const outside = [...new Set(recent.filter(r => !known(r.source)).map(r => r.source))].sort();
  const selected = valid.filter(s => known(s.source));
  const measured = distinctObservations(selected).filter(row => {
    const created = instant(row.created_at);
    return Number.isFinite(row.raw_value) && indexValue(row.normalized_value) &&
      created !== null && created <= now.getTime() && (row.source !== 'serpapi_linkedin' || row.raw_value > 0);
  });
  const window = measured.filter(r => r.date >= dates.at(-1));
  const delivered = TRACKED.filter(source => window.some(row => row.source === source));
  const daily = window.filter(r => VOTERS.includes(r.source) && !MONTHLY.includes(r.source));
  const missing = dates.filter(date => !daily.some(r => r.date === date));
  const stamp = daily.map(r => instant(r.created_at)).filter(t => t !== null && t <= now.getTime());
  const latest = stamp.length ? new Date(Math.max(...stamp)).toISOString() : null;
  const rejected = selected.length - measured.length + raw.filter(r =>
    known(r?.source) && (!calendarDay(r.date) || r.date > now.toISOString().slice(0, 10))).length;
  return { measured, delivered, count: recent.length, window, outside, missing, latest, rejected };
}

export function movement(inputs, end) {
  const frozen = [], capped = [];
  for (const source of VOTERS) {
    if (MONTHLY.includes(source)) continue;
    const rows = inputs.filter(r => r.source === source && r.date >= addDays(end, -27) && r.date <= end);
    const evidence = dailyEvidence(rows, source, end);
    if (evidence.stored_days < 14) continue;
    if (!evidence.moved) {
      frozen.push(source);
      continue;
    }
    const keys = new Set(rows.map(r => r.category));
    const flat = [];
    for (const key of keys) {
      if (key === 'aggregate') continue;
      const group = rows.filter(r => r.category === key);
      if (new Set(group.map(r => r.date)).size >= 14 && new Set(group.map(r => r.normalized_value)).size === 1) {
        flat.push(`${key}=${group[0].normalized_value}`);
      }
    }
    if (flat.length) capped.push(`${source}: ${flat.join(', ')}`);
  }
  return { frozen, capped };
}

export function measuredCoverage(row) {
  if (!Array.isArray(row?.metadata?.votes) || !Array.isArray(row.metadata.sources)) return [];
  return TRACKED.filter(id => VOTERS.includes(id)
    ? row.metadata.votes.some(v => v?.source === id && v.carried === false)
    : row.metadata.sources.includes(id));
}

export function consistentPublicReading(api, row, now) {
  if (!publishedReading(row, now) || !supportedReading(api) ||
      row.date !== api.meta.asOf || row.overall_score !== api.score.overall ||
      row.confidence !== api.meta.dataCompleteness ||
      row.metadata?.band?.low !== api.score.band.low || row.metadata?.band?.high !== api.score.band.high) return false;
  const apiVotes = api.contributors.filter(v => v.scored !== false);
  const votes = row.metadata.votes;
  if (apiVotes.length !== votes.length || !votes.every(v => apiVotes.some(actual =>
    actual.source === v.source && actual.value === v.value && actual.pillar === v.pillar &&
    actual.carried === v.carried && actual.asOf === v.as_of))) return false;
  const coverage = measuredCoverage(row);
  return !api.meta.coverageInputs ||
    (api.meta.coverageInputs.length === coverage.length && coverage.every(id => api.meta.coverageInputs.includes(id)));
}

export function auditChecks(health, signals, end, now) {
  return sourceChecks(health, end, now).map(check => {
    const source = check.source;
    const last = signals.filter(r => r.source === source).map(r => r.date).sort().at(-1) ?? null;
    const entry = {
      source, weight: COMPLETENESS_WEIGHTS_V2[source], last_reading: last, last_success: check.success,
      health_status: check.status,
    };
    if (['missing', 'conflict', 'unknown'].includes(check.status)) {
      return { ...entry, state: 'unverified', reason: 'Health check is ' + check.status };
    }
    const checked = check.status === 'late' ? 'degraded' : check.status;
    return { ...entry, ...sourceState({ today: end, source, lastReading: last, health: { status: checked } }) };
  });
}

export function inventoryDrift(text) {
  // Historical tables document earlier regimes. Only inspect the current block.
  const rows = text.split(/^### Method v1/m)[0].split('\n').filter(line => /^\| \*\*/.test(line));
  const ids = new Set();
  const drift = [];
  for (const row of rows) {
    const group = row.split('|')[1].replaceAll('*','').trim().toLowerCase();
    for (const [, id] of row.matchAll(/`([a-z0-9_]+)`/g)) {
      if (!known(id) || ids.has(id) || (V2_SOURCES[id] ?? 'context') !== group) drift.push(id);
      ids.add(id);
    }
  }
  return [...drift, ...TRACKED.filter(id => !ids.has(id))];
}

export function historyDisclosure(history, rows, dates, end) {
  const priorYear = Number(end.slice(0, 4)) - 1;
  const anniversary = priorYear + end.slice(4);
  const start = calendarDay(anniversary) ? anniversary : priorYear + '-02-28';
  const expected = dates.filter(date => date >= start && date <= end);
  const missing = [], mismatched = [], undisclosed = [];
  for (const date of expected) {
    const entries = Array.isArray(history) ? history.filter(row => row?.date === date) : [];
    const stored = rows.get(date);
    if (entries.length !== 1 || !stored) {
      missing.push(date);
      continue;
    }
    const entry = entries[0];
    if (entry.dataQuality?.supply !== 'simulated_estimate') undisclosed.push(date);
    if (stored.overall_score !== entry.overall || stored.supply_score !== entry.supply ||
        stored.demand_score !== entry.demand || stored.momentum_score !== entry.culture) mismatched.push(date);
  }
  return { expected: expected.length, outside: dates.length - expected.length, missing, mismatched, undisclosed };
}

export function changedEstimates(dates, baseline) {
  const old = baseline?.provenance;
  if (!Array.isArray(old?.days) || old.fabricatedDayCount !== old.days.length ||
      !old.days.every(calendarDay) || new Set(old.days).size !== old.days.length) return null;
  return { added: dates.filter(day => !old.days.includes(day)), removed: old.days.filter(day => !dates.includes(day)) };
}
