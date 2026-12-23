import { label } from '../../supabase/functions/_shared/calculation.ts';
import { inputNames } from '../../supabase/functions/_shared/input-names.ts';
import type { FWIData } from './types.ts';

const shortDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
function date(day: string, reference: string) {
  return shortDate.format(new Date(day)) + (day.slice(0, 4) === reference.slice(0, 4) ? '' : ' ' + day.slice(0, 4));
}

// Date pairs describe a change. The resampling band describes sensitivity
// to the choice of sources on one date. Neither is a forecast or a fee.
export function readingCopy(data: FWIData) {
  const { asOf, receipt, today: { overall, range, comparedWith, demand } } = data;
  const pair = comparedWith
    ? `${comparedWith.overall} on ${date(comparedWith.date, asOf)} and ${overall} on ${date(asOf, asOf)}.`
    : 'There is no comparable reading exactly 30 days earlier.';
  const delta = demand.delta30d;
  const detail = !comparedWith
    ? 'Pulse leaves the change blank when the dates or methods cannot be matched.'
    : delta === null
    ? 'The overall readings are comparable. The hiring figures use different methods.'
    : delta === 0
    ? 'Hiring activity was unchanged over the same 30 days.'
    : `Hiring activity ${delta > 0 ? 'rose' : 'fell'} ${Math.abs(delta)} ${Math.abs(delta) === 1 ? 'point' : 'points'} over the same 30 days.`;

  const level = label(overall);
  const band = !range ? `The reading was ${level}.`
    : label(range.low) === label(range.high)
    ? `The entire band falls within ${level}.`
    : `The reading is ${level}. Its band spans ${label(range.low)} to ${label(range.high)}.`;

  const held = receipt?.votes.filter(v => v.carried) ?? [];
  const carry = held.length === 0 ? null : held.length === 1
    ? `${inputNames[held[0].source]} used the ${date(held[0].date, asOf)} observation.`
    : `${held.length} inputs used earlier observations. See Sources for the dates.`;

  return { pair, detail, band, carry };
}
