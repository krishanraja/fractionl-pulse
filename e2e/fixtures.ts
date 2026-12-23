// Browser-only data. This clock and every API response are synthetic.
// No request can reach a supplier, database, analytics or authentication host.
import type { Page } from '@playwright/test';
import { reading } from '../scripts/fixtures/reading.mjs';
import { commentary, register } from '../scripts/fixtures/interpretation.mjs';
import { TRACKED } from '../supabase/functions/_shared/source-health.ts';
import { ROLES, ROLE_SOURCES } from '../supabase/functions/_shared/role-windows.ts';
import { interpretationBasis, sameBasis } from '../supabase/functions/_shared/interpretation.ts';
import { measuredFact } from '../supabase/functions/_shared/verdict.ts';
import { addDays } from '../supabase/functions/_shared/fwi-method.ts';

export const today = '2026-12-22';
const day = (n: number) => addDays(today, -n);

export async function installFixtures(page: Page) {
  const state = {
    scores: Array.from({length: 31}, (_, n) => reading(day(n), {
      shift: n === 30 ? -1 : -Math.round(Math.sin(n * 0.84) * 2),
    })),
    roleCap: 1000, roleLostCount: false,
    signals: Array.from({length: 14}, (_, n) => Object.keys(ROLES).flatMap((category, i) =>
      ROLE_SOURCES.map(source => ({
        date: day(n), source, category,
        raw_value: source === 'adzuna' ? 100 - i * 8 : 10 - i,
        normalized_value: (n < 7 ? 77 : 70) - i * 5,
      }))
    )).flat(),
    health: TRACKED.map(source => {
      const late = source === 'trial_trends';
      return {
        source, status: late ? 'degraded' : 'healthy',
        last_checked: `${today}T06:00:00Z`,
        last_success: `${day(late ? 2 : 0)}T06:00:00Z`,
      };
    }),
    failRead: false, pauseRead: null as Promise<void> | null, interrupt: false, calls: [] as string[],
    conflict: false, pauseAnswer: null as Promise<void> | null,
    asks: [] as { situation:string; role:string|null }[],
  };
  await page.clock.setFixedTime(new Date(today + 'T12:00:00Z'));
  await page.routeWebSocket('**/*', socket => socket.onMessage(() => {}));
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    const key = url.pathname.split('/').at(-1)!;
    const headers = {'Access-Control-Allow-Origin': '*'};
    const reply = (json: unknown, status = 200) => route.fulfill({ status, headers, json });
    if (url.pathname.startsWith('/rest/v1/')) {
      state.calls.push(key);
      if (key === 'fwi_scores') {
        await state.pauseRead;
        if (state.failRead) return reply({message:'Unavailable'},503);
        const end = url.searchParams.get('date')?.replace(/^lte\./,'') || today;
        return reply(state.scores.filter(row => row.date <= end).slice(0,Number(url.searchParams.get('limit')||31)));
      }
      if (key === 'data_source_health') return reply(state.health);
      if (key === 'signals') {
        const start = Number(url.searchParams.get('offset') ?? 0);
        const rows = state.signals.slice(start, start + state.roleCap);
        const range = rows.length ? `${start}-${start + rows.length - 1}/${state.signals.length}` : '*/0';
        const rangeHeaders = state.roleLostCount && start ? headers : {
          ...headers, 'Access-Control-Expose-Headers':'Content-Range', 'Content-Range':range,
        };
        return route.fulfill({status: state.signals.length > rows.length ? 206 : 200, headers:rangeHeaders, json:rows});
      }
      if (key === 'movers') return reply(register);
      if (key === 'cached_insights') return reply([commentary()]);
      return reply([]);
    }
    if (key === 'fwi-verdict') {
      state.calls.push(key);
      const {role, situation, basis} = request.postDataJSON();
      state.asks.push({role, situation});
      const current = interpretationBasis(state.scores[0], state.scores[30] ?? null);
      if (!current || state.conflict || !sameBasis(basis, current)) return reply({message:'Reading changed'},409);
      await state.pauseAnswer;
      const line = (s:string) => 'data: ' + JSON.stringify(s) + '\n\n';
      const body = line('FACT: ' + measuredFact({...current, roles:commentary().context.roles},role) + '\n') +
        line('INTERPRETATION: Your pipeline may differ from the US picture.\nACTION: Check pending proposals before changing your terms.') +
        (state.interrupt ? '' : 'data: [DONE]\n\n');
      return route.fulfill({headers,contentType:'text/event-stream', body});
    }
    if (key === 'emit-event') return reply({ok:true});
    if (url.hostname === '127.0.0.1' && request.method() === 'GET') return route.continue();
    return route.abort();
  });
  return state;
}
