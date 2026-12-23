// Starting collection may spend supplier credit and send mail. Vercel
// includes the configured CRON_SECRET as a bearer token on scheduled calls.
// A timestamp, user agent or scheduler header alone cannot identify a caller.
type Headers = Record<string, string | string[] | undefined>;

export function cronAllowed(headers: Headers, secret: string | undefined): boolean {
  const expected = secret?.trim();
  const header = headers.authorization;
  if (!expected || typeof header !== 'string') return false;
  const match = /^Bearer[ \t]+(\S+)$/i.exec(header.trim());
  return match?.[1] === expected;
}
