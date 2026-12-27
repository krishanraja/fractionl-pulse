import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { citation } from '@/lib/citation';
import { Dates } from '@/components/Dates';
import type { FWIData } from '@/lib/types';

// The sentence people copy is printed in full, once, directly under the
// reading, with the one button that copies it.
// While the reading is retrieved the band holds its room with a line of the citation's own length, hidden from every reader.
const SHAPE = 'Fractional Working Index (FWI), Pulse by Fractionl. 00 (band 00 to 00), Stable, as of 00 December 0000. Data coverage 00%.';
export function CitationRoom() {
  return (
    <section className="pl-cite" aria-hidden="true">
      <div className="pl-cite-in pl-cite-room">
        <p className="pl-cite-text">{SHAPE} <span className="pl-cite-link">https://pulse.fractionl.ai/<wbr /><span className="pl-cite-date">?week=0000-00-00</span></span></p>
        <span className="pl-btn pl-btn-reverse">Copy citation</span>
      </div>
    </section>
  );
}

export function CitationBand({ data }: { data: FWIData }) {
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
  if (!printed) return null;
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
  // The address closes the sentence. It is set apart so it can be read as an address.
  const cut = printed.lastIndexOf(' https://');
  const words = cut === -1 ? printed : printed.slice(0, cut);
  const address = cut === -1 ? null : printed.slice(cut + 1);
  // Where a narrow screen has to break it, it breaks before the date, never inside it.
  const query = address?.indexOf('?') ?? -1;
  return (
    <section className="pl-cite" aria-label="Citation">
      <div className="pl-cite-in">
        <p className="pl-cite-text"><Dates>{words}</Dates>{address && <> <span className="pl-cite-link">{query > 0 ? <>{address.slice(0, query)}<wbr /><span className="pl-cite-date">{address.slice(query)}</span></> : address}</span></>}</p>
        <button type="button" className="pl-btn pl-btn-reverse pulse-cite" onClick={copy}>
          <span aria-live="polite">{copied === printed ? 'Citation copied' : 'Copy citation'}</span>
        </button>
        {fallback && fallback.text === printed && (
          <label className="pl-manual-cite">
            Copy the selected citation manually. Clipboard access is unavailable.
            <textarea ref={manual} readOnly rows={4} onFocus={event => event.target.select()} value={fallback.text} />
          </label>
        )}
      </div>
    </section>
  );
}
