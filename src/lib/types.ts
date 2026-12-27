import type { Basis } from '../../supabase/functions/_shared/interpretation.ts';

// Core types for the Fractional Working Index application

export interface FWIContext {
  overallContext: string;
  demandContext: string;
  cultureContext: string;
  trendSummary: string;
}

export interface FWIData {
  asOf: string;
  pinned?: boolean;
  archiveSupply?: 'measured' | 'unmeasured' | 'simulated_estimate';
  basis?: Basis | null;
  weights: { demand: number; supply: number; culture: number };
  weightKnown?: boolean;
  receipt?: {
    possible: number;
    count: number;
    link: number;
    votes: { source: string; date: string; carried: boolean }[];
  } | null;
  /** One entry per published day in the seven-day window, oldest first. Each
   *  carries what that day's row published: reading, band, coverage and votes. */
  days?: DayReading[];
  monthly: MonthlyData;
  today: TodayData;
  movers: Mover[];
  context?: FWIContext;
}

export interface DayVote { source: string; pillar: 'demand' | 'supply' | 'culture'; value: number; date: string; carried: boolean }
export interface DayReading {
  date: string;
  overall: number;
  range: { low: number; high: number } | null;
  coverage: number;
  votes: DayVote[];
}

export interface MonthlyData {
  months: string[];
  /** Full ISO dates (yyyy-MM-dd) aligned to every series, so charts can plot on a
   *  real time axis instead of treating irregular readings as evenly-spaced months. */
  dates: string[];
  /** Per-reading pipeline confidence (0-1), aligned to the series, for honest styling. */
  confidence: number[];
  overall: number[];
  demand: number[];
  /** null = talent availability was not reliably measured that day (gap, not a crash). */
  supply: (number | null)[];
  culture: (number | null)[];
}

export interface TodayData {
  overall: number;
  /** From the 2026-10-26 seam (method v2): the band published with the reading,
   *  the interquartile range under resampling of each pillar's source votes.
   *  null for earlier readings, which were published without one. */
  range?: { low: number; high: number } | null;
  /** A missing exact comparison is never a zero change. */
  delta30d: number | null;
  comparedWith?: { date: string; overall: number } | null;
  demand: { score: number; delta30d: number | null };
  /** score is null when supply has no reliable reading. */
  supply: { score: number | null; delta30d: number | null };
  culture: { score: number | null; delta30d: number | null };
}

export interface Mover {
  skill: string;
  type: 'demand' | 'supply' | 'culture';
  change_pct: number;
  note: string;
}

export interface DataSourceStatus {
  name: string;
  lastFetched: string | null;
  coverage: number;
  status: 'active' | 'stale' | 'error';
}

export interface AlertItem {
  label: string;
  score: number;
  delta: number;
  direction: 'up' | 'down';
}

// Composite calculator
export function calcComposite(
  data: TodayData, 
  weights: { demand: number; supply: number; culture: number }
): number {
  // Earlier archives sometimes have only one measured component. Never
  // recalculate a historical figure with a missing input treated as zero.
  if (data.culture.score === null) return data.overall;
  // When supply has no reliable reading, redistribute its weight across the
  // measured components so the composite reflects only real data (never a 0/50 stand-in).
  const hasSupply = data.supply.score != null;
  const w = hasSupply
    ? weights
    : (() => {
        const remaining = weights.demand + weights.culture;
        return { demand: weights.demand / remaining, supply: 0, culture: weights.culture / remaining };
      })();
  return Math.round(
    ((data.demand.score * w.demand) +
     ((data.supply.score ?? 0) * w.supply) +
     (data.culture.score * w.culture)) * 10
  ) / 10;
}
