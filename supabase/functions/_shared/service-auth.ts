// Who may run the pipeline functions: the service role, nobody else.
//
// `verify_jwt = true` in supabase/config.toml only proves the token was signed
// by this project. The public anon token shipped in the website is one of
// those, so it was enough to start a paid collection, write a chosen date or
// send an alert email. The gateway has already checked the signature by the
// time a function runs; this reads the token's role claim and refuses every
// role but service_role.
//
// The role is read from the token rather than comparing the token with
// SUPABASE_SERVICE_ROLE_KEY: a project can hold more than one valid
// service-role token, and that comparison returned 403 to every daily cron
// call from 2026-08-10 to 2026-08-29. The exact key is still accepted, because
// a key in the newer non-JWT format carries no role to read.
//
// Safe only behind verify_jwt = true. service-auth.test.ts fails if a function
// uses this guard without it, or has it without using this guard.

const bearer = (authorization: string | null | undefined): string =>
  (authorization || '').replace(/^Bearer\s+/i, '').trim();

export function tokenRole(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replaceAll('-', '+').replaceAll('_', '/');
    const claims = JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '=')));
    return typeof claims?.role === 'string' ? claims.role : null;
  } catch {
    return null;
  }
}

export function isServiceCaller(authorization: string | null | undefined, serviceKey = ''): boolean {
  const token = bearer(authorization);
  if (!token) return false;
  return (serviceKey !== '' && token === serviceKey) || tokenRole(token) === 'service_role';
}

/** A 403 for any caller that is not the service role, or null to carry on. */
export function refuseUnlessService(req: Request, serviceKey: string, headers: Record<string, string> = {}): Response | null {
  const authorization = req.headers.get('Authorization');
  if (isServiceCaller(authorization, serviceKey)) return null;
  // The role is not a secret and names the wrong key in the log; the token never appears.
  console.warn(`[Auth] refused: caller role is ${tokenRole(bearer(authorization)) ?? 'unknown'}, service_role is required`);
  return new Response(JSON.stringify({ error: 'service_role_required' }), {
    status: 403, headers: { ...headers, 'Content-Type': 'application/json' },
  });
}
