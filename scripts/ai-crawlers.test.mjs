// Tests for the AI crawler classifier and the counting middleware.
// Run with `npm run test:crawlers`. No network: fetch is replaced.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AI_CRAWLERS, classifyAiCrawler, crawlerVisit } from './ai-crawlers.mjs';
import middleware, { config } from '../middleware.ts';

const UA = {
  'oai-searchbot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
  'chatgpt-user': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
  gptbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot',
  'claude-searchbot': 'Mozilla/5.0 (compatible; Claude-SearchBot/1.0; +Claude-SearchBot@anthropic.com)',
  'claude-user': 'Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)',
  claudebot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  'perplexity-user': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)',
  perplexitybot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
  bytespider: 'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)',
  applebot: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
  'meta-externalagent': 'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
  ccbot: 'CCBot/2.0 (https://commoncrawl.org/faq/)',
  deepseekbot: 'Mozilla/5.0 (compatible; DeepSeekBot/1.0)',
  xai: 'Mozilla/5.0 (compatible; GrokBot/1.0; +https://x.ai)',
  mistral: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; MistralAI-User/1.0; +https://docs.mistral.ai/robots)',
  duckassist: 'DuckAssistBot/1.2; (+http://duckduckgo.com/duckassistbot.html)',
};

test('every slug in the table is recognised from a real-shaped user agent', () => {
  assert.deepEqual(Object.keys(UA).sort(), AI_CRAWLERS.map(([s]) => s).sort());
  for (const [slug, ua] of Object.entries(UA)) assert.equal(classifyAiCrawler(ua), slug, ua);
});

test('matching is case-insensitive and the first match wins', () => {
  assert.equal(classifyAiCrawler('gptbot/1.0'), 'gptbot');
  assert.equal(classifyAiCrawler('Mozilla/5.0 (compatible; xAI-Crawler)'), 'xai');
  // A user agent naming both a search agent and a training bot counts as the search agent.
  assert.equal(classifyAiCrawler('OAI-SearchBot GPTBot'), 'oai-searchbot');
  assert.equal(classifyAiCrawler('Claude-User ClaudeBot'), 'claude-user');
  assert.equal(classifyAiCrawler('Perplexity-User PerplexityBot'), 'perplexity-user');
});

test('people, search engines and empty user agents are not counted', () => {
  for (const ua of [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'Google-Extended',
    '',
    null,
    undefined,
  ]) {
    assert.equal(classifyAiCrawler(ua), null, String(ua));
  }
});

test('a visit carries host, pathname and slug only', () => {
  const v = crawlerVisit('https://PULSE.fractionl.ai:443/answers/x?utm=1&q=secret#frag', UA.gptbot);
  assert.deepEqual(v, { host: 'pulse.fractionl.ai', path: '/answers/x', bot: 'gptbot' });
  assert.equal(crawlerVisit(`https://pulse.fractionl.ai/${'a'.repeat(400)}`, UA.gptbot).path.length, 300);
  assert.equal(crawlerVisit('https://preview-abc.vercel.app/', UA.gptbot), null);
  assert.equal(crawlerVisit('https://pulse.fractionl.ai/', 'Mozilla/5.0 (Macintosh) Version/18.0 Safari/605.1.15'), null);
  assert.equal(crawlerVisit('not a url', UA.gptbot), null);
});

test('the matcher covers public pages and Markdown copies, never assets or the API', () => {
  const m = config.matcher.join(' ');
  for (const forbidden of ['/assets', '/api', '.js', '.css', '.png', '.woff']) assert.ok(!m.includes(forbidden), forbidden);
  for (const wanted of ['/answers', '/methodology', '/changelog', 'fractional-', 'llms', '.md']) assert.ok(m.includes(wanted), wanted);
});

async function run({ token, ua = UA.claudebot, url = 'https://pulse.fractionl.ai/methodology.md?x=1', method = 'GET', fetchImpl }) {
  const calls = [];
  const waited = [];
  const realFetch = globalThis.fetch;
  const saved = { token: process.env.AEO_CRAWLER_TOKEN, url: process.env.AEO_CRAWLER_URL };
  if (token === undefined) delete process.env.AEO_CRAWLER_TOKEN;
  else process.env.AEO_CRAWLER_TOKEN = token;
  delete process.env.AEO_CRAWLER_URL;
  globalThis.fetch = fetchImpl || (async (u, init) => { calls.push({ u, init }); return new Response(null, { status: 204 }); });
  try {
    const headers = ua ? { 'user-agent': ua, cookie: 'session=abc', 'x-forwarded-for': '203.0.113.9' } : {};
    const result = middleware(new Request(url, { method, headers }), { waitUntil: (p) => waited.push(p) });
    await Promise.all(waited);
    return { result, calls, waited };
  } finally {
    globalThis.fetch = realFetch;
    if (saved.token === undefined) delete process.env.AEO_CRAWLER_TOKEN;
    else process.env.AEO_CRAWLER_TOKEN = saved.token;
    if (saved.url !== undefined) process.env.AEO_CRAWLER_URL = saved.url;
  }
}

test('without the token the middleware does nothing', async () => {
  const { result, calls, waited } = await run({ token: undefined });
  assert.equal(result, undefined);
  assert.equal(calls.length, 0);
  assert.equal(waited.length, 0);
});

test('a crawler visit is reported in the background with counts only', async () => {
  const { result, calls, waited } = await run({ token: 'test-token' });
  assert.equal(result, undefined, 'the response is never replaced');
  assert.equal(waited.length, 1, 'the report goes through waitUntil');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].u, 'https://controlcenter.krishraja.com/api/growth/crawler-visits');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-token');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body, { host: 'pulse.fractionl.ai', path: '/methodology.md', bot: 'claudebot' });
  for (const leak of ['session', '203.0.113', 'x=1', 'Mozilla']) assert.ok(!calls[0].init.body.includes(leak), leak);
});

test('people and non-GET requests are not reported', async () => {
  assert.equal((await run({ token: 't', ua: 'Mozilla/5.0 Chrome/131.0' })).calls.length, 0);
  assert.equal((await run({ token: 't', ua: null })).calls.length, 0);
  assert.equal((await run({ token: 't', method: 'POST' })).calls.length, 0);
});

test('an ingest failure is swallowed', async () => {
  const { result } = await run({ token: 't', fetchImpl: async () => { throw new Error('network down'); } });
  assert.equal(result, undefined);
  const sync = await run({ token: 't', fetchImpl: () => { throw new Error('sync throw'); } });
  assert.equal(sync.result, undefined);
});
