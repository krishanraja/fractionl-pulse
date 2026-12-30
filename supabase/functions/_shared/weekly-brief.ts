import { addDays } from './fwi-method.ts';
import { inputNames } from './input-names.ts';
import type { Interpretation } from './interpretation.ts';
import { type Carried, publicationDetails, SITE } from './publication.ts';

export const CAVEAT = 'Inputs overlap and may arrive at different times. Coverage measures input availability.';
export const METHOD_URL = SITE + '/methodology';
export const ROLE_NOTE = 'Adzuna role score versus the daily role average';

type Changes = Record<'overall' | 'demand' | 'supply' | 'culture', number | null>;
export type WeeklyBrief = {
  date: string; overall: number; demand: number; supply: number | null; culture: number; confidence: number;
  band: { low: number; high: number } | null; method: string; methodology_url: string;
  freshness: string; carried: Carried[]; citation: string; url: string; votes_cast: number | null;
  previous_date: string | null; delta: Changes;
  week: { compared_with: string | null; delta: Changes };
  movers: { date: string; skill: string; signal_type: string; change_pct: number; rank: number; note: string }[];
  movers_status: 'unavailable' | 'available' | 'empty';
  insights: Interpretation[]; insights_until: string | null; insights_generated_at: string | null;
  sources_healthy: number | null; tracked_inputs: number; source_count_note: string;
};

function plain(value: string) {
  return value.replace(/\s+/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]{}|~!#]/g, '\\$&');
}
const signed = (n: number | null) => n == null ? 'Unavailable' : n > 0 ? '+' + n : String(n);

function weekText(start: string, delta: number | null) {
  if (delta === null) return `The comparison with ${start} is unavailable.`;
  if (!delta) return `The index is unchanged since ${start}.`;
  const n = Math.abs(delta);
  return `The index ${delta > 0 ? 'rose' : 'fell'} ${n} ${n === 1 ? 'point' : 'points'} since ${start}.`;
}

export function weeklyMarkdown(brief: WeeklyBrief) {
  const { date, overall, demand, supply, culture, confidence, delta, previous_date: prior,
    movers: roles, sources_healthy: healthy, source_count_note: caveat, methodology_url: methodUrl } = brief;
  const p = { ...publicationDetails(date, overall, brief.band, confidence, brief.carried, brief.votes_cast),
    freshness: brief.freshness, citation: brief.citation, url: brief.url };
  const weekStart = addDays(date, -7);
  const weekly = brief.week.delta;
  return `# Fractional Working Index · Weekly brief

Pulse by Fractionl · ${date}${p.freshness === 'stale' ? ' · Historical reading. The next reading is overdue.' : ''}

**${p.shown} · ${p.lab}** on a scale of 0 to 100. ${p.coverage}

${weekText(weekStart, weekly.overall)} ${prior ? `The previous observation was ${prior}.` : 'A comparable previous observation is unavailable.'}

| Measure | ${date} | 7-day change | Previous observation change |
| --- | ---: | ---: | ---: |
| Overall | ${p.shown} | ${signed(weekly.overall)} | ${signed(delta.overall)} |
| Demand | ${demand} | ${signed(weekly.demand)} | ${signed(delta.demand)} |
| Supply | ${supply ?? 'Unavailable'} | ${signed(weekly.supply)} | ${signed(delta.supply)} |
| Culture | ${culture} | ${signed(weekly.culture)} | ${signed(delta.culture)} |

${supply === null ? 'Supply was unmeasured. Its weight was split between demand and culture.\n\n' : ''}${p.v2 ? 'The band shows how much the reading can vary when we resample the inputs.\n\n' : ''}## Roles on ${date}

${roles?.length ? 'Adzuna role scores relative to the daily role average. These figures compare roles on one day.\n\n' +
  roles.map(m => `- ${m.skill} ${signed(m.change_pct)}%`).join('\n') : 'No verified role comparison is available.'}
${brief.insights.length ? `
## AI interpretation

Generated ${brief.insights_generated_at}. Check the underlying readings before relying on this interpretation.

${brief.insights.map(i => `- **${plain(i.title)}** ${plain(i.body)} (${i.relatedSignals.map(id => inputNames[id] || id).join(', ')})`).join('\n')}
` : ''}
## Method and limits

${p.scope} ${caveat} ${healthy === null ? 'Current source health is unavailable for this reading.' : `Current source checks passed for ${healthy}/${p.count} inputs.`}

This private composite has no confirmed external validation. [Method and limitations](${methodUrl})

## Citation

> ${p.citation}

[Open this reading](${p.url})
`;
}
