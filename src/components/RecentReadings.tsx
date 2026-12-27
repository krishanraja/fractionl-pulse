import { Field, Mark, Row, Ruler, Whisker } from '@/components/scale/scale';
import { addDays } from '../../supabase/functions/_shared/fwi-method.ts';
import type { FWIData } from '@/lib/types';

const month = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });

// What each mark on the tape is, in the words the page already uses for it.
function DayKey({ votes, carried = false }: { votes: boolean; carried?: boolean }) {
  return (
    <p className="pl-daykey">
      <span><i className="pl-key pl-key-dot" aria-hidden="true" />Reading</span>
      <span><i className="pl-key pl-key-band" aria-hidden="true" />Band</span>
      {votes && <span><i className="pl-key pl-key-vote" aria-hidden="true" />Voting inputs</span>}
      {carried && <span><i className="pl-key pl-key-hollow" aria-hidden="true" />Carried</span>}
    </p>
  );
}

// Seven calendar days on the reading's own scale. Each day keeps its place:
// its votes are the small ticks, its band the bar, its reading the dot.
// A day with no verified reading stays as an empty row and is never joined up.
export function RecentReadings({ data, mobile = false }: { data: FWIData | null; mobile?: boolean }) {
  if (!data) {
    // Seven empty rows hold the chart's room until the readings are verified.
    return (
      <figure className={`pl-plot pl-plot-days pulse-loading-copy ${mobile ? 'pulse-mobile-trend' : 'pulse-timeline'}`} role="status">
        <Ruler gutter={<figcaption><p className="pl-pending">Checking seven days of readings…</p></figcaption>} />
        <Field grid="tens">
          <ol className="pl-days" aria-hidden="true">
            {Array.from({ length: 7 }, (_, i) => <li key={i}><Row className="pl-row-day" /></li>)}
          </ol>
        </Field>
        <DayKey votes={!mobile} />
      </figure>
    );
  }
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(data.asOf, i - 6);
    const at = data.monthly.dates.indexOf(date);
    return { date, value: at === -1 ? null : data.monthly.overall[at], day: data.days?.find(d => d.date === date) ?? null };
  });
  const count = days.filter(d => d.value !== null).length;
  return (
    <figure className={`pl-plot pl-plot-days ${mobile ? 'pulse-mobile-trend' : 'pulse-timeline'}`}>
      <Ruler gutter={<figcaption><h2>{count === 7 ? data.pinned ? 'Seven days to date' : 'Last seven days' : `${count} of 7 readings`}</h2></figcaption>} />
      <Field grid="tens">
        <ol className="pl-days">
          {days.map(({ date, value, day }, index) => (
            <li key={date}>
              <Row className={`pl-row-day${index === 6 ? ' is-latest' : ''}${value === null ? ' is-gap' : ''}`} gutter={<>
                <time dateTime={date}>{month.format(new Date(date))} <span>{Number(date.slice(-2))}</span></time>
                {value === null
                  ? <><span aria-hidden="true">··</span><span className="sr-only">No verified reading</span></>
                  : <strong>{value}{day?.range && <span className="sr-only"> (band {day.range.low} to {day.range.high})</span>}</strong>}
              </>}>
                {value !== null && <>
                  {day?.votes.map(vote => <Mark key={vote.source} v={vote.value} kind="tick" size="small" hollow={vote.carried} />)}
                  {day?.range && <Whisker low={day.range.low} high={day.range.high} strong={index === 6} />}
                  <Mark v={value} size={index === 6 ? 'large' : undefined} />
                </>}
              </Row>
            </li>
          ))}
        </ol>
      </Field>
      <DayKey votes={!mobile} carried={!mobile && days.some(d => d.day?.votes.some(v => v.carried))} />
      {count < 7 && <p className="pl-gap-note">A gap means no verified reading for that date.</p>}
    </figure>
  );
}
