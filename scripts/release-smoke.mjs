import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { mcpRequest } from './mcp-request.mjs';
import { assertDiscovery } from './agent-discovery.mjs';
import { currentSnapshot } from '../supabase/functions/_shared/public-reading.ts';
import { roleSnapshot } from '../supabase/functions/_shared/public-roles.ts';
import { citingDay, sameReading } from './reading-evidence.mjs';
import { citationIssues } from './surface-evidence.mjs';
import { ROLES } from '../supabase/functions/_shared/role-windows.ts';
import { checkedAdvice, readAnswerStream } from '../supabase/functions/_shared/verdict.ts';

// Keep live endpoints out of the local rehearsal. The caller must supply
// both the transport and the two origins, including for nested checks.
export async function releaseChecks({ fetch, functions: FUNCTIONS, site: SITE, skipSite: SKIP_SITE = false, skipMetered = false, log = console }) {
  const results = [];
  let current;

  async function check(name, run) {
    const started = Math.round(performance.now());
    try {
      await run();
      results.push({ name, ok: true, ms: Math.round(performance.now()) - started });
      log.log(`PASS ${name} (${Math.round(performance.now()) - started}ms)`);
    } catch (error) {
      results.push({ name, ok: false, ms: Math.round(performance.now()) - started, error: error instanceof Error ? error.message : String(error) });
      log.error(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function json(url, init) {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
    const text = await response.text();
    let body;
    try { body = JSON.parse(text); } catch { body = null; }
    return { response, text, body };
  }

  await check('public current index contract', async () => {
    const { response, body } = await json(`${FUNCTIONS}/fwi-api/current`);
    assert.equal(response.status, 200);
    assert.equal(typeof body?.score?.overall, 'number');
    assert.equal(body.meta.freshness, 'current');
    assert.ok(body.meta.fullCitation && body.meta.citationUrl && citingDay(body), 'Missing or inconsistent dated citation');
    assert.ok(currentSnapshot(body), 'The current reading is unsupported or outside the release window');
    assert.equal(response.headers.get('x-fwi-score'), String(body.score.overall));
    assert.ok(body.meta.dataCompleteness >= 0 && body.meta.dataCompleteness <= 1);
    assert.ok(Object.hasOwn(body.score, 'delta30dComparedWith'));
    assert.match(body.meta.dataCompletenessNote, /not all statistically independent/i);
    assert.match(body.signals.demand.leadingIndicator, /not been validated/i);
    current = body;
  });

  await check('mixed-frequency history exposes provenance', async () => {
    const { response, body } = await json(`${FUNCTIONS}/fwi-api/history?months=12`);
    assert.equal(response.status, 200);
    assert.ok(Array.isArray(body?.history) && body.history.length > 0);
    assert.ok(body.history.every((row) => Object.hasOwn(row, 'dataQuality')));
    if (current) assert.ok(sameReading(body.history, current), 'History disagrees with the current reading');
  });

  await check('six-role demand contract', async () => {
    const { response, body, text } = await json(`${FUNCTIONS}/fwi-roles`);
    assert.equal(response.status, 200);
    assert.equal(body?.roles?.length, 6);
    const roles = roleSnapshot(body, new Date(), currentSnapshot(current));
    assert.ok(roles, 'Invalid roles or observation windows');
    if (current) assert.ok(roles.overall, 'Role and market snapshots disagree');
    assert.doesNotMatch(text, /predicts fractional demand|leading indicator of demand/i);
    assert.match(body.note, /US advertised demand over seven days/i);
    assert.match(body.note, /Adzuna and Google Jobs can include the same posting/i);
    assert.match(body.note, /Referrals and agreed rates are outside this measure/i);
    assert.match(body.method, /Supply is measured only at market level/i);
  });

  await check('brief count and methodology contract', async () => {
    const { response, body, text } = await json(`${FUNCTIONS}/export-brief?format=json`);
    assert.equal(response.status, 200);
    // 20 tracked inputs until the 2026-10-26 seam, 14 from it (10 in the
    // composite, 4 context). The hard-coded 21 here went stale on 2026-09-21.
    assert.equal(body?.tracked_inputs, body?.date >= '2026-10-26' ? 14 : 20);
    assert.ok(Number.isInteger(body.sources_healthy) && body.sources_healthy >= 0 && body.sources_healthy <= body.tracked_inputs);
    if (current) {
      assert.equal(body.date, current.meta.asOf);
      assert.equal(body.overall, current.score.overall);
      assert.equal(body.confidence, current.meta.dataCompleteness);
      assert.equal(body.url, current.meta.citationUrl);
      assert.equal(body.citation, current.meta.fullCitation);
    }
    assert.doesNotMatch(text, /People Data Labs|NY Times|\bPDL\b|\bNYT\b/i);
  });

  await check('public FWI feed', async () => {
    const { response, body } = await json(`${FUNCTIONS}/fwi-feed?format=json`);
    assert.equal(response.status, 200);
    assert.ok(Array.isArray(body?.items) && body.items.length > 0);
    const top = body.items[0];
    if (current) {
      assert.equal(top.date, current.meta.asOf);
      assert.equal(top.score, current.score.overall);
      assert.equal(top.confidence, current.meta.dataCompleteness);
      assert.equal(top.lab, current.score.label);
      assert.equal(top.url, current.meta.citationUrl);
      assert.equal(top.band?.low, current.score.band?.low);
      assert.equal(top.band?.high, current.score.band?.high);
    }
    if (top.date >= '2026-10-26') assert.ok(top.band && top.title.includes(`${top.score} (${top.band.low} to ${top.band.high})`), `feed item lacks its band: ${top.title}`);
  });

  await check('pipeline trigger rejects anonymous callers', async () => {
    const { response } = await json(`${FUNCTIONS}/fwi-api/trigger`, { method: 'POST' });
    assert.equal(response.status, 401);
  });

  await check('insight generator rejects anonymous callers', async () => {
    const response = await fetch(`${FUNCTIONS}/generate-pulse-insights`, { method: 'POST', signal: AbortSignal.timeout(30000) });
    assert.ok([401, 403].includes(response.status));
  });

  await check('MCP descriptor and four tools', async () => {
    const { response, body } = await json(`${FUNCTIONS}/mcp`);
    assert.equal(response.status, 200);
    assert.equal(body.protocolVersion, '2026-07-28');
    assert.deepEqual(body.tools, ['get_fractional_working_index', 'get_fwi_weekly_brief', 'get_content_radar', 'get_content_brief']);
  });

  await check('MCP legacy initialize', async () => {
    const { response, body } = await json(`${FUNCTIONS}/mcp`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'pulse-release-smoke', version: '1' } } }),
    });
    assert.equal(response.status, 200);
    assert.equal(body?.result?.protocolVersion, '2024-11-05');
  });

  await check('MCP current discovery', async () => {
    const { response, body } = await json(`${FUNCTIONS}/mcp`, mcpRequest(2, 'server/discover'));
    assert.equal(response.status, 200);
    assert.equal(body?.result?.resultType, 'complete');
    assert.ok(body.result.supportedVersions.includes('2026-07-28'));
  });

  await check('MCP current tool call', async () => {
    const { response, body } = await json(`${FUNCTIONS}/mcp`, mcpRequest(3, 'tools/call', {
      name: 'get_fractional_working_index', arguments: {},
    }));
    assert.equal(response.status, 200);
    assert.equal(body?.result?.resultType, 'complete');
    assert.equal(body.result.isError, undefined);
    const viaTool = JSON.parse(body.result.content?.[0]?.text || 'null');
    assert.ok(currentSnapshot(viaTool) && citingDay(viaTool), 'MCP did not return a verifiable current reading');
    if (current) {
      assert.equal(viaTool.meta.citationUrl, current.meta.citationUrl);
      assert.equal(viaTool.meta.fullCitation, current.meta.fullCitation);
    }
  });

  await check('MCP input validation stays inside tool result', async () => {
    const { response, body } = await json(`${FUNCTIONS}/mcp`, mcpRequest(4, 'tools/call', {
      name: 'get_fractional_working_index', arguments: { months: 13 },
    }));
    assert.equal(response.status, 200);
    assert.equal(body?.result?.isError, true);
  });

  await check('MCP rejects routing mismatch and browser origin abuse', async () => {
    const request = mcpRequest(5, 'tools/list');
    request.headers['mcp-method'] = 'tools/list-wrong';
    const mismatch = await json(`${FUNCTIONS}/mcp`, request);
    assert.equal(mismatch.response.status, 400);
    assert.equal(mismatch.body.error.code, -32020);
    const forbidden = await fetch(`${FUNCTIONS}/mcp`, { headers: { origin: 'https://attacker.invalid' }, signal: AbortSignal.timeout(30000) });
    assert.equal(forbidden.status, 403);
  });

  await check('Ask Pulse origin and validation boundaries', async () => {
    const allowed = await fetch(`${FUNCTIONS}/fwi-verdict`, { method: 'OPTIONS', headers: { origin: SITE }, signal: AbortSignal.timeout(30000) });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('access-control-allow-origin'), SITE);
    const missing = await fetch(`${FUNCTIONS}/fwi-verdict`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(30000) });
    assert.equal(missing.status, 403);
    const forbidden = await fetch(`${FUNCTIONS}/fwi-verdict`, { method: 'POST', headers: { origin: 'https://attacker.invalid', 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(30000) });
    assert.equal(forbidden.status, 403);
    const invalid = await fetch(`${FUNCTIONS}/fwi-verdict`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: '{', signal: AbortSignal.timeout(30000) });
    assert.equal(invalid.status, 400);
  });

  if (!skipMetered) await check('Ask Pulse streams an evidence-bounded answer', async () => {
    assert.ok(current, 'No verified reading. Skipping the metered question.');
    const currentDate = current.meta.asOf, currentOverall = current.score.overall;
    // An incomplete reply may already have been charged. Do not resubmit.
    const response = await fetch(`${FUNCTIONS}/fwi-verdict`, {
      method: 'POST',
      headers: { origin: SITE, 'content-type': 'application/json' },
      body: JSON.stringify({ situation: 'Fractional CMO in the US. What market evidence should inform a rate review?' }),
      signal: AbortSignal.timeout(45000),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type')?.startsWith('text/event-stream'), true);
    assert.equal(response.headers.get('x-ratelimit-limit'), '12');
    const last = await readAnswerStream(response.body);
    assert.ok(last.startsWith(`FACT: On ${currentDate} the US-focused FWI was ${currentOverall} (`), 'Ask used a different reading');
    assert.ok(checkedAdvice(last.slice(last.indexOf('\n'))), 'Invalid response after the measured fact');
    assert.doesNotMatch(last, /real-time|backtested|predictive accuracy/i);
    const escapedOverall = String(currentOverall).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.doesNotMatch(
      last,
      new RegExp(`Fractional CMO (?:demand|score)[^\\n]{0,40}\\b${escapedOverall}\\b`, 'i'),
      'Ask Pulse must not relabel the market-wide FWI as a CMO demand score',
    );
  });

  if (!SKIP_SITE) {
    await check('dated link reopens the current reading', async () => {
      assert.ok(current, 'No current reading to cite');
      assert.deepEqual(await citationIssues(current, null, fetch, new URL(SITE).origin), []);
    });

    await check('public site routes and discovery files', async () => {
      for (const path of ['/', '/login', '/pricing', '/terms', '/privacy', '/fractional-cmo', '/sitemap.xml']) {
        const response = await fetch(`${SITE}${path}`, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
        assert.equal(response.status, 200, `${path} returned ${response.status}`);
      }
    });

    await check('anonymous OpenAPI discovery', async () => {
      // Fixed paths only. Do not follow links in a downloaded manifest or
      // compile schemas from a remote response.
      const read = async path => {
        const { response, body, text } = await json(SITE + path, { redirect: 'error' });
        assert.equal(response.status, 200, path + ' unavailable');
        if (path === '/llms.txt') return text;
        assert.match(response.headers.get('content-type') ?? '', /^application\/json(?:;|$)/i);
        assert.ok(body && typeof body === 'object', path + ' must return JSON');
        return body;
      };
      const [manifest, truth, map, spec] = await Promise.all(
        ['/.well-known/ai-plugin.json', '/product-truth.json', '/llms.txt', '/openapi.json'].map(read),
      );
      assertDiscovery({ manifest, truth, map, spec });
      const expected = JSON.parse(readFileSync(new URL('../public/openapi.json', import.meta.url)));
      assert.ok(isDeepStrictEqual(spec, expected), 'Served description differs from this release');
    });

    // Every unknown path answers 200 with the app shell, so a 200 proves nothing:
    // until 2026-10-23 /methodology and /changelog "worked" that way while no page
    // existed. Check each standing page serves its own title.
    await check('standing pages serve their own content', async () => {
      for (const [path, title] of [['/methodology', /How the Fractional Working Index is made/], ['/changelog', /Fractional Working Index changelog/]]) {
        const page = await (await fetch(`${SITE}${path}`, { signal: AbortSignal.timeout(30000) })).text();
        assert.match(page.match(/<title>([^<]*)<\/title>/)?.[1] ?? '', title, `${path} served another page`);
        assert.match(page, /hello@krishraja\.com/, `${path} has no corrections address`);
        // fractionl.ai stopped receiving mail on 2026-10-23 (Workspace shut down).
        assert.doesNotMatch(page, /(data|research|krish)@fractionl\.ai/, `${path} still points readers at a dead fractionl.ai mailbox`);
      }
      const truth = await (await fetch(`${SITE}/product-truth.json`, { signal: AbortSignal.timeout(30000) })).text();
      assert.doesNotMatch(truth.replace(/10\.7 published|quote 10\.7/g, ''), /10\.7 effective/, 'the corrected 10.7 claim is back');
    });

    await check('site metadata and static role truth', async () => {
      const home = await (await fetch(`${SITE}/`, { signal: AbortSignal.timeout(30000) })).text();
      assert.match(home, /Fractional Working Index/i);
      assert.doesNotMatch(home, /fractionl\.com|21 independent/i);
      for (const [id, name] of Object.entries(ROLES)) {
        const role = await (await fetch(`${SITE}/fractional-${id}`, { signal: AbortSignal.timeout(30000) })).text();
        const main = role.match(/<main\b[^>]*>([\s\S]+?)<\/main>/i)?.[1] ?? '';
        assert.ok(main.includes(`<h1>${name} demand index</h1>`), `Missing ${id} page`);
        assert.match(main, /both sources can include the same job|the same job may appear in both sources/i, `Undisclosed overlap on ${id}`);
        assert.doesNotMatch(role, /Pro at \$39|fractionl\.com|rising weeks are when outreach lands/i, `Obsolete claim on ${id}`);
      }
      const truth = await (await fetch(`${SITE}/product-truth.json`, { signal: AbortSignal.timeout(30000) })).text();
      assert.doesNotMatch(truth, /UK-secondary|United Kingdom secondary/i);
    });
  }

  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const skipMetered = process.argv.includes('--skip-metered');
  console.warn(skipMetered
    ? 'Live release check. Skipping the metered Ask question.'
    : 'Live release check. Includes one metered Ask request. Use npm run smoke:local for a rehearsal.');
  const FUNCTIONS = 'https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1';
  const SITE = process.env.PULSE_URL || 'https://pulse.fractionl.ai';
  const SKIP_SITE = process.env.SKIP_SITE === '1' || process.argv.includes('--skip-site');
  const results = await releaseChecks({ fetch, functions: FUNCTIONS, site: SITE, skipSite: SKIP_SITE, skipMetered });
  const failed = results.filter(result => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} release smoke checks passed for ${SITE}`);
  if (failed.length) process.exitCode = 1;
}
