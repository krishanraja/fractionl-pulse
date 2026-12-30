// Measures the 11 January 2027 method change (v3) on public data. Read-only.
// Uses the module calculate-fwi runs. For each published day it keeps the votes
// that were published and replaces only the two inputs whose rule changes, so
// the difference is the effect of the new rules and nothing else.
//
// The link is final only when its window is 2026-12-14 to 2027-01-10, all 28
// days published. Before that this prints a preview and exits 0.
//
// Run:  node scripts/seam-v3.mjs [--json]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  addDays, band, compositeFromVotes, EVIDENCE_DAYS, HELD_ROLES, LINK_WINDOW_DAYS, linkOffset,
  METHOD_V3_EFFECTIVE, METHOD_V3_ID, roleHold, V2_LINK, votesFor,
} from '../supabase/functions/_shared/fwi-method.ts';
import { archiveVotes, compareSeries } from './trial-evidence.mjs';
import { publicRows } from './public-rows.mjs';

const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const r1 = x => Math.round(x * 10) / 10;
const step = a => r1(mean(a.slice(1).map((x, i) => Math.abs(x - a[i]))));

export function measureSeam(scores, signals, now = new Date()) {
  const ordered = [...scores].sort((a, b) => b.date.localeCompare(a.date)).filter(r => r.date < METHOD_V3_EFFECTIVE);
  const { byDate, peers } = archiveVotes(ordered, now);
  const byDay = Object.groupBy(signals, r => r.date);
  const dates = [...byDate.keys()].sort().slice(-LINK_WINDOW_DAYS);
  const published = {}, raw = {}, days = [];
  const changed = Object.keys(HELD_ROLES);
  const candidate = new Map();
  for (const [date, votes] of byDate) {
    const fresh = votesFor(date, signals, METHOD_V3_ID).filter(v => changed.includes(v.source));
    candidate.set(date, votes.filter(v => !changed.includes(v.source))
      .concat(fresh.map(v => ({ ...v, value: r1(v.value) }))));
  }
  for (const date of dates) {
    const row = ordered.find(r => r.date === date);
    published[date] = Number(row.overall_score);
    raw[date] = compositeFromVotes(candidate.get(date)).raw;
  }
  const { offset, n } = linkOffset(published, raw);
  for (const date of dates) {
    const votes = candidate.get(date), old = byDate.get(date);
    const value = (list, source) => list.find(v => v.source === source)?.value ?? null;
    days.push({
      date, published: published[date], v3: Math.round(r1(raw[date] + offset)), v3_exact: r1(raw[date] + offset),
      v2_exact: r1(compositeFromVotes(old).raw + V2_LINK.link_offset), band: band(votes, offset, date),
      ...Object.fromEntries(changed.map(s => [s, { v2: value(old, s), v3: value(votes, s) }])),
    });
  }
  const last = dates.at(-1), first = dates[0];
  const gate = Object.fromEntries(changed.map(source => {
    const roles = HELD_ROLES[source];
    const seen = Object.fromEntries(roles.map(role => [role, dates.flatMap(d => {
      const hit = roleHold(d, source, byDay).find(r => r.role === role);
      return hit ? [hit] : [];
    })]));
    // Movement and caps are judged on days the role answered, never on a hold.
    const fresh = Object.fromEntries(roles.map(role => [role, dates.flatMap(d =>
      roleHold(d, source, byDay).filter(r => r.role === role && r.asOf === d).map(r => r.value))]));
    const series = new Map([...candidate].flatMap(([d, votes]) => {
      const vote = votes.find(v => v.source === source);
      return vote && !vote.carried ? [[d, vote.value]] : [];
    }));
    const others = Object.fromEntries(Object.entries(peers).filter(([s]) => s !== source));
    const novelty = compareSeries(series, others);
    const answered = [...candidate.keys()].filter(d => roleHold(d, source, byDay).some(r => r.asOf === d)).length;
    return [source, {
      provenance: { pass: answered >= 28, days: answered },
      moves: {
        pass: roles.every(r => new Set(fresh[r]).size > 1 && !fresh[r].includes(100)),
        frozen: roles.filter(r => new Set(fresh[r]).size < 2),
        at_cap: Object.fromEntries(roles.flatMap(r => {
          const k = fresh[r].filter(v => v === 100).length;
          return k ? [[r, `${k} of ${fresh[r].length}`]] : [];
        })),
      },
      new_information: novelty,
      role_days: Object.fromEntries(roles.map(r => [r, { answered: fresh[r].length, held: seen[r].length - fresh[r].length }])),
      latest: Object.fromEntries(roleHold(last, source, byDay).map(r => [r.role, { score: r.value, as_of: r.asOf }])),
    }];
  }));
  const final = n === LINK_WINDOW_DAYS && first === addDays(METHOD_V3_EFFECTIVE, -LINK_WINDOW_DAYS) &&
    last === addDays(METHOD_V3_EFFECTIVE, -1);
  return {
    final, gate, days,
    link: { id: METHOD_V3_ID, effective: METHOD_V3_EFFECTIVE, link_offset: offset, link_window: { n, first, last } },
    impact: {
      average_day_to_day_change: { v2: step(days.map(d => d.v2_exact)), v3: step(days.map(d => d.v3_exact)) },
      average_vote_change: Object.fromEntries(changed.map(s => [s, {
        v2: step(days.map(d => d[s].v2)), v3: step(days.map(d => d[s].v3)),
      }])),
      days_with_another_whole_number: days.filter(d => d.v3 !== d.published).length,
      largest_difference: days.map(d => ({ date: d.date, points: d.v3 - d.published }))
        .sort((a, b) => Math.abs(b.points) - Math.abs(a.points))[0],
    },
  };
}

async function main() {
  const s = readFileSync(new URL('../src/lib/supabase.ts', import.meta.url), 'utf8');
  const sb = { url: s.match(/DEFAULT_SUPABASE_URL\s*=\s*'([^']+)'/)[1], key: s.match(/(eyJ[A-Za-z0-9._-]+)/)[1] };
  const scores = await publicRows(sb, 'fwi_scores?select=*&date=gte.2026-10-26&order=date.desc');
  const from = addDays('2026-10-26', -EVIDENCE_DAYS);
  const signals = await publicRows(sb, `signals?select=date,source,signal_type,category,raw_value,normalized_value` +
    `&source=in.(${Object.keys(HELD_ROLES)})&date=gte.${from}&order=date.asc,source.asc,category.asc,id.asc`);
  const result = measureSeam(scores, signals);
  if (process.argv.includes('--json')) return console.log(JSON.stringify(result, null, 2));
  const { link, gate, impact, days, final } = result;
  const w = link.link_window;
  console.log(`${final ? 'FINAL LINK' : 'PREVIEW, not the final link'}: ${link.link_offset} points over ${w.n} published days, ${w.first} to ${w.last}. Nothing is written.\n`);
  for (const [source, g] of Object.entries(gate)) console.log(source, JSON.stringify(g));
  console.log('\nimpact', JSON.stringify(impact), '\n\ndate        published  v3 (range)');
  for (const d of days) console.log(`${d.date}  ${d.published}         ${d.v3} (${d.band.low} to ${d.band.high})  adzuna ${d.adzuna.v2} -> ${d.adzuna.v3}  linkedin ${d.serpapi_linkedin.v2} -> ${d.serpapi_linkedin.v3}`);
  if (final) console.log(`\nV3_LINK = ${JSON.stringify(link)}`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(() => { console.error('Seam measurement incomplete. Check the public read and dated votes.'); process.exit(3); });
}
