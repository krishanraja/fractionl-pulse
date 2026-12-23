import { useEffect, useReducer } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { BrainCircuit, Lightbulb, Sparkles, Target } from 'lucide-react';
import { useMovers } from '@/hooks/useFWIData';
import { inputNames } from '../../supabase/functions/_shared/input-names.ts';
import { readPolicy, readSignal } from '@/lib/readPolicy';
import { onDataChange } from '@/lib/realtime';
import { supabase } from '@/lib/supabase';
import { currentInterpretation, withRoles, type Basis } from '../../supabase/functions/_shared/interpretation.ts';

const kinds = {
  summary: { icon: BrainCircuit, label: 'Market read' },
  trend: { icon: Target, label: 'Pattern to watch' },
  opportunity: { icon: Lightbulb, label: 'Possible opening' },
  recommendation: { icon: Sparkles, label: 'What to consider' },
};

async function fetchCachedInsights({ signal }: { signal: AbortSignal }) {
  const { data, error } = await supabase.from('cached_insights')
    .select('insights_json, generated_at, valid_until, context')
    .order('generated_at', { ascending: false })
    .limit(1)
    .abortSignal(readSignal(signal)).retry(false).maybeSingle();
  if (error) throw new Error('Interpretation unavailable');
  return data;
}

export default function AIInsights({ basis, loading }: { basis?: Basis | null; loading: boolean }) {
  const client = useQueryClient();
  const movers = useMovers(basis?.date);
  const notes = useQuery({
    queryKey: ['cached-insights', basis?.date],
    queryFn: fetchCachedInsights,
    ...readPolicy,
    enabled: Boolean(basis),
    refetchInterval: 5 * 60 * 1000,
  });
  const [, checkExpiry] = useReducer(n => n + 1, 0);
  const waiting = loading || Boolean(basis && (movers.isLoading || notes.isLoading));
  const failed = Boolean(basis && (movers.isError || notes.isError));
  const current = waiting || failed ? null : currentInterpretation(notes.data, withRoles(basis, movers.data));
  const expiry = current?.valid_until;
  const fetching = movers.isFetching || notes.isFetching;

  useEffect(() => {
    if (!expiry) return;
    const timer = window.setTimeout(checkExpiry, Math.max(0, Date.parse(expiry) - Date.now()) + 10);
    document.addEventListener('visibilitychange', checkExpiry);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkExpiry);
    };
  }, [expiry]);

  useEffect(() => onDataChange(({ table }) => {
    if (table === 'cached_insights' || table === 'fwi_scores') {
      void client.invalidateQueries({ queryKey: ['cached-insights'] });
    }
    if (table === 'cached_insights') void client.invalidateQueries({ queryKey: ['movers'] });
  }), [client]);

  const retry = () => {
    if (fetching) return;
    document.getElementById('interpretation-heading')?.focus();
    void notes.refetch({ cancelRefetch: false });
    void movers.refetch({ cancelRefetch: false });
  };

  if (!current || !basis) {
    return (
      <div className="pulse-register-empty pulse-insight-register">
        <BrainCircuit aria-hidden="true" />
        <p role="status">
          {waiting ? 'Checking the reading and its supporting sources…'
            : failed ? 'We couldn’t check the latest interpretation. The index is still available.'
            : !basis ? 'Interpretation needs a current reading. Check the latest date on the index.'
            : `No verified interpretation is available for the ${basis.date} reading. Notes expire after 12 hours or when the evidence changes.`}
        </p>
        {failed && !waiting ? (
          <button type="button" className="pulse-method-entry" onClick={retry} aria-disabled={fetching}>
            {fetching ? 'Checking interpretation…' : 'Retry interpretation'}
          </button>
        ) : !waiting && <Link className="pulse-note-link" to="/">View the index</Link>}
      </div>
    );
  }

  const generated = new Date(current.generated_at).toISOString();
  const expires = new Date(current.valid_until).toISOString();
  return (
    <div className="pulse-insight-register">
      <header className="pulse-register-header">
        <span className="pulse-register-icon" aria-hidden="true"><BrainCircuit /></span>
        <div>
          <h2>FWI {basis.fwi_score} · Band {basis.band.low} to {basis.band.high}</h2>
          <p>
            <time dateTime={basis.date}>{basis.date}</time> · {Math.round(basis.coverage * 100)}% data coverage
          </p>
          <p>Coverage is the weighted share of inputs received. AI can make mistakes.</p>
        </div>
        <strong className="pulse-register-count is-current">Current</strong>
      </header>
      <p className="pulse-register-updated">
        Generated <time dateTime={current.generated_at}>{generated.slice(11, 16)}</time> UTC · Expires{' '}
        <time dateTime={current.valid_until}>
          {expires.slice(0, 10) !== basis.date && expires.slice(0, 10) + ' '}{expires.slice(11, 16)}
        </time> UTC
      </p>
      <div className="pulse-insights-grid">
        {current.insights.map(insight => {
          const { icon: Icon, label } = kinds[insight.type];
          return (
            <article key={insight.type} className={`pulse-insight-card is-${insight.type}`}>
              <header>
                <span className="pulse-insight-icon" aria-hidden="true"><Icon /></span>
                <span className="pulse-insight-kind">{label}</span>
              </header>
              <h3>{insight.title}</h3>
              <p>{insight.body}</p>
              <footer aria-label="Related sources">
                {insight.relatedSignals.map(source => (
                  <span key={source}>{source === basis.date ? 'FWI ' + source : inputNames[source]}</span>
                ))}
              </footer>
            </article>
          );
        })}
      </div>
      <Link className="pulse-note-link" to="/?view=data">Check the underlying sources</Link>
    </div>
  );
}
