import type { roleWindows } from '../../supabase/functions/_shared/role-windows.ts';
import { formatDelta } from './format.ts';

export type WeeklyRoles = ReturnType<typeof roleWindows>;
type Role = WeeklyRoles['roles'][number];

// Keep the selected role and all six rows on the same evidence rule.
// The underlying API also exposes the arithmetic for analysts.
export function weeklyChange(role: Role) {
  if (role.demand === null) return { value: null, text: 'No reading' };
  if (role.prevDemand === null || role.change7d === null) return { value: null, text: 'No prior week' };
  if (role.sourceMixChanged) return { value: null, text: 'Sources changed' };
  if (role.observedDays < 2 || role.priorObservedDays < 2) return { value: null, text: 'Limited history' };
  return {
    value: role.change7d,
    text: (role.change7d > 0 ? '+' : '') + formatDelta(role.change7d),
  };
}
