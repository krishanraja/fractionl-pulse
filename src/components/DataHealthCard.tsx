import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Field, Mark, Row, Ruler } from '@/components/scale/scale';
import { Dates } from '@/components/Dates';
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
  const cast = reading?.days?.find(day => day.date === reading.asOf)?.votes ?? [];
  return (
    <div className="pulse-source-register pl-sources">
      <header className={`pl-sources-head${query.isLoading ? ' is-pending' : ''}`}>
        <div>
          <h2 ref={title} tabIndex={-1}>Source health</h2>
          <p role="status">{query.isLoading ? 'Checking the latest deliveries…'
            : query.isError ? 'Source checks unavailable.' : empty ? 'No checks have been reported.'
            : `${voting} of ${VOTERS.length} voting inputs healthy · ${healthy.length} of ${TRACKED.length} healthy overall`}</p>
          <p className="pl-sources-count"><strong>{TRACKED.length} tracked</strong></p>
        </div>
        <div className="pl-sources-reading">
          {reading?.pinned && !receipt && (
            <p className="pulse-source-reading">The checks below cover today’s inputs. The selected date used an earlier method.</p>
          )}
          {receipt && (
            <div className="pulse-source-reading">
              <p><Dates>{`On ${reading.asOf}, ${receipt.count} of ${receipt.possible} inputs voted. The other ${TRACKED.length - VOTERS.length} tracked inputs only affect coverage.`}</Dates></p>
              {carried.map(v => <p key={v.source}><Dates>{`${names[v.source]} used its ${v.date} observation.`}</Dates></p>)}
              <p>Checks below show the latest collection. A later repair leaves the published score unchanged.</p>
            </div>
          )}
        </div>
      </header>
      {query.isError || empty ? (
        <div className="pl-empty">
          <p>{query.isError ? 'We could not load the source checks. Try again or review the methodology.'
            : 'The register has no current health records. The status of these inputs is unknown.'}</p>
          <button type="button" className="pl-btn pl-btn-line" aria-disabled={query.isFetching}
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
        // The register holds its room: every tracked input by name, with no status and no mark until its check is read.
        <div className="pulse-source-loading pl-plot pl-plot-sources" aria-hidden="true">
          <Ruler />
          <Field grid="fives">
            {Object.entries(pillars).map(([key, heading]) => (
              <section key={key} className="pl-source-group">
                <Row className="pl-row-group" gutter={<h3>{heading}</h3>} />
                {checks.filter(r => r.pillar === key).map(item => (
                  <Row key={item.source} className="pl-row-source" gutter={<><i /><strong>{names[item.source] ?? item.source}</strong></>} />
                ))}
              </section>
            ))}
          </Field>
        </div>
      ) : (
        // Status is a word and a shape beside each input. Where an input voted,
        // its vote is on the same scale as the reading it went into.
        <div className="pl-plot pl-plot-sources pulse-source-groups">
          <Ruler />
          <Field grid="fives" band={reading?.today.range} needle={receipt ? reading?.today.overall : null}>
            {Object.entries(pillars).map(([key, heading]) => (
              <section key={key} className="pulse-source-group pl-source-group">
                <Row className="pl-row-group" gutter={<h3>{heading}</h3>} />
                <div className="pulse-source-grid">
                  {checks.filter(r => r.pillar === key).map(item => {
                    const vote = receipt?.votes.find(v => v.source === item.source);
                    const value = cast.find(v => v.source === item.source)?.value;
                    const healthy = item.status === 'healthy';
                    return (
                      <article key={item.source} className={`pulse-source-row pl-row pl-row-source ${healthy ? 'is-healthy' : 'is-stale'}`}>
                        <div className="pl-g">
                          <i className={`pl-status pl-status-${healthy ? 'healthy' : item.status === 'failed' ? 'failed' : 'attention'}`} aria-hidden="true" />
                          <div>
                            <strong>{names[item.source] ?? item.source}</strong>
                            <span><b>{states[item.status]}</b>{item.checked && <> <i>·</i> <time dateTime={item.checked}>{utc(item.checked)}</time></>}</span>
                            {!healthy && item.success && <span>Last success <i>·</i> <time dateTime={item.success}>{utc(item.success)}</time></span>}
                            {key !== 'context' && receipt && (
                              <span><Dates>{vote ? `${vote.carried ? 'Carried from' : 'Vote dated'} ${vote.date}` : 'No vote in this reading'}</Dates></span>
                            )}
                          </div>
                          {value !== undefined && <b className="pl-val">{value}</b>}
                        </div>
                        <div className="pl-c">
                          {value !== undefined && <Mark v={value} hollow={vote?.carried} />}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </Field>
        </div>
      )}
    </div>
  );
}
