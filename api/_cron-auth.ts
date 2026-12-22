// Who may start a Vercel cron route.
//
// When CRON_SECRET is set for the project, Vercel sends it as the bearer token
// on every scheduled call, so it is required. The x-vercel-cron header proves
// nothing on its own: any caller can send it, and a call just after 00:00 UTC
// would collect the day early and make the real 06:00 run skip.
//
// With no CRON_SECRET the header is still accepted, because refusing it would
// stop the daily ingest, but only inside the hour the job is scheduled for.
// ingest-signals collects once a day, so a call in that hour changes nothing.
type Headers = Record<string, string | string[] | undefined>;

export function cronAllowed(headers: Headers, secret: string | undefined, scheduledHourUtc: number | null, now: Date = new Date()): boolean {
  const expected = (secret || '').trim();
  const got = String(headers['authorization'] ?? '').replace(/^Bearer\s*/i, '').trim();
  if (expected) return got === expected;
  return scheduledHourUtc !== null && !!headers['x-vercel-cron'] && now.getUTCHours() === scheduledHourUtc;
}
