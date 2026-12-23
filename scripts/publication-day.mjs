// The day whose reading is due, in UTC.
//
// The daily reading is built by the 06:00 ingest and the 06:40 rebuild, with a
// backstop at 08:00 and 08:40, so day D is due from 09:00 UTC on D. GitHub runs
// scheduled workflows late, sometimes by most of a day: the 09:15 publication
// check ran at 01:06, 00:47 and 04:16 UTC on 13, 14 and 16 December 2026,
// before that day's ingest, and scored and recorded a day that had not been
// published yet ("1: missing: 2026-12-16"). A run before the cutoff judges the
// day before instead, which is the last day that can honestly be judged.
import { publicationDay, PUBLICATION_CUTOFF_UTC_HOUR } from '../supabase/functions/_shared/reading.ts';
export { publicationDay, PUBLICATION_CUTOFF_UTC_HOUR };

export function requireDueDay(day) {
  if (day !== publicationDay()) throw new Error('Publication day changed. Recheck the day now due.');
}
