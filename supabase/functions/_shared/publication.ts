import { label } from './calculation.ts';
import { METHOD_V2_EFFECTIVE, methodId } from './fwi-method.ts';
import { calendarDay, fraction, indexValue, isDueReading, validBand } from './reading.ts';
import { TRACKED, VOTERS } from './source-health.ts';
import { inputNames } from './input-names.ts';
import type { PublishedRow } from './published.ts';

export const SITE = 'https://pulse.fractionl.ai';

type Range = { low: number; high: number };
export function citationText(asOf: string, overall: number, range: Range | null | undefined, confidence: number, now: Date,
  options?: { estimated: boolean }) {
  if (!calendarDay(asOf) || asOf > now.toISOString().slice(0, 10) || !indexValue(overall) || !fraction(confidence)) return null;
  const modern = asOf >= METHOD_V2_EFFECTIVE;
  if (modern && !validBand(overall, range)) return null;
  const printed = modern ? `${overall} (band ${range!.low} to ${range!.high})` : overall.toFixed(1);
  const when = new Date(asOf).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  const qualifier = isDueReading(asOf, now) ? '' : 'Historical reading. ';
  const restatement = options?.estimated ? 'Restated reading with simulated supply. ' : '';
  const url = `${SITE}/?week=${asOf}`;
  return `${qualifier}Fractional Working Index (FWI), Pulse by Fractionl. ${printed}, ${label(overall)}, as of ${when}. Data coverage ${Math.round(confidence * 100)}%. ${restatement}${url}`;
}

// Call only after publishedReading. Project fields explicitly, even for
// nested metadata. Do not expose collector diagnostics or model prompts.
export function publication(row: PublishedRow, now: Date) {
  const { date, overall_score: score, metadata, confidence } = row;
  const v2 = date >= METHOD_V2_EFFECTIVE;
  const band = v2 && metadata?.band ? { low: metadata.band.low, high: metadata.band.high } : null;
  const carried = v2 ? (metadata?.votes ?? []).filter(v => v.carried)
    .map(({ source, as_of }) => ({ source, name: inputNames[source], as_of })) : [];
  const details = publicationDetails(date, score, band, confidence, carried, v2 ? metadata!.votes!.length : null);
  return {
    band, carried, ...details,
    url: `${SITE}/?week=${date}`,
    freshness: isDueReading(date, now) ? 'current' : 'stale',
    citation: citationText(date, score, band, confidence, now),
  };
}

export type Carried = { name: string; source: string; as_of: string };

// The JSON brief contains enough evidence to reproduce the same Markdown
// in the agent adapter without fetching or trusting a second document.
export function publicationDetails(
  date: string, score: number, band: Range | null, confidence: number, carried: Carried[], votes: number | null,
) {
  const v2 = votes !== null;
  const held = carried.map(v => `${v.name} from ${v.as_of}`).join(', ');
  const coverage = `Weighted data coverage ${Math.round(confidence * 100)}%.${held ? ' Carried forward ' + held + '.' : ''}`;
  const count = v2 ? TRACKED.length : 20;
  const method = v2 ? methodId(date) : 'fwi-v1';
  const scope = v2
    ? `${count} tracked inputs. ${VOTERS.length} can enter the index and ${count - VOTERS.length} provide context. ${votes} contributed to this reading.`
    : 'The earlier method tracked 20 inputs with mixed availability. It published no band.';
  const shown = band ? `${score} (${band.low} to ${band.high})` : score.toFixed(1);
  return { coverage, scope, method, count, v2, shown, votes, lab: label(score) };
}

export const exportHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Cache-Control': 'no-store',
};
export function unavailable(status = 503) {
  return Response.json({
    error: status === 404 ? 'No readings available' : status === 405 ? 'Use GET' :
      status === 400 ? 'Unsupported format' : 'The latest reading could not be verified',
  }, { status, headers: { ...exportHeaders, Allow: 'GET, OPTIONS' } });
}
