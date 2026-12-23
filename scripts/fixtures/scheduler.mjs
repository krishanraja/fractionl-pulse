// Join the real Vercel and Edge handlers to the in-process database. All
// network boundaries, including the model and mail provider, terminate here.
import { registerHooks } from 'node:module';
import { origin, today } from './edge.mjs';

const table = 'pipeline_runs';
const request = { headers: { authorization:'Bearer fixture' } };
const reply = { status: code => ({ json: body => ({ code, body }) }) };

export async function scheduler(t, { edge, ingest, interpret, read, put, loseFirst = false, failMail = false, failCommentary = false }) {
  Object.assign(process.env, {
    CRON_SECRET:'fixture', SUPABASE_URL:origin, SUPABASE_SERVICE_ROLE_KEY:'test-service',
    MIN_HEALTHY_SOURCES_V2:'10', COMPLETENESS_ALERT_THRESHOLD:'0.75',
  });
  const hooks = registerHooks({
    resolve(spec, ctx, next) { return next(spec.startsWith('.') ? spec.replace(/\.js$/, '.ts') : spec,ctx); },
  });
  const { default: run } = await import('../../api/cron/daily-ingest.ts');
  const { default: health } = await import('../../api/health.ts');
  hooks.deregister();

  const calls = { model:0, mail:0, responses:[] };
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'api.openai.com') {
      calls.model++;
      const insights = ['summary','opportunity','trend','recommendation'].map(type => ({
        type, title:'Simulated note', body:'Held for local verification.', relatedSignals:['adzuna'],
      }));
      return Response.json({ choices:[{ finish_reason:'stop', message:{ content:JSON.stringify({insights}) } }] });
    }
    if (url.origin !== origin) return edge.fetch(input, options);
    const name = url.pathname.split('/').at(-1);
    if (name === 'ingest-signals' || name === 'generate-pulse-insights') {
      if (failCommentary && name === 'generate-pulse-insights') return new Response(null,{status:503});
      const handler = name === 'ingest-signals' ? ingest : interpret;
      const result = await handler(url.search, null, options.headers);
      calls.responses.push({ name, code:result.code, resumed:!!result.body.resumed, skipped:!!result.body.skipped });
      if (loseFirst && calls.responses.length === 1) throw new Error('Simulated lost reply after commit');
      return Response.json(result.body,{status:result.code});
    }
    if (name === 'send-pipeline-alert') {
      calls.mail++;
      return failMail ? new Response(null,{status:503}) :
        Response.json({ok:true,from:'test',id:'fixture-acknowledgement'});
    }
    if (name === table) {
      if (options.body) {
        await put(table, JSON.parse(options.body));
        return new Response(null,{status:201});
      }
      const rows = await read(`select * from pipeline_runs where source in
        ('ingest-signals','daily-cron','daily-interpretation','pipeline-alert')
        and status<>'skipped' and started_at >= '${today}' order by started_at desc, id desc`);
      return Response.json(rows,{headers:{ 'content-range':rows.length ? `0-${rows.length-1}/${rows.length}` : '*/0' }});
    }
    if (name === 'data_source_health') return Response.json(await read("select * from data_source_health where pipeline='fwi'"));
    if (name === 'fwi_scores') return Response.json((await read('select to_jsonb(s) as score from fwi_scores s order by s.date desc limit 2')).map(r=>r.score));
    return edge.fetch(input, options);
  });
  return { calls, run:() => run(request,reply), check:() => health({},reply) };
}
