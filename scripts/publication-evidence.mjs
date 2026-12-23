// Public data only. A newer home page is not proof of an older release.
// Keep the observed publication and the date being graded distinct.
import { addDays, V2_SOURCES } from '../supabase/functions/_shared/fwi-method.ts';
import { MEASUREMENT_FLAGS, calendarDay, isDueReading } from '../supabase/functions/_shared/reading.ts';
import { MONTHLY_FIELDS } from '../supabase/functions/_shared/monthly-record.ts';
import { historicalReading, sameReading } from './reading-evidence.mjs';
import { publicRows } from './public-rows.mjs';

const inputs = Object.keys(V2_SOURCES);

export async function dailyRows(sb, due, latest, window = 62, transport = fetch) {
  const through = isDueReading(latest, new Date(), due) ? latest : due;
  const path = `signals?select=date,source,category,raw_value,normalized_value,${encodeURIComponent(MONTHLY_FIELDS)},${encodeURIComponent(MEASUREMENT_FLAGS)}&source=in.(${inputs.join(',')})&date=gte.${addDays(due, 1 - window)}&date=lte.${through}&order=date,source,category,id`;
  const rows = await publicRows(sb, path, transport);
  const first = addDays(due, 1 - window);
  if (rows.length > 20000 || rows.some(r => !calendarDay(r?.date) ||
      r.date < first || r.date > through || !inputs.includes(r?.source))) {
    throw new Error('Invalid signals response');
  }
  return rows;
}

export async function dueReading(due, current, history, sb, get) {
  const date = current?.meta?.asOf;
  if (!isDueReading(date, new Date(), due) || !Array.isArray(history)) return null;
  if (date === due) return sameReading(history, current) ? current : null;
  // A fresh arrival can follow a carried vote. Rebuilding from today's
  // signals here would rewrite the vote used for the published number.
  const rows = history.filter(row => row?.date === due);
  if (rows.length !== 1) return null;
  const query = `select=date,weights,metadata-%3Evotes,metadata-%3Emethod,${encodeURIComponent(MEASUREMENT_FLAGS)}&date=eq.${due}`;
  const { body } = await get(`${sb.url}/rest/v1/fwi_scores?${query}`);
  if (!Array.isArray(body) || body.length !== 1) return null;
  return historicalReading(rows[0], body[0], current.meta.method);
}
