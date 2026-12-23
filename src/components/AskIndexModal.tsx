import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Loader2, MessageCircleQuestion, X } from 'lucide-react';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle,
} from '@/components/ui/dialog';
import { useVisualViewport } from '@/hooks/useVisualViewport';
import { useMediaQuery } from '@/hooks/use-mobile';
import { emitEvent } from '@/lib/attribution';
import { SUPABASE_FUNCTIONS_URL } from '@/lib/supabase';
import type { Basis } from '../../supabase/functions/_shared/interpretation.ts';
import {
  checkedAnswer, questionRole, readAnswerStream, type Answer,
} from '../../supabase/functions/_shared/verdict.ts';

const SUGGESTIONS = [
  'I am a fractional CMO in the US. Should I raise my rates?',
  'I am a fractional CFO. Is this a good time to find new clients?',
  'I run a boutique agency. Should I hire more fractional executives this quarter?',
];
type Submission = { revision: string; role: string | null };
type Review = { state: 'needed' | 'checking' | 'same' | 'failed' | 'ready'; rejected?: string };
const interrupted = 'We couldn’t verify a complete answer. Your question is still here. Try again when you’re ready.';

interface AskIndexModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultRole?: string | null;
  initialPrompt?: string;
  basis?: Basis | null;
  onRefreshReading: () => Promise<Basis | null>;
}

export default function AskIndexModal({ open, onOpenChange, defaultRole, initialPrompt = '', basis, onRefreshReading }: AskIndexModalProps) {
  const [input, setInput] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failure, setFailure] = useState('');
  const [submitted, setSubmitted] = useState<Submission | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const pendingCheck = useRef<Promise<Basis | null> | null>(null);
  const [rateUntil, setRateUntil] = useState(0);
  const [streaming, setStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);
  const followAnswer = useRef(false);

  const isCompact = useMediaQuery('(max-width: 1023.98px)');
  const visualViewport = useVisualViewport(open);
  const cramped = visualViewport.height != null && visualViewport.height <= 330;
  const compactViewportStyle = isCompact && visualViewport.height
    ? { height: visualViewport.height, maxHeight: visualViewport.height, top: visualViewport.offsetTop }
    : undefined;
  // A preference change in another tab must not relabel an existing answer.
  // A submitted role of null means the overall market.
  const role = submitted ? submitted.role : questionRole(input, defaultRole);
  const revision = JSON.stringify(basis ?? null);
  const obsolete = !basis || Boolean(submitted && revision !== submitted.revision);
  const checking = review?.state === 'checking';
  const needsReading = obsolete || Boolean(review && review.state !== 'ready');
  const busy = streaming && !needsReading;
  const limited = rateUntil > Date.now();
  const asked = Boolean(submitted || review || obsolete || limited);
  const cannotSubmit = needsReading || limited || busy;
  const retryTime = limited ? new Date(rateUntil).toISOString().slice(11, 19) : '';
  const message = limited
    ? `This connection has reached the hourly limit. Try again at ${retryTime} UTC. Your question is still here.`
    : failure;

  useEffect(() => {
    followAnswer.current = false;
    setInput(open ? initialPrompt : '');
    setSubmitted(null);
    setAnswer(null);
    setFailure('');
    setStreaming(false);
    setReview(null);
    return () => { pendingCheck.current = null; };
  }, [initialPrompt, open]);

  useEffect(() => {
    if (!open || !obsolete) return;
    setAnswer(null);
    setFailure('');
    setStreaming(false);
    setReview(previous => previous ?? { state: 'needed' });
  }, [open, obsolete]);

  useEffect(() => () => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, [open, revision]);

  useEffect(() => {
    if (!rateUntil) return;
    const timer = window.setTimeout(() => {
      setRateUntil(0);
      setSubmitted(null);
    }, Math.max(0, rateUntil - Date.now()) + 10);
    return () => window.clearTimeout(timer);
  }, [rateUntil]);

  useLayoutEffect(() => {
    if (!open || !asked || !followAnswer.current) return;
    // Focus before the dialog trap can announce its entire contents on a
    // fast reply. Never pull a reader back from the editor or Close.
    answerRef.current?.focus({ preventScroll: true });
    const frame = window.requestAnimationFrame(() => {
      if (!followAnswer.current) return;
      answerRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, asked, busy, review?.state]);

  const checkReading = async () => {
    if (pendingCheck.current) return;
    followAnswer.current = true;
    const rejected = review?.rejected;
    setReview({ state: 'checking', rejected });
    setAnswer(null);
    setFailure('');
    const pending = onRefreshReading();
    pendingCheck.current = pending;
    const next = await pending.catch(() => null);
    if (pending !== pendingCheck.current) return;
    pendingCheck.current = null;
    if (!next) return setReview({ state: 'failed', rejected });
    const updated = JSON.stringify(next);
    if (updated === rejected) return setReview({ state: 'same', rejected });
    // A successful check never resends a question on the reader's behalf.
    setSubmitted(previous => previous && { ...previous, revision: updated });
    setReview({ state: 'ready' });
  };

  const cancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setFailure('Request stopped. You can edit your question and ask again.');
  };

  const run = async (situation: string) => {
    const text = situation.trim();
    if (!basis || !text || text.length > 280 || cannotSubmit || abortRef.current) return;
    const selected = submitted ? submitted.role : questionRole(text, defaultRole);
    const controller = new AbortController();
    abortRef.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 44000);
    followAnswer.current = true;
    inputRef.current?.blur();
    setSubmitted({ revision, role: selected });
    setReview(null);
    setStreaming(true);
    setFailure('');
    setAnswer(null);
    try {
      const response = await fetch(`${SUPABASE_FUNCTIONS_URL}/fwi-verdict`, {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ situation: text, role: selected, basis }),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!response.ok) {
        if (response.status === 429) {
          const delay = Number(response.headers.get('Retry-After'));
          if (Number.isInteger(delay) && delay > 0 && delay <= 3600) setRateUntil(Date.now() + delay * 1000);
          else setFailure('This connection has reached the hourly limit. Please try again later.');
        } else if (response.status === 409) setReview({ state: 'needed', rejected: revision });
        else if (response.status === 503) setFailure('Ask is unavailable while we check the reading or usage limit. Try again later.');
        else setFailure(interrupted);
        return;
      }
      if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) throw new Error();
      const result = checkedAnswer(await readAnswerStream(response.body), basis, selected);
      if (!result) throw new Error();
      if (controller.signal.aborted) return;
      setAnswer(result);
      void emitEvent('activated', { via: 'verdict_line' });
    } catch {
      if (abortRef.current === controller) setFailure(interrupted);
    } finally {
      window.clearTimeout(timer);
      if (abortRef.current === controller) {
        if (controller.signal.aborted) setFailure('The answer took too long. Your question is still here.');
        abortRef.current = null;
        setStreaming(false);
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="pulse-overlay-theme pulse-ask-surface ph-no-capture" overlayClassName="pulse-overlay-backdrop"
        hideDefaultClose style={compactViewportStyle}
        onFocusCapture={event => {
          // The focus trap briefly parks focus on the dialog itself while
          // replacing pending content. Only a new control changes intent.
          if (event.currentTarget !== event.target) {
            followAnswer.current = Boolean(answerRef.current?.contains(event.target));
          }
        }}
        data-short={visualViewport.height != null && visualViewport.height <= 480 ? 'true' : undefined}>
        <header className="pulse-overlay-header">
          <div className="pulse-overlay-heading-mark" aria-hidden="true"><MessageCircleQuestion /></div>
          <div>
            <DialogTitle>Ask the Index</DialogTitle>
            <DialogDescription>OpenAI receives your question. Leave out names and confidential details.</DialogDescription>
          </div>
          <DialogClose className="pulse-overlay-close" aria-label="Close Ask the Index">
            <X aria-hidden="true" />
          </DialogClose>
        </header>

        <div className="pulse-ask-scroll">
          {!asked ? (
            <section className="pulse-ask-intro" aria-labelledby="ask-suggestions-heading">
              <p id="ask-suggestions-heading">Include your role, location and the decision you face. Or ask an example question.</p>
              <div className="pulse-ask-suggestions">
                {SUGGESTIONS.map(suggestion => (
                  <button key={suggestion} type="button" onClick={() => {
                    setInput(suggestion);
                    void run(suggestion);
                  }}>
                    <span>{suggestion}</span>
                    <ArrowRight aria-hidden="true" />
                  </button>
                ))}
              </div>
            </section>
          ) : (
            // A changed live region alone could leave a screen reader announcing
            // only “Answer”. Give the result its own focus target and description.
            <div key={busy || checking ? 'pending' : 'result'} ref={answerRef}
              className="pulse-ask-answer" role="region" aria-label="Answer" tabIndex={-1}
              aria-describedby="ask-feedback" aria-live="polite" aria-busy={busy || checking}>
              {checking ? <p id="ask-feedback" role="status">Checking the latest reading…</p> : needsReading ? (
                <>
                  <p id="ask-feedback" role="alert">{review?.state === 'failed'
                    ? 'We couldn’t verify the latest reading. Your question is still here.'
                    : review?.state === 'same'
                    ? 'The new reading is still unavailable. Try again in a moment.'
                    : 'The reading changed. Refresh it before asking again.'}</p>
                  <button className="pulse-note-link" type="button" onClick={checkReading}>Refresh reading</button>
                </>
              ) : busy ? (
                <>
                  <p id="ask-feedback" role="status">Checking the evidence and preparing your answer…</p>
                  <button className="pulse-note-link" type="button" onClick={cancel}>Stop request</button>
                </>
              ) : message ? <p id="ask-feedback" role="alert">{message}</p> : review?.state === 'ready' && basis ? (
                <p id="ask-feedback" role="status">Updated reading for {basis.date}. The FWI is {basis.fwi_score} ({basis.band.low} to {basis.band.high}). Review your question and send it again.</p>
              ) : answer ? (
                <>
                  <dl>
                    <dt>Fact</dt>
                    <dd id="ask-feedback">{answer.fact}</dd>
                    <dt>Interpretation</dt>
                    <dd>{answer.interpretation}</dd>
                    <dt>Action</dt>
                    <dd>{answer.action}</dd>
                  </dl>
                  <small>AI interpretation can be mistaken. Check the evidence before making a decision.</small>
                </>
              ) : null}
            </div>
          )}
        </div>

        <form className="pulse-ask-composer" onSubmit={event => {
          event.preventDefault();
          void run(input);
        }}>
          <label className={cramped ? 'sr-only' : undefined} htmlFor="ask-index-situation">What are you deciding?</label>
          <div>
            <input ref={inputRef} id="ask-index-situation" value={input} readOnly={busy}
              onChange={event => {
                setInput(event.target.value);
                setAnswer(null);
                setFailure('');
                setSubmitted(null);
                if (review?.state === 'ready') setReview(null);
              }} placeholder={cramped ? 'What are you deciding?' : 'Should I raise my rates?'}
              maxLength={280} autoFocus autoComplete="off" enterKeyHint="go" aria-describedby="ask-context" />
            <button type="submit" disabled={cannotSubmit || !input.trim()} aria-label="Ask the Index">
              {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
            </button>
          </div>
          <small id="ask-context"><span>{role ?? 'Overall market'}</span> {input.length}/280</small>
        </form>
      </DialogContent>
    </Dialog>
  );
}
