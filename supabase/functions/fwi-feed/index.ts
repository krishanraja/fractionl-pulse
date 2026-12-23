// Daily readings, newest first. The historical ?week address is retained
// as the permanent link for each dated observation.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { publishedReading } from '../_shared/published.ts';
import { instant, publicationCache } from '../_shared/reading.ts';
import { exportHeaders, publication, SITE, unavailable } from '../_shared/publication.ts';

const supabase = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '');

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: exportHeaders });
  if (req.method !== 'GET') return unavailable(405);
  const format = new URL(req.url).searchParams.get('format') ?? 'rss';
  if (format !== 'json' && format !== 'rss') return unavailable(400);
  try {
    const { data: rows, error } = await supabase.from('fwi_scores').select('*')
      .order('date', { ascending: false }).limit(26);
    if (error || !Array.isArray(rows)) return unavailable();
    if (!rows.length) return unavailable(404);
    const now = new Date();
    const items = rows.flatMap(r => {
      const created = instant(r?.created_at);
      if (!publishedReading(r, now) || rows.filter(x => x?.date === r.date).length !== 1) return [];
      const { date, overall_score: score, confidence, demand_score, supply_score, momentum_score } = r;
      const { shown, lab, band, scope, coverage, url, carried } = publication(r, now);
      const published = created !== null && created >= Date.parse(date) && created <= now.getTime()
        ? new Date(created).toUTCString() : null;
      const title = `FWI ${shown}, ${lab}, reading of ${date}`;
      const desc = `Pulse by Fractionl on ${date}. ${shown} out of 100 (${lab}). Demand ${demand_score}, Supply ${supply_score ?? 'unavailable'}, Culture ${momentum_score}. ${coverage} ${scope} A private composite with no confirmed external validation.`;
      return [{ date, score, band, lab, title, desc, confidence, carried, url, published }];
    });
    const day = rows[0]?.date;
    if (!items.length || items[0].date !== day || rows.slice(1).some(r => r?.date >= day)) return unavailable();
    const withheld = rows.length - items.length;
    const headers = { ...exportHeaders, 'Cache-Control': publicationCache(day, now) };
    const freshness = publication(rows[0], now).freshness;
    if (format === 'json') return Response.json({
      feed: 'Fractional Working Index', publisher: 'Fractionl', searchProvider: 'DataForSEO', freshness, withheld, items,
    }, { headers });

    const rssItems = items.map(it => `    <item>
      <title>${esc(it.title)}</title>
      <link>${esc(it.url)}</link>
      <guid isPermaLink="false">fwi-${it.date}</guid>${it.published ? `\n      <pubDate>${it.published}</pubDate>` : ''}
      <description>${esc(it.desc)}</description>
    </item>`).join('\n');
    const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Fractional Working Index (FWI) by Fractionl</title>
    <link>${SITE}</link>
    <description>Daily readings of a private index of fractional leadership demand, supply and culture. Latest reading ${day}.${freshness === 'stale' ? ' The next reading is overdue.' : ''}${withheld ? ` Older readings withheld for verification (${withheld}).` : ''}</description>
    <language>en-us</language>
    <lastBuildDate>${now.toUTCString()}</lastBuildDate>
${rssItems}
  </channel>
</rss>`;
    return new Response(rss, { headers: { ...headers, 'Content-Type': 'application/rss+xml; charset=utf-8' } });
  } catch {
    return unavailable();
  }
});
