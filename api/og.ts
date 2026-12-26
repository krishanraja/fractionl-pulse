// Link previews have the same publication rules as the crawlable page. A
// pinned image may age out, but may never switch dates, roles or numbers.
import React from 'react';
import { ImageResponse } from '@vercel/og';
import { currentSnapshot } from '../supabase/functions/_shared/public-reading.ts';
import { roleSnapshot } from '../supabase/functions/_shared/public-roles.ts';
import { ROLES } from '../supabase/functions/_shared/role-windows.ts';
import { publicationCache } from '../supabase/functions/_shared/reading.ts';
import { BOLD, REGULAR } from './_card-fonts.ts';

export const config = { runtime: 'edge' };
const API = 'https://dtlcprcpvdomrehbejhw.supabase.co/functions/v1/';
const h = React.createElement;
type Card = { heading: string; value: string; caption: string; note: string; date?: string; role: boolean; band?: { low: number; high: number } };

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
    band: market.band,
    caption: `${market.label} · Band ${market.band.low} to ${market.band.high}`,
    note: `${
      Math.round(market.coverage * 100)
    }% weighted coverage · ${market.votes} votes · ${market.carried.length} carried`,
  };
}

export default async function handler(req: Request) {
  const card = await preview(req);
  const date = card.date ? `${card.role ? 'Week ending' : 'Reading of'} ${card.date}` : '';
  // The card is the top of the page: the reading hangs at its own value on the 0 to 100 scale.
  const ink = '#0a1b3d', paper = '#f8dedb', tone = '#f2ccc6', band = '#e6aca6', soft = '#37416b', grid = '#cb645d';
  const WIDTH = 1088, TOP = 236, FIELD = 268, SIZE = 268;
  const at = (points: number) => Math.round(points / 100 * WIDTH);
  const block = (style: React.CSSProperties, ...children: React.ReactNode[]) =>
    h('div', { style: { display: 'flex', ...style } }, ...children);
  const place = (style: React.CSSProperties, ...children: React.ReactNode[]) =>
    block({ position: 'absolute', ...style }, ...children);
  const zones = [['Contracting', 0, 30], ['Cooling', 30, 45], ['Stable', 45, 60], ['Growing', 60, 75], ['Surging', 75, 100]] as const;
  const value = card.value ? Number(card.value) : null;
  // B612's figures are all half the type size wide, less the tracking.
  const half = card.value.length * SIZE * 0.445 / 2;
  const centre = value === null ? 0 : Math.min(WIDTH - half, Math.max(half, at(value)));
  const el = block(
    { position: 'relative', width: 1200, height: 630, backgroundColor: paper, color: ink, fontFamily: 'B612', letterSpacing: -0.2 },
    place({ left: 56, top: 42, alignItems: 'center' },
      block({ position: 'relative', width: 44, height: 20 },
        place({ left: 0, top: 8, width: 44, height: 4, backgroundColor: ink }),
        place({ left: 0, top: 2, width: 4, height: 16, backgroundColor: ink }),
        place({ left: 40, top: 2, width: 4, height: 16, backgroundColor: ink }),
        place({ left: 17, top: 2, width: 16, height: 16, borderRadius: 8, backgroundColor: ink })),
      block({ fontSize: 28, fontWeight: 700, letterSpacing: -0.6, marginLeft: 12 }, 'Pulse by Fractionl')),
    place({ right: 56, top: 44, fontSize: 25, color: soft }, date),
    place({ left: 53, top: 88, fontSize: 80, lineHeight: 1, fontWeight: 700, letterSpacing: -3.4 }, card.heading),
    place({ left: 56, top: TOP, width: WIDTH, height: FIELD, borderTop: `3px solid ${ink}`, borderBottom: `3px solid ${ink}` },
      ...[30, 60].map(from => place({ left: at(from), top: 0, bottom: 0, width: at(15), backgroundColor: tone })),
      card.band ? place({ left: at(card.band.low), top: 0, bottom: 0, width: at(card.band.high - card.band.low), backgroundColor: band }) : null,
      ...[30, 45, 60, 75].map(n => place({ left: at(n), top: 0, bottom: 0, width: 1, backgroundColor: grid }))),
    ...zones.map(([name, from, to]) => place(
      { left: 56 + at(from), top: TOP - 38, width: at(to - from), justifyContent: 'center', fontSize: 23, lineHeight: 1,
        color: card.caption.startsWith(name) ? ink : soft, fontWeight: card.caption.startsWith(name) ? 700 : 400 }, name)),
    place({ left: 56, top: TOP - 38, fontSize: 23, lineHeight: 1, color: soft }, '0'),
    place({ right: 56, top: TOP - 38, fontSize: 23, lineHeight: 1, color: soft }, '100'),
    value === null ? null : place(
      { left: 56 + centre - 300, top: TOP + (card.band ? 14 : 28), width: 600, justifyContent: 'center', fontSize: SIZE, lineHeight: 0.8, fontWeight: 700, letterSpacing: -SIZE * 0.055 },
      card.value),
    card.band ? place({ left: 56 + at(card.band.low), top: TOP + FIELD - 31, width: Math.max(3, at(card.band.high - card.band.low)), height: 12, backgroundColor: ink }) : null,
    place({ left: 56, top: 524, fontSize: 36, lineHeight: 1, fontWeight: 700, letterSpacing: -1 }, card.caption),
    place({ left: 56, right: 56, top: 576, justifyContent: 'space-between', fontSize: 24, lineHeight: 1, color: soft },
      block({}, card.note), block({}, 'pulse.fractionl.ai')),
  );
  // Passing a header through ImageResponse options appends to the
  // library's one-year immutable default. Replace that default in place.
  const image = new ImageResponse(el, {
    width: 1200,
    height: 630,
    fonts: [
      { name: 'B612', data: REGULAR, weight: 400, style: 'normal' },
      { name: 'B612', data: BOLD, weight: 700, style: 'normal' },
    ],
  });
  image.headers.set('Cache-Control', card.date ? publicationCache(card.date) : 'no-store');
  return image;
}
