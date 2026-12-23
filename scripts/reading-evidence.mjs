import { METHOD_V2_ID, validVotes, unsupportedVotes } from '../supabase/functions/_shared/fwi-method.ts';
import { calendarDay, flaggedObservation, fraction } from '../supabase/functions/_shared/reading.ts';
import { matchesMonthlyRecord } from '../supabase/functions/_shared/monthly-record.ts';
import { label } from '../supabase/functions/_shared/calculation.ts';
import { validContributors } from './observations.mjs';
import { linkedMethod } from '../supabase/functions/_shared/published.ts';
import { citingDay, publicationText, supportedReading } from '../supabase/functions/_shared/public-reading.ts';
export { citingDay, linkedMethod, publicationText, supportedReading };

export function displaysReading(title, current) {
  const text = publicationText(current);
  if (!text || typeof title !== 'string') return false;
  const prefix = /^(?:Fractional Working Index:|FWI)\s+/;
  const rest = title.trim().replace(prefix, '');
  const printedDay = title.match(/reading of (\d{4}-\d{2}-\d{2})/i)?.[1];
  const printedLabel = rest.slice(text.length).match(/^, (Surging|Growing|Stable|Cooling|Contracting)\b/)?.[1];
  if (printedDay && printedDay !== current.meta?.asOf) return false;
  if (printedLabel && printedLabel !== label(current.score.overall)) return false;
  return prefix.test(title.trim()) && rest.startsWith(text) &&
    (rest.length === text.length || /^[, |.]/.test(rest.slice(text.length)));
}

export function linkPublished(page, method) {
  if (typeof page !== 'string' || !linkedMethod(method)) return false;
  const n = method.link_offset;
  const w = method.link_window;
  const text = page.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  const statement = `Fixed at the first v2 run: ${n >= 0 ? '+' : ''}${n} points, measured over the ${w.n} published days from ${w.first} to ${w.last}`;
  const start = text.indexOf(statement);
  return start >= 0 && /^(?:$|[\s,.])/.test(text.slice(start + statement.length));
}

export function sameReading(history, current) {
  const meta = current?.meta, score = current?.score;
  if (flaggedObservation(meta) || flaggedObservation(current) || !Array.isArray(history) || !calendarDay(meta?.asOf) || !publicationText(current)) return false;
  const rows = history.filter(row => row?.date === meta.asOf);
  if (rows.length !== 1) return false;
  const row = rows[0];
  if (flaggedObservation(row) || row.method !== METHOD_V2_ID || row.method !== meta.method?.id || row.overall !== score.overall ||
      row.band?.low !== score.band.low || row.band?.high !== score.band.high) return false;
  if (!fraction(row.confidence) || row.confidence !== meta.dataCompleteness ||
      (row.label !== undefined && row.label !== label(row.overall))) return false;
  if (!validContributors(current.contributors, meta.asOf)) return false;
  const votes = current.contributors.filter(c => c.scored !== false);
  const held = row.dataQuality?.carried_votes;
  const carried = votes.filter(v => v.carried).map(v => v.source);
  if (!Array.isArray(held) || held.length !== carried.length || !carried.every(src => held.includes(src))) return false;
  for (const pillar of ['demand', 'supply', 'culture']) {
    const count = row.dataQuality[pillar + '_signal_count'];
    if (count !== undefined && count !== votes.filter(v => v.pillar === pillar).length) return false;
    if (!score.components?.[pillar] || score.components[pillar].score !== row[pillar]) return false;
  }
  if (row.dataQuality.supply !== undefined &&
      row.dataQuality.supply !== (row.supply === null ? 'unmeasured' : 'measured')) return false;
  return !history.some(r => calendarDay(r?.date) && r.date > meta.asOf);
}

// The only time the archived votes are required is when a newer reading
// already exists. Reject ambiguous dates, methods and carried-vote lists.
export function historicalReading(row, archive, method) {
  const day = row?.date, m = archive?.method;
  if (flaggedObservation(archive) || !calendarDay(day) || day !== archive?.date || !linkedMethod(m) || !linkedMethod(method) ||
      m.link_offset !== method.link_offset || ['n', 'first', 'last'].some(k => m.link_window[k] !== method.link_window[k]) ||
      !validVotes(archive.votes, day, 'stored')) return null;
  const components = {};
  for (const p of ['demand', 'supply', 'culture']) {
    components[p] = { score: row[p], weight: archive.weights?.[p] };
  }
  const result = {
    meta: { asOf: day, method: m, dataCompleteness: row.confidence },
    score: { overall: row.overall, label: row.label, band: row.band, components },
    contributors: archive.votes.map(v => ({ ...v, name: v.source, asOf: v.as_of })),
  };
  return sameReading([row], result) && supportedReading(result) ? result : null;
}

// A later repair must neither mask a lost observation nor replace the vote.
export function dailyDiscrepancies(current, rows) {
  const date = current?.meta?.asOf;
  if (!Array.isArray(rows) || !validContributors(current?.contributors, date)) return ['unverifiable'];
  const votes = current.contributors.filter(v => v.scored !== false);
  const issues = new Set(unsupportedVotes(date, votes, rows));
  for (const vote of votes) {
    if (rows.some(r => r?.source === vote.source && r.date === vote.asOf && !matchesMonthlyRecord(r))) {
      issues.add(vote.source);
    }
  }
  return [...issues];
}

export function indexTool(text) {
  if (typeof text !== 'string') return false;
  const messages = text.split(/\r?\n\r?\n/).map(chunk => chunk.split(/\r?\n/)
    .filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n')).filter(Boolean);
  if (!messages.length) messages.push(text);
  for (const message of messages) {
    try {
      const rpc = JSON.parse(message);
      if (!rpc?.error && rpc?.jsonrpc === '2.0' && rpc?.id === 1 &&
          Array.isArray(rpc.result?.tools) && rpc.result.tools.some(t => t?.name === 'get_fractional_working_index')) return true;
    } catch { /* Ignore event comments and non-JSON responses. */ }
  }
  return false;
}
