import type { CSSProperties } from 'react';
import { label } from '../../../supabase/functions/_shared/calculation.ts';

// One scale for every figure on the product: index points 0 to 100, the five
// published zones, and the same printed grid. A reading, a vote, a day and a
// role are all placed by `--v`, so nothing is ever drawn against a private axis.
export const ZONES = [
  { name: 'Contracting', from: 0, to: 30 },
  { name: 'Cooling', from: 30, to: 45 },
  { name: 'Stable', from: 45, to: 60 },
  { name: 'Growing', from: 60, to: 75 },
  { name: 'Surging', from: 75, to: 100 },
] as const;

export type ZoneName = (typeof ZONES)[number]['name'];
export const zoneOf = (value: number) => label(value) as ZoneName;

export const vars = (values: Record<string, number | string>) => values as CSSProperties;
