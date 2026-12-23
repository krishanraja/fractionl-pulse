import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { citation } from '@/lib/citation';
import { chartWeek } from '@/lib/dashboard';
import type { FWIData } from '@/lib/types';

const month = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
const position = (v: number) => `${v}%`;

export function RecentReadings({ data, mobile = false }: { data: FWIData; mobile?: boolean }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [fallback, setFallback] = useState<{ text: string } | null>(null);
  const manual = useRef<HTMLTextAreaElement>(null);
  const printed = citation(data);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 3000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  useLayoutEffect(() => {
    const field = manual.current;
    if (!field || !fallback) return;
    field.focus({ preventScroll: true });
    field.select();
    field.scrollTop = 0;
    field.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [fallback]);
  const copy = async () => {
    const text = citation(data);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setFallback(null);
    } catch {
      setCopied(null);
      // Refocus and reveal even if the same citation was refused twice.
      setFallback({ text });
    }
  };
  const points = chartWeek(data);
  const count = points.filter(p => p.value !== null).length;
  return (
    <figure className={mobile ? 'pulse-mobile-trend' : 'pulse-timeline'}>
      <figcaption className="pulse-section-kicker-row">
        <span>{count === 7 ? data.pinned ? 'Seven days to date' : 'Last seven days' : `${count} of 7 readings`}</span>
        {printed && (
          <button type="button" className="pulse-cite" onClick={copy}>
            {copied === printed ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            <span aria-live="polite">{copied === printed ? 'Citation copied' : 'Copy citation'}</span>
          </button>
        )}
      </figcaption>
      {fallback && fallback.text === printed && (
        <label className="pulse-manual-cite">
          Copy the selected citation manually. Clipboard access is unavailable.
          <textarea ref={manual} readOnly rows={4} onFocus={event => event.target.select()} value={fallback.text} />
        </label>
      )}
      <svg aria-hidden="true" focusable="false">
        {points.map(({ date, y, x }, index) => {
          if (y === null) return null;
          const prior = points[index - 1];
          return prior?.y != null && (
            <line key={date} x1={position(prior.x)} y1={position(prior.y)}
              x2={position(x)} y2={position(y)} className="pulse-chart-line" />
          );
        })}
        {points.map(({ date, y, x }, index) => y !== null && (
          <circle key={date} cx={position(x)} cy={position(y)} r={index === 6 ? 4 : 3}
            className={index === 6 ? 'pulse-chart-point is-current' : 'pulse-chart-point'} />
        ))}
      </svg>
      <ol className="pulse-timeline-labels">
        {points.map(({ date, value }) => (
          <li key={date}>
            <time dateTime={date}>{month.format(new Date(date))} <span>{Number(date.slice(-2))}</span></time>
            {value === null
              ? <><span aria-hidden="true">··</span><span className="sr-only">No verified reading</span></>
              : <strong>{value}</strong>}
          </li>
        ))}
      </ol>
      {count < 7 && <p className="pulse-gap-note">A gap means no verified reading for that date.</p>}
    </figure>
  );
}
