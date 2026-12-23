// Calendar limits from the founder-owned target and the scorer's own raw
// miss dates. Pure diagnostics. They neither grant a point nor write a day.
import { addDays, V2_SOURCES } from '../supabase/functions/_shared/fwi-method.ts';
import { calendarDay } from '../supabase/functions/_shared/reading.ts';

const daysBetween = (later, earlier) => Math.round((Date.parse(later) - Date.parse(earlier)) / 86400000);
export function readGoal(text) {
  const block = text.match(/```yaml north-star-metric\s*\n([\s\S]*?)\n```/)?.[1] ?? '';
  const target = Number(block.match(/^target:\s*(\d+)\s*$/m)?.[1]);
  const deadline = block.match(/^deadline:\s*(\S+)\s*$/m)?.[1];
  return {
    target: Number.isSafeInteger(target) && target > 0 && target <= 36600 ? target : null,
    deadline: calendarDay(deadline) ? deadline : null,
  };
}

export function streakWindow({date, inputs, recorded, streak_days_at_10: streak, score}, {target,deadline}) {
  if (!calendarDay(date) || !calendarDay(deadline) || !Number.isInteger(target) || target < 1 ||
      !Number.isInteger(streak) || streak < 0 || (recorded && (recorded.date !== date ||
        (recorded.score === 10) !== (streak > 0))) || (!recorded && streak !== 0)) return null;
  const latestStart = addDays(deadline, 1 - target);
  const movementNeeded = [], delivery = [], noMissRoom = [];
  for (const source of Object.keys(V2_SOURCES)) {
    const input = inputs?.[source];
    const missed = input?.missed;
    if (!Array.isArray(missed) || input.error || input.delivered !== 30 - missed.length ||
        !missed.every(day => calendarDay(day) && day <= date && day >= addDays(date, -29)) ||
        new Set(missed).size !== missed.length || typeof input.moved !== 'boolean' ||
        typeof input.judgeable !== 'boolean') return null;
    if (!input.judgeable || !input.moved) movementNeeded.push(source);
    // A rolling 30-day window can hold at most three missed deliveries.
    // The last excess miss falls out on its date plus 30 calendar days.
    if (missed.length > 3) delivery.push(addDays([...missed].sort().at(-4), 30));
    if (latestStart > date && missed.filter(d => d >= addDays(latestStart,-29)).length >= 3) {
      noMissRoom.push(source);
    }
  }
  const deliveryFloor = delivery.sort().at(-1) ?? null;
  const continuing = streak > 0 && (!deliveryFloor || deliveryFloor <= addDays(date,1) || streak >= target);
  const lowerBound = recorded || score !== 10 ? addDays(date,1) : date;
  const start = continuing ? addDays(date,1-streak) : deliveryFloor && deliveryFloor > lowerBound ? deliveryFloor : lowerBound;
  const finish = addDays(start,target-1);
  const margin = daysBetween(deadline,finish);
  return { deadline, target, latestStart, deliveryFloor, movementNeeded, start, finish, margin,
    noMissRoom: !streak && margin >= 0 ? noMissRoom : [], continuing, achieved: streak >= target };
}

export function timingNote(window) {
  if (!window) return 'Timing unavailable. Verify the goal, delivery history and daily record.';
  const {finish, margin, target, deadline, latestStart, start, movementNeeded, noMissRoom} = window;
  const days = count => `${count} day${count === 1 ? '' : 's'}`;
  if (window.achieved) return `This run reached ${days(target)} on ${finish}. Deadline ${deadline}.`;
  const timing = window.continuing
    ? `If every remaining day scores 10, this run reaches ${days(target)} on ${finish}.`
    : `The earliest possible run is ${start} to ${finish}, assuming uninterrupted delivery and ${days(target)} at 10/10.`;
  return [timing,
    margin < 0 ? `That misses the ${deadline} deadline by ${days(-margin)}.` :
      margin === 0 ? `That leaves no room before the ${deadline} deadline.` :
        `That leaves ${days(margin)} before the ${deadline} deadline.`,
    movementNeeded.length ? `Movement still needs evidence for ${movementNeeded.join(', ')}.` : '',
    noMissRoom.length ? `A further miss for ${noMissRoom.join(', ')} through ${latestStart} would rule out a timely start.` : '',
  ].filter(Boolean).join(' ');
}
