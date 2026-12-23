import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Clock, Database } from 'lucide-react';
import type { FWIData } from '@/lib/types';
import { supabase } from '@/lib/supabase';
import { onDataChange } from '@/lib/realtime';
import { readPolicy, readSignal } from '@/lib/readPolicy';
import { sourceChecks, TRACKED, VOTERS, type SourceState } from '../../supabase/functions/_shared/source-health.ts';

import { inputNames as names } from '../../supabase/functions/_shared/input-names.ts';

const pillars = {
  demand: 'Hiring demand',
  supply: 'Executive availability',
  culture: 'Market interest',
  context: 'Context · coverage only',
};
const states: Record<SourceState, string> = {
  healthy: 'Healthy', degraded: 'Needs attention', failed: 'Collection failed',
  late: 'Overdue', unknown: 'Unverified', missing: 'No check received', conflict: 'Conflicting checks',
};
const utc = (iso: string) => `${iso.slice(0,10)} ${iso.slice(11,16)} UTC`;

export default function DataHealthCard({ reading }: { reading: FWIData | null }) {
  const client = useQueryClient();
  const title = useRef<HTMLHeadingElement>(null);
  const query = useQuery({
    ...readPolicy,
    queryKey: ['data-source-health'],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('data_source_health')
        .select('source, status, last_checked, last_success')
        .eq('pipeline', 'fwi').order('source')
        .abortSignal(readSignal(signal)).retry(false);
      if (error || !Array.isArray(data)) throw new Error('Source checks unavailable');
      return data;
    },
    refetchInterval: 5 * 60 * 1000,
  });
  useEffect(() => {
    let timer: number | undefined;
    const unsubscribe = onDataChange(({ table }) => {
      if (table !== 'data_source_health') return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void client.invalidateQueries({ queryKey: ['data-source-health'] });
      }, 500);
    });
    return () => { window.clearTimeout(timer); unsubscribe(); };
  }, [client]);

  const checks = sourceChecks(query.data ?? [], reading?.asOf);
  const checked = checks.filter(r => r.status !== 'missing');
  const empty = !query.isLoading && !query.isError && checked.length === 0;
  const healthy = checks.filter(r => r.status === 'healthy');
  const voting = healthy.filter(r => r.pillar !== 'context').length;
  const receipt = reading?.receipt;
  const carried = receipt?.votes.filter(v => v.carried) ?? [];
  return (
    <div className="pulse-source-register">
      <header className="pulse-register-header">
        <span className="pulse-register-icon" aria-hidden="true"><Database /></span>
        <div>
          <h2 ref={title} tabIndex={-1}>Source health</h2>
          <p role="status">{query.isLoading ? 'Checking the latest deliveries…'
            : query.isError ? 'Source checks unavailable.' : empty ? 'No checks have been reported.'
            : `${voting} of ${VOTERS.length} voting inputs healthy · ${healthy.length} of ${TRACKED.length} healthy overall`}</p>
        </div>
        <strong className="pulse-register-count">{TRACKED.length} tracked</strong>
      </header>
      {reading?.pinned && !receipt && (
        <p className="pulse-source-reading">The checks below cover today’s inputs. The selected date used an earlier method.</p>
      )}
      {receipt && (
        <div className="pulse-source-reading">
          <p>On {reading.asOf}, {receipt.count} of {receipt.possible} inputs voted. The other {TRACKED.length - VOTERS.length} tracked inputs only affect coverage.</p>
          {carried.map(v => <p key={v.source}>{names[v.source]} used its {v.date} observation.</p>)}
          <p>Checks below show the latest collection. A later repair leaves the published score unchanged.</p>
        </div>
      )}
      {query.isError || empty ? (
        <div className="pulse-register-empty">
          <p>{query.isError ? 'We could not load the source checks. Try again or review the methodology.'
            : 'The register has no current health records. The status of these inputs is unknown.'}</p>
          <button type="button" className="pulse-role-retry" aria-disabled={query.isFetching}
            onClick={event => {
              if (query.isFetching) return;
              // The button disappears as soon as React Query re-enters
              // pending state. Focus a stable heading before the request.
              if (document.activeElement === event.currentTarget) title.current?.focus();
              void query.refetch({ cancelRefetch: false });
            }}>
            {query.isFetching ? 'Checking…' : 'Retry source checks'}
          </button>
        </div>
      ) : query.isLoading ? (
        <div className="pulse-source-loading" aria-hidden="true">{[1, 2, 3].map(item => <span key={item} />)}</div>
      ) : (
        <div className="pulse-source-groups">
          {Object.entries(pillars).map(([key, heading]) => (
            <section key={key} className="pulse-source-group">
              <h3>{heading}</h3>
              <div className="pulse-source-grid">
                {checks.filter(r => r.pillar === key).map(item => {
                  const vote = receipt?.votes.find(v => v.source === item.source);
                  const healthy = item.status === 'healthy';
                  const Icon = healthy ? CheckCircle2 : item.status === 'failed' ? AlertCircle : Clock;
                  return (
                    <article key={item.source} className={`pulse-source-row ${healthy ? 'is-healthy' : 'is-stale'}`}>
                      <span className="pulse-source-status-icon" aria-hidden="true"><Icon /></span>
                      <div>
                        <strong>{names[item.source] ?? item.source}</strong>
                        <span>{states[item.status]}{item.checked && ` · ${utc(item.checked)}`}</span>
                        {!healthy && item.success && <span>Last success · {utc(item.success)}</span>}
                        {key !== 'context' && receipt && (
                          <span>{vote ? `${vote.carried ? 'Carried from' : 'Vote dated'} ${vote.date}` : 'No vote in this reading'}</span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
