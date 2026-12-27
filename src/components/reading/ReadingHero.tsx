import { Field, Mark, Numeral, Row, Ruler, ZoneShape } from '@/components/scale/scale';
import { vars } from '@/components/scale/zones';
import { Refresh } from '@/components/scale/icons';
import { formatDelta } from '@/lib/format';
import { Dates } from '@/components/Dates';
import type { FWIData } from '@/lib/types';

interface ReadingHeroProps {
  data: FWIData | null;
  compact: boolean;
  isLoading: boolean;
  refreshing: boolean;
  level: string;
  coverage: number | null;
  carry: string | null;
  onRefresh: () => void;
}

// The reading as evidence: the number hangs at its own value on the 0 to 100
// scale, its band is the bar under it, and the day's votes are the ticks below.
export function ReadingHero({ data, compact, isLoading, refreshing, level, coverage, carry, onRefresh }: ReadingHeroProps) {
  const score = data?.today.overall ?? null;
  const range = data?.today.range ?? null;
  const delta = data?.today.delta30d ?? null;
  const receipt = data?.receipt;
  const votes = data?.days?.find(day => day.date === data.asOf)?.votes ?? [];
  return (
    <section className="pl-plot pl-plot-today"
      aria-label={isLoading ? 'Loading the Fractional Working Index reading' : `Fractional Working Index ${score}, ${level}`}>
      <Ruler zones current={isLoading ? null : level} />
      <Field grid="edges" band={range}>
        <div className="pl-row pl-row-reading">
          {/* A fresh set of words when the reading lands, so none of them slides into place. */}
          <div key={isLoading ? 'waiting' : 'reading'} className={`pl-g pl-facts ${compact ? 'pulse-mobile-coverage' : 'pulse-score-meta'}`}>
            <p className={`pl-level${level.length > 8 ? ' is-long' : ''}`}>{!isLoading && <ZoneShape name={level} />}{level}</p>
            {/* The line keeps its place while the reading is retrieved, so nothing below it moves. */}
            <div className={`pl-facts-pair${!isLoading && delta === null ? ' is-apart' : ''}`}>
            {range ? (
              <p><a className="pl-range" href="/methodology#what-a-reading-is"
                aria-label={`Band ${range.low} to ${range.high}: how much the reading depends on which sources voted`}>
                Band {range.low} to {range.high}
              </a></p>
            ) : isLoading && <p aria-hidden="true">&nbsp;</p>}
            <p className="pl-fig" role={isLoading ? 'status' : undefined}>
              {isLoading ? 'Retrieving evidence' : delta === null ? 'No 30-day comparison'
                : <><b>{delta > 0 ? '+' : ''}{formatDelta(delta)}</b> / 30 days</>}
            </p>
            </div>
            <p className="pl-fig">{isLoading ? 'checking data coverage' : <><b>{coverage}%</b> data coverage</>}</p>
            <p className="pl-asof">
              {isLoading ? 'Checking sources' : `As of ${data!.asOf}`}
              <button type="button" className="pl-icon" onClick={onRefresh} aria-label="Refresh index" aria-disabled={isLoading || refreshing}><Refresh /></button>
            </p>
          </div>
          <div className={`pl-c pl-reading${compact ? ' pulse-mobile-score' : ''}${score === null ? ' is-empty' : ''}`} style={vars({ '--v': score ?? 50 })}>
            <Numeral value={isLoading ? null : score} className="pulse-score-number" />
            {range && (
              <span className={`pl-bracket${range.low < 8 ? ' is-low' : range.high > 92 ? ' is-high' : ''}`} style={vars({ '--a': range.low, '--b': range.high })} aria-hidden="true">
                {/* At either end of the scale both limits stand on the side that has room, as one line of words. */}
                {range.low < 8 || range.high > 92 ? <b>{range.low} to {range.high}</b> : <><b>{range.low}</b><b>{range.high}</b></>}
              </span>
            )}
          </div>
        </div>
        {(isLoading || (receipt && votes.length > 0)) && (
          // The label stands with the ticks it names: beside them on a desk, directly under them on a phone,
          // where one line holds whether or not an input was carried and the sentence is in What it means.
          <Row className="pl-row-strip" gutter={receipt ? <>
            <strong>{receipt.count} of {receipt.possible} voting inputs</strong>
            {carry && (compact
              ? <small><i className="pl-key pl-key-hollow" aria-hidden="true" />carried</small>
              : <small><i className="pl-key pl-key-hollow" aria-hidden="true" /><Dates>{carry}</Dates></small>)}
          </> : <strong aria-hidden="true">&nbsp;</strong>}>
            {votes.map(vote => <Mark key={vote.source} v={vote.value} kind="tick" hollow={vote.carried} />)}
          </Row>
        )}
      </Field>
    </section>
  );
}
