import { ChevronDown, ExternalLink, X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Dates } from '@/components/Dates';
import { useMediaQuery } from '@/hooks/use-mobile';
import { useVisualViewport } from '@/hooks/useVisualViewport';
import { SUPABASE_FUNCTIONS_URL } from '@/lib/supabase';

interface MethodologyDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  date?: string;
  link?: number;
  archived?: boolean;
  weights: {
    demand: number;
    supply: number;
    culture: number;
  };
}

const SCORE_BANDS = [
  ['75-100', 'Surging', 'Very strong activity'],
  ['60-74', 'Growing', 'Strong activity'],
  ['45-59', 'Stable', 'Middle range'],
  ['30-44', 'Cooling', 'Below the middle range'],
  ['0-29', 'Contracting', 'Weak activity'],
];

const percent = (weight: number) => Number((weight * 100).toFixed(1));
const MethodologyContent = ({ weights, date, link, archived }: Pick<MethodologyDrawerProps, 'weights' | 'date' | 'link' | 'archived'>) => (
  <div className="pulse-method-content">
    <section className="pulse-method-lead" aria-labelledby="method-overview-heading">
      <span>In plain English</span>
      <h3 id="method-overview-heading">One score for current market conditions</h3>
      {archived && <p>Your reading predates this method. <a href="/changelog">Check the historical changes</a> before comparing it with a later day.</p>}
      <p>Pulse combines US hiring, executive availability and market attention on a scale of 0 to 100. It has yet to pass validation against an outside measure. It cannot predict fees or future hiring.</p>
      <p className="pulse-method-links"><a href="/methodology">Full methodology</a> &middot; <a href="/changelog">Changelog</a> &middot; <a href="/answers/how-to-cite-the-fractional-working-index">How to cite</a></p>
    </section>

    <section className="pulse-method-section" aria-labelledby="method-measures-heading">
      <div className="pulse-method-section-heading">
        <span>01</span>
        <h3 id="method-measures-heading">What goes into the score</h3>
      </div>
      <p className="pulse-method-context"><Dates>{date ? `Weights on ${date}.` : 'Standard weights.'}
        {link != null && ` The fixed adjustment of ${link} points links this series to the method used before 26 October 2026.`}
        {weights.supply === 0 && ' Supply was unmeasured. Its weight passed to the two measured pillars.'}
      </Dates></p>
      <div className="pulse-method-measures">
        <article>
          <div><span>Hiring demand</span><strong>{percent(weights.demand)}%</strong></div>
          <p>US postings for six executive roles plus SEC Form D filings for financing context.</p>
        </article>
        <article>
          <div><span>Executive availability</span><strong>{percent(weights.supply)}%</strong></div>
          <p>Professional services business applications, incorporated self-employment and an estimate of LinkedIn profiles naming fractional roles.</p>
        </article>
        <article>
          <div><span>Market interest</span><strong>{percent(weights.culture)}%</strong></div>
          <p>NewsAPI, Hacker News, Wikipedia pageviews and Google Trends search interest.</p>
        </article>
      </div>
    </section>

    <section className="pulse-method-section" aria-labelledby="method-bands-heading">
      <div className="pulse-method-section-heading">
        <span>02</span>
        <h3 id="method-bands-heading">How to read the score</h3>
      </div>
      <div className="pulse-method-bands">
        {SCORE_BANDS.map(([range, label, meaning]) => (
          <div key={label}>
            <span>{range}</span>
            <strong>{label}</strong>
            <p>{meaning}</p>
          </div>
        ))}
      </div>
    </section>

    <section className="pulse-method-section" aria-labelledby="technical-details-heading">
      <div className="pulse-method-section-heading">
        <span>03</span>
        <h3 id="technical-details-heading">Technical details</h3>
      </div>
      <div className="pulse-method-details">
        <details>
          <summary>Sources and weightings <ChevronDown aria-hidden="true" /></summary>
          <div>
            <p><strong>Demand</strong> uses Adzuna and Google Jobs for six US roles, plus SEC Form D technology filings. The filings have no proven link to future hiring.</p>
            <p><strong>Availability</strong> uses Census business applications in professional services, BLS incorporated self-employment and the 14-day median of a LinkedIn profile estimate.</p>
            <p><strong>Interest</strong> combines NewsAPI, Hacker News, Wikipedia and Google Trends.</p>
            <p>Up to ten inputs vote. Four more contribute to coverage only. They are BLS openings and wages, FRED jobless claims, Census ACS self-employment and OpenAlex research. Earlier published readings retain their original method.</p>
          </div>
        </details>
        <details>
          <summary>How different data is put on the same scale <ChevronDown aria-hidden="true" /></summary>
          <div>
            <p>Each source uses different units. Pulse converts them to a common 0-100 scale before combining them.</p>
            <ul>
              <li>Job postings use a log scale, where 200 listings equals 100.</li>
              <li>SEC filings use a linear scale, where 800 technology filings over 90 days equals 50.</li>
              <li>News uses a square-root scale to reduce the effect of viral spikes.</li>
              <li>Google Trends uses the previous 28 calendar days. It needs at least seven measured days with some variation.</li>
              <li>The two official availability series use a trailing 36-month baseline. The LinkedIn proxy uses a log scale.</li>
            </ul>
          </div>
        </details>
        <details>
          <summary>Data quality checks and limitations <ChevronDown aria-hidden="true" /></summary>
          <div>
            <p>Pulse holds readings more than three standard deviations from recent observations for confirmation. From 24 December 2026, the minimum spread for Google Trends is one standardised unit. Each source gets one vote within its pillar. Most can use the last observation within seven days, including the reading date. The profile estimate uses a 14-day window.</p>
            <p>The band beside the score shows how much the reading depends on which sources voted. Data coverage shows the weighted share of inputs that arrived. Neither shows prediction accuracy.</p>
            <p>Roles compare two consecutive seven-day windows. The headline compares readings exactly 30 days apart. Missing comparisons stay unavailable.</p>
          </div>
        </details>
        <details>
          <summary>Update schedule and missing data <ChevronDown aria-hidden="true" /></summary>
          <div>
            <p>Collection is scheduled for 06:00 UTC. At 08:00 a second run asks once more for any input that stored nothing, where a retry is safe. It never changes a reading already published that day. The daily reading is due by 09:00 UTC.</p>
            <p>If supply is missing, the other two pillars share its weight proportionally. The current method requires both demand and market interest.</p>
          </div>
        </details>
      </div>
    </section>
  </div>
);

const MethodologyFooter = () => (
  <footer className="pulse-method-footer">
    <a href="/methodology" aria-label="Read the full methodology">
      <span><span className="pulse-method-verb">Read the full </span>methodology</span>
    </a>
    <a href={`${SUPABASE_FUNCTIONS_URL}/fwi-api/current`} target="_blank" rel="noreferrer" aria-label="View the current raw data">
      <span><span className="pulse-method-verb">View the </span>current raw data</span>
      <ExternalLink aria-hidden="true" />
    </a>
  </footer>
);

const MethodologyDrawer = ({ open, onOpenChange, weights, date, link, archived }: MethodologyDrawerProps) => {
  const isCompact = useMediaQuery('(max-width: 1023.98px)');
  const visualViewport = useVisualViewport(open && isCompact);
  const scroller = useRef<HTMLDivElement>(null);
  const compactViewportStyle = isCompact && visualViewport.height
    ? { height: visualViewport.height, maxHeight: visualViewport.height, top: visualViewport.offsetTop }
    : undefined;

  // Reflow the same dialog. Replacing the drawer with a different component
  // on rotation discarded the expanded sections and reset the scroll position.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (open && focused instanceof HTMLElement && scroller.current?.contains(focused)) {
      focused.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [open, isCompact, visualViewport.height]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="pulse-overlay-backdrop fixed inset-0" />
        <Dialog.Content
          className={`pulse-overlay-theme pulse-method-surface ${isCompact ? 'pulse-method-drawer' : 'pulse-method-sheet'}`}
          style={compactViewportStyle}
        >
          <header className="pulse-overlay-header">
            <div>
              <Dialog.Title>Sources and methods</Dialog.Title>
              <Dialog.Description>How to read the evidence and its limits.</Dialog.Description>
            </div>
            <Dialog.Close className="pulse-overlay-close" aria-label="Close sources and methods">
              <X aria-hidden="true" />
            </Dialog.Close>
          </header>
          <div ref={scroller} className="pulse-method-scroll" role="region" aria-label="Calculation and sources" tabIndex={0}>
            <MethodologyContent weights={weights} date={date} link={link} archived={archived} />
          </div>
          <MethodologyFooter />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default MethodologyDrawer;
