import { Field, Mark, Row, Ruler } from '@/components/scale/scale';
import { vars } from '@/components/scale/zones';
import { Dates } from '@/components/Dates';
import { weeklyChange, type WeeklyRoles } from '@/lib/weeklyRole';

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

function period({ from, to }: { from: string; to: string }) {
  const start = day.format(new Date(from));
  const end = day.format(new Date(to));
  const year = (stamp: string) => stamp.slice(0, 4);
  return `${start}${year(from) !== year(to) ? ' ' + year(from) : ''} to ${end} ${year(to)}`;
}

function level(column: string, value: number | null, days: number) {
  return (
    <span className="pl-cell" role="cell">
      <i aria-hidden="true">{column}</i>
      {value === null ? <span>No data</span> : (
        <span>{value.toFixed(1)}<small>{days}/7 days</small></span>
      )}
    </span>
  );
}

// While the two weeks are read the table holds its room, with nothing on the scale.
export function WeeklyRoleRoom() {
  return (
    <section className="pl-weeks pl-weeks-room" aria-hidden="true">
      <div className="pl-weeks-head" />
      <div className="pl-plot pl-plot-weeks">
        <Ruler gutter={<div className="pl-cols">&nbsp;</div>} />
        <Field grid="fives">{Array.from({ length: 6 }, (_, i) => <Row key={i} className="pl-row-week" />)}</Field>
      </div>
      <p className="pl-note pl-note-in" />
    </section>
  );
}

// The same table, with the two weeks also drawn on the scale: the prior week
// is the upright tick, the latest week the dot, and the line between is the change.
export function WeeklyRoleTable({ data, active }: { data: WeeklyRoles; active: string }) {
  if (!data.rolesMeasured) return null;
  return (
    <section className="pl-weeks" aria-labelledby="weekly-roles">
      <div className="pl-weeks-head">
        <h2 id="weekly-roles">Weekly demand by role</h2>
        <p id="role-dates">
          <Dates>{`US postings for ${period(data.window)}, compared with ${period(data.priorWindow)}. Scores run from 0 to 100. The summary above rounds to whole points.`}</Dates>
        </p>
      </div>
      <div className="pl-plot pl-plot-weeks" role="table" aria-labelledby="weekly-roles" aria-describedby="role-dates role-limits">
        <Ruler gutter={
          <div className="pl-cols" role="row">
            <span role="columnheader">Role</span>
            <span role="columnheader">Prior<i className="pl-key pl-key-prior" aria-hidden="true" /></span>
            <span role="columnheader">Latest<i className="pl-key pl-key-latest" aria-hidden="true" /></span>
            <span role="columnheader">Change</span>
          </div>
        } />
        <Field grid="fives">
          {data.roles.map(item => {
            const change = weeklyChange(item);
            const a = item.prevDemand, b = item.demand;
            return (
              <div key={item.role} role="row" className={`pl-row pl-row-week${active === item.label ? ' is-selected' : ''}`}>
                <div className="pl-g">
                  <span className="pl-n" role="rowheader">{item.label}</span>
                  {level('Prior', a, item.priorObservedDays)}
                  {level('Latest', b, item.observedDays)}
                  <span className={`pl-cell pl-cell-ch${change.value === null ? ' is-limited' : ''}`} role="cell">
                    <i aria-hidden="true">Change</i>
                    <span>{change.text}</span>
                  </span>
                </div>
                <div className="pl-c" aria-hidden="true">
                  {a !== null && b !== null && <span className="pl-link" style={vars({ '--a': Math.min(a, b), '--b': Math.max(a, b) })} />}
                  {a !== null && <Mark v={a} kind="bar" />}
                  {b !== null && <Mark v={b} size="large" />}
                </div>
              </div>
            );
          })}
        </Field>
      </div>
      <p id="role-limits" className="pl-note pl-note-in">
        The day counts show coverage. We report a change in points only when both weeks have at least
        two days of data and use the same sources. Gaps can affect the comparison.
      </p>
    </section>
  );
}
