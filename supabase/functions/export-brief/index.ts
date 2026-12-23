// A weekly comparison anchored to the latest published day. Keep the prior
// observation delta for existing clients. Never relabel it as a weekly change.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { addDays, METHOD_V2_EFFECTIVE } from '../_shared/fwi-method.ts';
import { change, comparableAt, publishedReading, type PublishedRow } from '../_shared/published.ts';
import { datedMovers } from '../_shared/movers.ts';
import { currentInterpretation, interpretationBasis, withRoles } from '../_shared/interpretation.ts';
import { sourceChecks, TRACKED } from '../_shared/source-health.ts';
import { exportHeaders, publication, unavailable } from '../_shared/publication.ts';
import { CAVEAT, METHOD_URL, ROLE_NOTE, type WeeklyBrief, weeklyMarkdown } from '../_shared/weekly-brief.ts';

const supabase = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '');

function difference(current: PublishedRow, prior: PublishedRow | null) {
  // The seam links the two levels but the components changed definition.
  const pillars = prior && (current.date >= METHOD_V2_EFFECTIVE) === (prior.date >= METHOD_V2_EFFECTIVE) ? prior : null;
  return {
    overall: change(current.overall_score, prior?.overall_score),
    demand: change(current.demand_score, pillars?.demand_score),
    supply: change(current.supply_score, pillars?.supply_score),
    culture: change(current.momentum_score, pillars?.momentum_score),
  };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: exportHeaders });
  if (req.method !== 'GET') return unavailable(405);
  const format = new URL(req.url).searchParams.get('format') ?? 'markdown';
  if (format !== 'json' && format !== 'markdown') return unavailable(400);

  try {
    // The date is unique. This covers today and every possible observation
    // through the exact 30-day basis, regardless of gaps.
    const { data: rows, error } = await supabase.from('fwi_scores').select('*')
      .order('date', { ascending: false }).limit(31);
    if (error || !Array.isArray(rows)) return unavailable();
    if (!rows.length) return unavailable(404);
    const current = rows[0];
    if (!publishedReading(current) || rows.slice(1).some(r => r?.date >= current.date)) return unavailable();
    const { date, confidence, overall_score: overall, demand_score: demand, supply_score: supply, momentum_score: culture } = current;
    const [register, cache, checks] = await Promise.all([
      supabase.from('movers').select('date, skill, signal_type, change_pct')
        .eq('date', date).order('rank', { ascending: true }).limit(30),
      supabase.from('cached_insights').select('insights_json, generated_at, valid_until, context')
        .order('generated_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('data_source_health').select('source, status, last_checked, last_success')
        .eq('pipeline', 'fwi').in('source', TRACKED),
    ]);
    const now = new Date();
    const p = publication(current, now);
    function comparison(day: string) {
      const matches = rows!.filter(r => r?.date === day);
      return matches.length === 1 && comparableAt(current, matches[0], day, now) ? matches[0] : null;
    }
    const prior = rows[1] ? comparison(rows[1].date) : null;
    const weekStart = addDays(date, -7);
    const week = comparison(weekStart);
    const monthStart = addDays(date, -30);
    const month = comparison(monthStart);
    const delta = difference(current, prior);
    const weekly = difference(current, week);
    const registerRows = register.error ? null : datedMovers(register.data, date);
    const evidence = withRoles(interpretationBasis(current, month), registerRows);
    const roles = evidence && registerRows ? registerRows.slice(0, 5).map((m, i) => ({
      date, skill: m.skill, signal_type: m.type, change_pct: m.change_pct, rank: i + 1,
      note: ROLE_NOTE,
    })) : null;
    const invalidComparison = !month && rows.some(r => r?.date === monthStart);
    const note = cache.error || invalidComparison ? null : currentInterpretation(cache.data, evidence, now);
    const healthy = !p.v2 || p.freshness !== 'current' || checks.error || !Array.isArray(checks.data) || !checks.data.length
      ? null : sourceChecks(checks.data, date, now).filter(s => s.status === 'healthy').length;
    if (!p.citation) return unavailable();
    const report: WeeklyBrief = {
      date, overall, demand, supply, culture, confidence, band: p.band, method: p.method, methodology_url: METHOD_URL,
      freshness: p.freshness, carried: p.carried, citation: p.citation, url: p.url,
      previous_date: prior?.date ?? null, delta, week: { compared_with: week?.date ?? null, delta: weekly },
      movers: roles ?? [], movers_status: roles === null ? 'unavailable' : roles.length ? 'available' : 'empty',
      insights: note?.insights ?? [], insights_until: note?.valid_until ?? null,
      insights_generated_at: note?.generated_at ?? null, votes_cast: p.votes,
      sources_healthy: healthy, tracked_inputs: p.count, source_count_note: CAVEAT,
    };
    if (format === 'json') return Response.json(report, { headers: exportHeaders });
    return new Response(weeklyMarkdown(report), { headers: {
      ...exportHeaders, 'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="FWI-Brief-${date}.md"`,
    } });
  } catch {
    return unavailable();
  }
});
