import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { readPolicy, readSignal } from '@/lib/readPolicy';
import { onDataChange } from '@/lib/realtime';
import { dashboardReading } from '@/lib/dashboard';
import { datedMovers } from '../../supabase/functions/_shared/movers.ts';
import { isDueReading, publicationDay, PUBLICATION_CUTOFF_UTC_HOUR } from '../../supabase/functions/_shared/reading.ts';

async function fetchFWIData(signal: AbortSignal, target: string | null) {
  if (target === '') return null;
  // One row per day. Thirty-one rows cover the exact lookback even if
  // some dates are missing. The seven-day chart uses a subset of this read.
  const request = supabase.from('fwi_scores')
    .select('date, overall_score, demand_score, supply_score, momentum_score, weights, confidence, metadata');
  if (target) request.lte('date', target);
  const { data, error } = await request
    .order('date', { ascending: false })
    .limit(31)
    .abortSignal(readSignal(signal)).retry(false);
  if (error) throw new Error('Reading request failed');
  return dashboardReading(data, new Date(), target);
}

// This is separate from the headline query. A slow or unavailable register
// cannot delay the first reading. Only Signals and Interpretation need it.
export function useMovers(day: string | undefined) {
  return useQuery({
    queryKey: ['movers', day],
    enabled: Boolean(day),
    ...readPolicy,
    refetchInterval: 5 * 60 * 1000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('movers')
        .select('date, skill, signal_type, change_pct, note')
        .eq('date', day!)
        .order('rank', { ascending: true })
        .limit(30)
        .abortSignal(readSignal(signal)).retry(false);
      const verified = error ? null : datedMovers(data, day!);
      if (!verified) throw new Error('Register unavailable');
      return verified;
    },
  });
}

export function useFWIData(target: string | null = null) {
  const client = useQueryClient();
  const [due, setDue] = useState(() => publicationDay());
  const query = useQuery({
    queryKey: ['fwi-data', target],
    queryFn: ({ signal }) => fetchFWIData(signal, target),
    enabled: target !== '',
    ...readPolicy,
    refetchInterval: 5 * 60 * 1000,
  });

  useEffect(() => {
    function checkDay() {
      const nextDay = publicationDay();
      if (nextDay !== due) {
        setDue(nextDay);
        void client.invalidateQueries({ queryKey: ['fwi-data'] }, { cancelRefetch: false });
      }
    }
    const cutoff = new Date(due);
    cutoff.setUTCHours(PUBLICATION_CUTOFF_UTC_HOUR + 24);
    const timer = window.setTimeout(checkDay, Math.max(0, cutoff.getTime() - Date.now()) + 10);
    document.addEventListener('visibilitychange', checkDay);
    const unsubscribe = onDataChange(({ table }) => {
      if (table !== 'fwi_scores') return;
      void client.invalidateQueries({ queryKey: ['fwi-data'] });
      void client.invalidateQueries({ queryKey: ['movers'] });
    });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkDay);
      unsubscribe();
    };
  }, [client, due]);

  const data = query.data ?? null;
  return {
    data,
    isLive: Boolean(data),
    isLoading: query.isLoading,
    isRefreshing: query.isRefetching,
    refreshFailed: query.isRefetchError && Boolean(data),
    isStale: !!data && !isDueReading(data.asOf),
    lastUpdated: data?.asOf ?? null,
    refresh: async () => {
      void client.invalidateQueries({ queryKey: ['movers'] }, { cancelRefetch: false });
      const fresh = await query.refetch({ cancelRefetch: false });
      return fresh.isSuccess && fresh.data && isDueReading(fresh.data.asOf) ? fresh.data.basis ?? null : null;
    },
  };
}
