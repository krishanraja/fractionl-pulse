// Public demand by role, using the same two windows and observations as the
// dashboard. The published score anchors both windows even on a missing day.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { label } from '../_shared/calculation.ts';
import { publishedReading } from '../_shared/published.ts';
import { MEASUREMENT_FLAGS, isDueReading, publicationCache } from '../_shared/reading.ts';
import { ROLE_SOURCES, ROLES, roleHistoryStart, readRoleWindows } from '../_shared/role-windows.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type' };
const supabase = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '');
const unavailable = () => Response.json({ error: 'Could not verify role observations' }, {
  status: 503, headers: { ...cors, 'Cache-Control': 'no-store' },
});

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'GET') return new Response(null, { status: 405, headers: cors });
  try {
    const { data: latest, error: scoreError } = await supabase.from('fwi_scores')
      .select('*').order('date', { ascending: false }).limit(1).maybeSingle();
    if (scoreError || !publishedReading(latest)) return unavailable();

    const result = await readRoleWindows(latest.date, (start, end) => supabase.from('signals')
      .select(`date, source, category, raw_value, normalized_value, ${MEASUREMENT_FLAGS}`, { count: 'exact' })
      .eq('signal_type', 'demand')
      .in('category', Object.keys(ROLES)).in('source', ROLE_SOURCES)
      .gte('date', roleHistoryStart(latest.date)).lte('date', latest.date)
      .order('date', { ascending: false }).order('source').order('category').range(start, end));

    const fresh = isDueReading(latest.date);
    return Response.json({
      ...result,
      freshness: fresh ? 'current' : 'stale',
      overall: {
        score: latest.overall_score,
        scoreDisplay: Math.round(latest.overall_score),
        band: label(Math.round(latest.overall_score)),
        range: latest.metadata?.band ? { low: latest.metadata.band.low, high: latest.metadata.band.high } : null,
        demand: latest.demand_score,
        supply: latest.supply_score,
        culture: latest.momentum_score,
        confidence: latest.confidence,
        asOf: latest.date,
      },
      note: 'US advertised demand over seven days, alongside the dated daily FWI. Adzuna and Google Jobs can include the same posting. Referrals and agreed rates are outside this measure.',
      method: 'Average measured days within each source, then average those sources. Compare the two adjacent seven-day windows. Check sourceMixChanged and observedDays before interpreting a change. Supply is measured only at market level.',
      display: 'Levels use whole numbers. The label follows the displayed level. Change and distance from the average retain one decimal. Ties share rank.',
    }, { headers: { ...cors, 'Cache-Control': publicationCache(latest.date) } });
  } catch {
    return unavailable();
  }
});
