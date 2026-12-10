// Which publication day a daily check is judging.
//
// The check is scheduled for 09:15 UTC, after the 06:00 ingest and the 08:00
// backstop. GitHub starts scheduled runs late, sometimes by many hours: the
// 2026-12-09 run started at 00:00 UTC on 2026-12-10 and judged a day whose
// ingest had not run (issue #106); the 2026-12-01 run started on 2026-12-02.
// A run that starts before 09:00 UTC is therefore the previous day's run.
export const CUTOFF_UTC_HOUR = 9;

export function checkDay(now = new Date()) {
  const d = new Date(now.getTime());
  if (d.getUTCHours() < CUTOFF_UTC_HOUR) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
