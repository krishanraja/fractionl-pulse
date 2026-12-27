import type { CSSProperties, ReactNode } from 'react';

import { ZONES, vars } from './zones';

/** A zone is always a word and a shape, never a colour. */
export function ZoneShape({ name }: { name: string }) {
  return <i className={`pl-shape pl-shape-${name.toLowerCase()}`} aria-hidden="true" />;
}

const TENS = Array.from({ length: 11 }, (_, k) => k * 10);
const EDGES = [30, 45, 60, 75];

/** The numbered rule along the top of a plot. `zones` prints the five names over it. */
export function Ruler({ current, zones = false, gutter }: { current?: string | null; zones?: boolean; gutter?: ReactNode }) {
  return (
    <div className={`pl-row pl-row-ruler${zones ? ' has-zones' : ''}`}>
      <div className="pl-g">{gutter}</div>
      <div className="pl-c pl-ruler">
        {zones && (
          <ol className="pl-zones" aria-label="Scale">
            {ZONES.map(zone => (
              <li key={zone.name} style={vars({ '--a': zone.from, '--b': zone.to })}
                className={zone.name === current ? 'is-current' : undefined}
                aria-current={zone.name === current ? 'true' : undefined}>
                <span>{zone.name === current && <ZoneShape name={zone.name} />}{zone.name}</span>
              </li>
            ))}
          </ol>
        )}
        <div className="pl-nums" aria-hidden="true">
          {TENS.map(n => (
            <span key={n} style={vars({ '--v': n })}
              className={n === 0 ? 'is-first' : n === 100 ? 'is-last' : undefined}>{n}</span>
          ))}
        </div>
        <svg className="pl-ticks" aria-hidden="true" focusable="false">
          {Array.from({ length: 21 }, (_, k) => k * 5).map(n => (
            <line key={n} x1={`${n}%`} x2={`${n}%`} y1={EDGES.includes(n) ? 0 : n % 10 === 0 ? 4 : 9} y2="14"
              className={EDGES.includes(n) ? 'is-edge' : undefined} />
          ))}
        </svg>
      </div>
    </div>
  );
}

/**
 * The plotted field under a ruler: zone tones, an optional band column, an
 * optional needle line, and the printed grid. Rows inside it are transparent,
 * so one field is one continuous sheet however many rows it holds.
 */
export function Field({ grid = 'fives', band, needle, average, list, children }: {
  grid?: 'none' | 'edges' | 'tens' | 'fives';
  band?: { low: number; high: number } | null;
  needle?: number | null;
  average?: number | null;
  /** The id of the heading that names these rows, when they are read one at a time as a list. */
  list?: string;
  children: ReactNode;
}) {
  const lines = grid === 'none' ? [] : grid === 'edges' ? EDGES
    : Array.from({ length: grid === 'tens' ? 11 : 21 }, (_, k) => k * (grid === 'tens' ? 10 : 5)).concat(grid === 'tens' ? [45, 75] : []);
  return (
    <div className="pl-field" role={list && 'list'} aria-labelledby={list}>
      <div className="pl-sheet" aria-hidden="true">
        {band && <i className="pl-band" style={vars({ '--a': band.low, '--b': band.high })} />}
        {lines.length > 0 && (
          <svg className="pl-grid" focusable="false">
            {lines.map(n => (
              <line key={n} x1={`${n}%`} x2={`${n}%`} y1="0" y2="100%"
                className={EDGES.includes(n) ? 'is-edge' : n % 10 === 0 ? 'is-ten' : 'is-five'} />
            ))}
          </svg>
        )}
        {needle != null && <i className="pl-needle-line" style={vars({ '--v': needle })} />}
        {average != null && <i className="pl-average" style={vars({ '--v': average })} />}
      </div>
      {children}
    </div>
  );
}

export function Row({ className = '', gutter, children, role }: {
  className?: string; gutter?: ReactNode; children?: ReactNode; role?: string;
}) {
  return (
    <div className={`pl-row ${className}`} role={role}>
      <div className="pl-g">{gutter}</div>
      <div className="pl-c">{children}</div>
    </div>
  );
}

/** A mark on the scale. Shapes carry the kind, so a print in one ink still reads. */
export function Mark({ v, kind = 'dot', hollow = false, size }: {
  v: number; kind?: 'dot' | 'diamond' | 'tick' | 'bar'; hollow?: boolean; size?: 'small' | 'large';
}) {
  return <span className={`pl-mark pl-mark-${kind}${hollow ? ' is-hollow' : ''}${size ? ` is-${size}` : ''}`}
    style={vars({ '--v': v })} aria-hidden="true" />;
}

export function Whisker({ low, high, strong = false }: { low: number; high: number; strong?: boolean }) {
  return <span className={`pl-whisker${strong ? ' is-strong' : ''}`} style={vars({ '--a': low, '--b': high })} aria-hidden="true" />;
}

/** The large figure hangs from the ruler at its own value. Near either end it
 *  stays inside the sheet: the clamp is in CSS, measured in the figure's own digits. */
export function Numeral({ value, missing = false, className = '' }: { value: number | string | null; missing?: boolean; className?: string }) {
  const text = value === null || missing ? '--' : String(value);
  return (
    <>
      {!missing && value !== null && <i className="pl-needle" aria-hidden="true" />}
      <strong key={text} className={`pl-num${missing || value === null ? ' is-none' : ''}${text.length > 3 ? ' is-long' : ''}${className ? ` ${className}` : ''}`} style={vars({ '--digits': text.length })}>{text}</strong>
    </>
  );
}
