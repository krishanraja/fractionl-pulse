// Run the actual Deno entry point in an isolated Node test process. Only the
// HTTP server, service client, clock and network are synthetic. No .env reads.
import { registerHooks } from 'node:module';
import { after } from 'node:test';

export const today = '2026-12-22';
export const origin = 'https://pulse-fixture.invalid';

function client(answer) {
  return {
    rpc(name, data) { return answer({ table: name, op: 'rpc', data, filters: [] }); },
    from(table) {
      const request = { table, op: 'read', filters: [] };
      const query = new Proxy({}, {
        get(_, key) {
          if (key === 'then') return (ok, fail) => Promise.resolve().then(() => answer(request)).then(ok, fail);
          return (...args) => {
            if (['insert', 'upsert', 'update', 'delete'].includes(key)) {
              Object.assign(request, { op: key, data: args[0], options: args[1] });
            } else {
              request.filters.push([key, ...args]);
            }
            return query;
          };
        },
      });
      return query;
    },
  };
}

export function edgeFixture(answer, env = {}) {
  const state = { now: Date.parse(today + 'T05:00:00.000Z') };
  const previous = { Date, fetch, Deno: globalThis.Deno };
  globalThis.Date = class extends previous.Date {
    constructor(...args) { super(...(args.length ? args : [state.now])); }
    static now() { return state.now; }
  };
  globalThis.fetch = (...args) => {
    if (!state.fetch) throw new Error('Network disabled in Edge tests');
    return state.fetch(...args);
  };
  const config = { SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: 'test-service', ...env };
  globalThis.Deno = { env: { get: key => config[key] } };
  globalThis.fixtureClient = client(answer);
  const hooks = registerHooks({
    resolve(spec, context, next) {
      if (spec.startsWith('https://deno.land/')) {
        return { shortCircuit: true, url: 'data:text/javascript,export const serve=fn=>globalThis.fixtureHandler=fn' };
      }
      if (spec.startsWith('https://esm.sh/@supabase/supabase-js')) {
        return { shortCircuit: true, url: 'data:text/javascript,export const createClient=()=>globalThis.fixtureClient' };
      }
      return next(spec, context);
    },
  });
  after(() => {
    hooks.deregister();
    Object.assign(globalThis, previous);
    delete globalThis.fixtureClient;
    delete globalThis.fixtureHandler;
  });
  state.load = async name => {
    await import(`../../supabase/functions/${name}/index.ts`);
    const handle = globalThis.fixtureHandler;
    return async (search = '', body, headers = { Authorization: 'Bearer test-service' }) => {
      const response = await handle(new Request(`${origin}/functions/v1/${name}${search}`, {
        method: 'POST', headers, body: body && JSON.stringify(body),
      }));
      return { code: response.status, body: await response.json() };
    };
  };
  return state;
}
