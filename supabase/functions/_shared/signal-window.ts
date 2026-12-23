import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { calendarDay, MEASUREMENT_FLAGS } from './reading.ts';
import { MONTHLY_FIELDS, matchesMonthlyRecord } from './monthly-record.ts';
import { orderedRows, signalIdentity } from './ordered-rows.ts';
import type { SignalRow } from './fwi-method.ts';

type Window = {
  from: string;
  through?: string;
  sources?: string[];
  types?: string[];
  metadata?: boolean;
  rolesOnly?: boolean;
};

// One ordered, count-verified read for the decisions that use stored
// observations. A capped first page cannot prove that a source is absent.
export async function signalWindow(client: SupabaseClient, {
  from, through = from, sources, types, metadata = false, rolesOnly = false,
}: Window): Promise<SignalRow[]> {
  if (!calendarDay(from) || !calendarDay(through) || from > through) throw new Error('Invalid observation window');
  const columns = `date,source,signal_type,category,raw_value,normalized_value,${metadata ? 'metadata' : MEASUREMENT_FLAGS + ',' + MONTHLY_FIELDS}`;
  const rows = await orderedRows<SignalRow>((start, end) => {
    let page = client.from('signals').select(columns, { count: 'exact' });
    page = from === through ? page.eq('date', from) : page.gte('date', from).lte('date', through);
    if (sources) page = page.in('source', sources);
    if (types) page = page.in('signal_type', types);
    if (rolesOnly) page = page.neq('category', 'aggregate');
    return page.order('date', { ascending: false }).order('source').order('signal_type').order('category')
      .range(start, end);
  }, signalIdentity);
  if (rows.some(r => !calendarDay(r.date) || r.date < from || r.date > through ||
      !r.category || !r.source || !r.signal_type || (sources && !sources.includes(r.source)) ||
      (types && !types.includes(r.signal_type)) || (rolesOnly && r.category === 'aggregate'))) {
    throw new Error('Unexpected signal in observation window');
  }
  if (!rows.every(row => matchesMonthlyRecord(row))) throw new Error('Invalid monthly observation');
  return rows;
}
