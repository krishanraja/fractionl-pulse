import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { onDataChange } from '@/lib/realtime';
import { weeklyChange } from '@/lib/weeklyRole';
import { readPolicy, readSignal } from '@/lib/readPolicy';
import { ROLE_SOURCES, ROLES, roleHistoryStart, readRoleWindows } from '../../supabase/functions/_shared/role-windows.ts';
import { MEASUREMENT_FLAGS, publicationDay } from '../../supabase/functions/_shared/reading.ts';

export function useRoleBreakdown(asOf: string | null = publicationDay()) {
  const client = useQueryClient();
  const query = useQuery({
    ...readPolicy,
    queryKey: ['role-breakdown', asOf],
    enabled: Boolean(asOf),
    queryFn: async ({ signal }) => {
      if (!asOf) throw new Error('No role date');
      const timeout = readSignal(signal);
      return readRoleWindows(asOf, (start, end) => supabase.from('signals')
        .select(`date, source, category, raw_value, normalized_value, ${MEASUREMENT_FLAGS}`, { count: 'exact' })
        .eq('signal_type', 'demand')
        .in('category', Object.keys(ROLES)).in('source', ROLE_SOURCES)
        .gte('date', roleHistoryStart(asOf)).lte('date', asOf)
        .order('date', { ascending: false }).order('source').order('category').range(start, end)
        .abortSignal(timeout).retry(false));
    },
    refetchInterval: 5 * 60 * 1000,
  });
  useEffect(() => {
    if (!asOf) return;
    // Many signal rows can arrive together. Refresh after the batch settles.
    let timer: number | undefined;
    const unsubscribe = onDataChange(({ table }) => {
      if (table !== 'signals') return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void client.invalidateQueries({ queryKey: ['role-breakdown', asOf] });
      }, 500);
    });
    return () => { window.clearTimeout(timer); unsubscribe(); };
  }, [client, asOf]);

  const result = query.isError ? null : query.data;
  return {
    comparison: result,
    asOf: result?.asOf ?? null,
    from: result?.window.from,
    average: result?.roleAverage ?? null,
    measured: result?.rolesMeasured ?? 0,
    roles: result?.roles.flatMap(r => r.demand === null ? [] : [{
      ...r, category: r.role, score: r.demand, wowChange: weeklyChange(r).value,
    }]) ?? [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    failed: query.isError,
    retry: () => { void query.refetch({ cancelRefetch: false }); },
  };
}
