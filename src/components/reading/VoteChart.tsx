import { Fragment } from 'react';
import { Field, Mark, Row, Ruler } from '@/components/scale/scale';
import { Arrow } from '@/components/scale/icons';
import { displayScore } from '@/lib/format';
import { Dates } from '@/components/Dates';
import type { FWIData } from '@/lib/types';
import { inputNames } from '../../../supabase/functions/_shared/input-names.ts';
import { PILLAR_WEIGHTS, V2_SOURCES } from '../../../supabase/functions/_shared/fwi-method.ts';
import { vars } from '@/components/scale/zones';

const PILLARS = [
  { key: 'demand', name: 'Hiring activity', short: 'Demand' },
  { key: 'supply', name: 'Executive availability', short: 'Availability' },
  { key: 'culture', name: 'Market interest', short: 'Interest' },
] as const;

// Each input votes once. Here every vote is a mark on the scale the reading
// uses, under its pillar and that pillar's weight. A carried vote is hollow
// and says which day it came from.
export function VoteChart({ data, onShowMethodology }: { data: FWIData | null; onShowMethodology: () => void }) {
  // Before the reading arrives the chart already holds its ten named rows, empty, so nothing below it moves.
  const pending = Object.entries(V2_SOURCES).map(([source, pillar]) => ({ source, pillar, value: null as number | null, carried: false, date: '' }));
  const votes: typeof pending = data ? data.days?.find(day => day.date === data.asOf)?.votes ?? [] : pending;
  const legacy = Boolean(data && !data.receipt);
  const level = (value: number | null) => value === null ? null : legacy ? value.toFixed(1) : displayScore(value);
  const weights = data?.weights ?? PILLAR_WEIGHTS;
  return (
    <section className="pl-plot pl-plot-votes" aria-labelledby="calibration-heading" aria-busy={!data}>
      <Ruler gutter={<h2 id="calibration-heading">{!data || data.weightKnown ? 'Weights for this reading' : 'Standard weights'}</h2>} />
      <Field grid="fives" band={data?.today.range} needle={data?.today.overall} list="calibration-heading">
        {PILLARS.map(pillar => {
          const score = data ? data.today[pillar.key].score : null;
          const weight = Number((weights[pillar.key] * 100).toFixed(1));
          return (
            <Fragment key={pillar.key}>
              <Row role="listitem" className="pl-row-pillar" gutter={<>
                <span className="pl-pillar-name"><strong>{pillar.name}</strong><small>{pillar.short} pillar</small></span>
                <span className="pl-weight"><span className="pl-weight-track" aria-hidden="true"><span style={{ width: `${weight}%` }} /></span><b>{weight}%</b></span>
                <b className="pl-val">{!data ? '--' : level(score) ?? <span className="pl-none">unavailable</span>}</b>
              </>}>
                {score !== null && <Mark v={score} kind="diamond" />}
              </Row>
              {votes.filter(vote => vote.pillar === pillar.key).map(vote => (
                <Row role="listitem" key={vote.source} className={`pl-row-vote${vote.carried ? ' is-carried' : ''}`} gutter={<>
                  <span className="pl-n">{inputNames[vote.source] ?? vote.source}</span>
                  <b className="pl-val">{vote.value ?? '--'}</b>
                </>}>
                  {vote.value !== null && <Mark v={vote.value} hollow={vote.carried} />}
                  {vote.value !== null && vote.carried && (
                    <span className={`pl-mark-note${vote.value > 60 ? ' is-left' : ''}`} style={vars({ '--v': vote.value })}>Carried from {vote.date}</span>
                  )}
                </Row>
              ))}
            </Fragment>
          );
        })}
      </Field>
      <div className="pl-row pl-row-cap">
        <div className="pl-g">
          <button type="button" className="pl-more" onClick={onShowMethodology}>View methodology <Arrow /></button>
        </div>
        <div className="pl-c">
          {/* The sentence holds its lines while the reading is retrieved, hidden from every reader. */}
          {data?.receipt ? (
            <p className="pl-note"><Dates>{`The fixed adjustment of ${data.receipt.link} points links this series to the method used before 26 October 2026.`}</Dates></p>
          ) : !data && (
            <p className="pl-note pl-hold" aria-hidden="true"><Dates>The fixed adjustment of -0.0 points links this series to the method used before 26 October 2026.</Dates></p>
          )}
        </div>
      </div>
    </section>
  );
}
