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
    <td>
      <span className="pulse-narrow-label" aria-hidden="true">{column}</span>
      {value === null ? 'No data' : (
        <span>{value.toFixed(1)}<small>{days}/7 days</small></span>
      )}
    </td>
  );
}

export function WeeklyRoleTable({ data, active }: { data: WeeklyRoles; active: string }) {
  if (!data.rolesMeasured) return null;
  return (
    <section className="pulse-role-weeks" aria-labelledby="weekly-roles">
      <h2 id="weekly-roles">Weekly demand by role</h2>
      <p id="role-dates">
        US postings for {period(data.window)}, compared with {period(data.priorWindow)}.
        Scores run from 0 to 100. The summary above rounds to whole points.
      </p>
      <table aria-labelledby="weekly-roles" aria-describedby="role-dates role-limits">
        <thead>
          <tr>
            <th scope="col">Role</th>
            <th scope="col">Prior</th>
            <th scope="col">Latest</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          {data.roles.map(item => {
            const change = weeklyChange(item);
            return (
              <tr key={item.role} className={active === item.label ? 'is-selected' : undefined}>
                <th scope="row">{item.label}</th>
                {level('Prior', item.prevDemand, item.priorObservedDays)}
                {level('Latest', item.demand, item.observedDays)}
                <td className={change.value === null ? 'is-limited' : undefined}>
                  <span className="pulse-narrow-label" aria-hidden="true">Change</span>
                  <span>{change.text}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p id="role-limits">
        The day counts show coverage. We report a change in points only when both weeks have at least
        two days of data and use the same sources. Gaps can affect the comparison.
      </p>
    </section>
  );
}
