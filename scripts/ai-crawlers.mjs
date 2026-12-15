// AI crawler classifier for the visit counter in middleware.ts. Pure: no
// network, no environment, no state. The table and its order follow the
// shared crawler-visit contract (the first match wins, so the specific
// "-User" and search agents are checked before the broader training bots).
// Google-Extended is a robots.txt token only and never appears in a user
// agent, so it is not counted.
//
// The counter sends counts only: host, path and bot slug. Never an IP
// address, the full user agent, a query string or a cookie.

/** [slug, case-insensitive user-agent substrings], checked in this order. */
export const AI_CRAWLERS = [
  ['oai-searchbot', ['OAI-SearchBot']],
  ['chatgpt-user', ['ChatGPT-User']],
  ['gptbot', ['GPTBot']],
  ['claude-searchbot', ['Claude-SearchBot']],
  ['claude-user', ['Claude-User']],
  ['claudebot', ['ClaudeBot']],
  ['perplexity-user', ['Perplexity-User']],
  ['perplexitybot', ['PerplexityBot']],
  ['bytespider', ['Bytespider']],
  ['applebot', ['Applebot']],
  ['meta-externalagent', ['meta-externalagent']],
  ['ccbot', ['CCBot']],
  ['deepseekbot', ['DeepSeek']],
  ['xai', ['xAI', 'Grok']],
  ['mistral', ['MistralAI-User']],
  ['duckassist', ['DuckAssistBot']],
];

const TABLE = AI_CRAWLERS.map(([slug, needles]) => [slug, needles.map((n) => n.toLowerCase())]);

/** Hosts the ingest accepts. Anything else (previews, localhost) is not sent. */
export const COUNTED_HOSTS = new Set([
  'mindmake.co', 'www.mindmake.co', 'krishraja.com', 'www.krishraja.com',
  'makeyourmindup.ai', 'www.makeyourmindup.ai', 'pulse.fractionl.ai',
  'fulltime.fm', 'www.fulltime.fm', 'legibility.io', 'www.legibility.io',
  'ctrl.mindmake.co', 'heartside.io', 'www.heartside.io',
]);

export const MAX_PATH = 300;

/** Returns the bot slug for a user agent, or null when it is not a counted AI crawler. */
export function classifyAiCrawler(userAgent) {
  if (!userAgent) return null;
  const ua = String(userAgent).toLowerCase();
  for (const [slug, needles] of TABLE) {
    if (needles.some((n) => ua.includes(n))) return slug;
  }
  return null;
}

/**
 * The visit to report, or null when there is nothing to count. Host is
 * lowercase without a port; path is the pathname only, at most 300 characters.
 */
export function crawlerVisit(requestUrl, userAgent) {
  const bot = classifyAiCrawler(userAgent);
  if (!bot) return null;
  let url;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!COUNTED_HOSTS.has(host)) return null;
  return { host, path: (url.pathname || '/').slice(0, MAX_PATH), bot };
}
