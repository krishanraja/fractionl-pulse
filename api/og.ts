// Link previews have the same publication rules as the crawlable page. A
// pinned image may age out, but may never switch dates, roles or numbers.
import React from 'react';
import { ImageResponse } from '@vercel/og';
import { currentSnapshot } from '../supabase/functions/_shared/public-reading.ts';
import { roleSnapshot } from '../supabase/functions/_shared/public-roles.ts';
import { ROLES } from '../supabase/functions/_shared/role-windows.ts';
import { publicationCache } from '../supabase/functions/_shared/reading.ts';

export const config = { runtime: 'edge' };
const API = 'https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/';
const h = React.createElement;
type Card = { heading: string; value: string; caption: string; note: string; date?: string; role: boolean };

async function read(path: string) {
  try {
    const response = await fetch(API + path, { signal: AbortSignal.timeout(4500) });
    if (response.ok) return await response.json();
  } catch {
    // Never substitute a second endpoint for an unavailable reading.
  }
  return null;
}

export async function preview(req: Request): Promise<Card> {
  const params = new URL(req.url).searchParams;
  const requested = params.get('role')?.toLowerCase();
  const role = requested && Object.prototype.hasOwnProperty.call(ROLES, requested)
    ? requested as keyof typeof ROLES
    : null;
  const byRole = params.has('role');
  const heading = byRole ? (role ? `${ROLES[role]} demand` : 'Demand by role') : 'Fractional Working Index';
  const fallback = {
    heading,
    role: byRole,
    value: '',
    caption: 'Check the dated reading',
    note: byRole ? 'US advertised demand over seven days' : 'US signals of fractional executive work',
  };
  if (
    (byRole && !role) || params.has('static') ||
    ['role', 'asOf', 'level', 'low', 'high'].some((k) => params.getAll(k).length > 1)
  ) return fallback;
  const matches = (expected: Record<string, string | number>) =>
    ['asOf', 'level', 'low', 'high'].every((key) =>
      !params.has(key) || (key in expected && params.get(key) === String(expected[key]))
    );

  if (role) {
    const report = roleSnapshot(await read('fwi-roles'));
    const lane = report?.roles.find((r) => r.role === role);
    if (
      !lane || lane.demandDisplay === null || !lane.band ||
      !matches({ asOf: lane.asOf, level: lane.demandDisplay })
    ) return fallback;
    const sample = lane.observedDays === null
      ? `${lane.observations} ${lane.observations === 1 ? 'observation' : 'observations'}`
      : `${lane.observedDays} of 7 days observed`;
    return {
      heading,
      role: true,
      value: String(lane.demandDisplay),
      date: lane.asOf,
      caption: `${lane.band} · US advertised demand`,
      note: `${sample} · ${lane.sources.length} ${lane.sources.length === 1 ? 'source' : 'sources'}`,
    };
  }
  const market = currentSnapshot(await read('fwi-api/current'));
  if (!market || !matches({ asOf: market.asOf, level: market.score, ...market.band })) return fallback;
  return {
    heading,
    role: false,
    value: String(market.score),
    date: market.asOf,
    caption: `${market.label} · Band ${market.band.low} to ${market.band.high}`,
    note: `${
      Math.round(market.coverage * 100)
    }% weighted coverage · ${market.votes} votes · ${market.carried.length} carried`,
  };
}

export default async function handler(req: Request) {
  const card = await preview(req);
  const date = card.date ? `${card.role ? 'Week ending' : 'Reading of'} ${card.date}` : '';
  const ink = '#07172a', paper = '#fbf7ed', amber = '#f5c463', muted = '#c3ccda';
  const block = (style: React.CSSProperties, ...children: React.ReactNode[]) =>
    h('div', { style: { display: 'flex', ...style } }, ...children);
  const el = block(
    {
      boxSizing: 'border-box',
      width: 1200,
      height: 630,
      flexDirection: 'column',
      backgroundColor: ink,
      color: paper,
      padding: '54px 68px',
      justifyContent: 'space-between',
      fontFamily: 'sans-serif',
    },
    block(
      { justifyContent: 'space-between', alignItems: 'center' },
      block({ fontSize: 26, letterSpacing: 4, color: amber, fontWeight: 700 }, 'PULSE BY FRACTIONL'),
      block({ fontSize: 28, color: paper }, date),
    ),
    block(
      { flexDirection: 'column' },
      block({ fontSize: 62, fontWeight: 700, letterSpacing: -2 }, card.heading),
      card.value
        ? block(
          { alignItems: 'baseline' },
          block({ fontSize: 174, fontWeight: 700, color: amber, lineHeight: 1.12 }, card.value),
          block({ fontSize: 35, color: muted, marginLeft: 16 }, 'of 100'),
        )
        : null,
      block({ fontSize: 40, marginTop: 8, color: card.value ? paper : amber }, card.caption),
    ),
    block(
      { borderTop: '2px solid #465469', paddingTop: 24, fontSize: 26, color: muted, justifyContent: 'space-between' },
      block({}, card.note),
      block({}, 'pulse.fractionl.ai'),
    ),
  );
  // Passing a header through ImageResponse options appends to the
  // library's one-year immutable default. Replace that default in place.
  const image = new ImageResponse(el, { width: 1200, height: 630 });
  image.headers.set('Cache-Control', card.date ? publicationCache(card.date) : 'no-store');
  return image;
}
