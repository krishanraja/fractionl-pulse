import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import SiteFooter from '@/components/layout/SiteFooter';

type Action = 'public' | 'partner' | 'enterprise';

const contact = 'hello@krishraja.com';
const makeLink = (action: Action) => {
  if (action === 'public') return '/';
  const subject = action === 'partner' ? 'Pulse Benchmark Partner' : 'Pulse enterprise benchmark fit';
  const body = [
    'I would like to discuss whether my firm qualifies.',
    '',
    'Firm and website',
    'Countries and executive roles covered',
    'Approximate number of engagements per year',
    'How we track engagements',
    'One recurring decision we want to improve',
    '',
    'Please leave out names of clients or candidates, placement records, fees and attachments.',
  ].join('\r\n');
  return `mailto:${contact}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
};

const TIERS: Array<{
  name: string;
  price: string;
  cadence: string;
  status: string;
  blurb: string;
  features: string[];
  cta: string;
  action: Action;
  highlight: boolean;
}> = [
  {
    name: 'Public instrument',
    price: '£0',
    cadence: 'forever',
    status: 'Live',
    blurb: 'Follow US fractional leadership signals, check the evidence and cite the dated reading.',
    features: [
      'Current FWI and all three components',
      '12-month public API history and six role-demand views',
      'Weekly brief and evidence detail',
      'Public REST API and hosted MCP tools',
      'No account required to read or cite',
    ],
    cta: 'Read the market',
    action: 'public',
    highlight: true,
  },
  {
    name: 'Founding Benchmark Partner',
    price: '£1,500',
    cadence: 'Proposed 90-day pilot',
    status: 'Application only · up to 10 firms',
    blurb: 'For US or UK specialists placing 50+ fractional or interim leaders a year across multiple roles, with an ATS, CRM or structured records.',
    features: [
      'Review data rights, fields and quality first',
      'Test one measure, such as the share of CFO searches filled within 30 days',
      'Review pooled results with your team',
      'If coverage or privacy checks fail, review data gaps only. No peer figures.',
      'Pilot fee credited if an annual plan launches',
    ],
    cta: 'Apply as a partner by email',
    action: 'partner',
    highlight: false,
  },
  {
    name: 'Enterprise and portfolio',
    price: 'From £15k',
    cadence: 'per year',
    status: 'Conditional release',
    blurb: 'Custom cohorts for multi-company talent portfolios after the benchmark reaches sufficient coverage.',
    features: [
      'Custom role, geography, or portfolio cohorts',
      'Up to 25 seats and contracted service level',
      'Proprietary benchmark exports and embed rights',
      'Requires at least 1,500 verified engagements',
      'Every cohort must pass privacy thresholds',
    ],
    cta: 'Discuss future fit by email',
    action: 'enterprise',
    highlight: false,
  },
];

// The build can render the complete public offer without loading account
// state. Only the interactive page inserts the optional key manager.
export default function PublicOffers({ children }: { children?: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <main className="container-width px-4 py-8 [overflow-wrap:anywhere] sm:py-12">
        <Link
          to="/"
          className="mb-8 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft size={15} aria-hidden="true" /> Back to the index
        </Link>

        <header className="mx-auto mb-10 max-w-2xl text-center">
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            Pulse by Fractionl
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            A free public index and a private benchmark pilot
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-sm leading-6 text-muted-foreground">
            A slow month raises a question for placement firms. Is the market shifting, or are searches taking longer at your firm? The public index tracks hiring signals. The proposed pilot tests whether a private comparison could help.
          </p>
        </header>

        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 lg:grid-cols-3">
          {TIERS.map((tier) => (
            <article
              id={tier.action}
              key={tier.name}
              aria-labelledby={`${tier.action}-title`}
              tabIndex={-1}
              className={`glass-card relative flex min-w-0 scroll-mt-5 flex-col p-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${tier.highlight ? 'ring-2 ring-primary/50' : ''}`}
            >
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <span className="rounded-full border border-border/70 bg-background/50 px-2.5 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  {tier.status}
                </span>
                {tier.highlight && (
                  <span className="text-xs font-semibold uppercase tracking-[0.12em] text-primary">
                    Start here
                  </span>
                )}
              </div>

              <h2 id={`${tier.action}-title`} className="text-base font-semibold text-foreground">{tier.name}</h2>
              <div className="mb-2 mt-2 flex flex-wrap items-baseline gap-2">
                <span className="text-3xl font-bold tracking-tight text-foreground">{tier.price}</span>
                <span className="text-xs text-muted-foreground">{tier.cadence}</span>
              </div>
              <p className="mb-5 min-h-12 text-xs leading-5 text-muted-foreground">{tier.blurb}</p>

              <ul className="flex-1 space-y-2.5">
                {tier.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2 text-xs leading-5 text-foreground/80">
                    <Check size={14} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>

              {tier.action !== 'public' && (
                <p className="mt-5 text-xs leading-5 text-muted-foreground">
                  Share the decision you face and an approximate annual volume. <strong className="text-foreground">Do not send records, personal details or fees.</strong>
                </p>
              )}
              <Button
                asChild
                variant={tier.highlight ? 'default' : 'outline'}
                className="mt-6 h-auto min-h-11 w-full whitespace-normal text-center lg:h-auto"
              >
                {tier.action === 'public'
                  ? <Link to="/">{tier.cta}</Link>
                  : <a href={makeLink(tier.action)}>{tier.cta}</a>}
              </Button>
              {tier.action !== 'public' && (
                <p className="mt-3 text-xs leading-5 text-muted-foreground">
                  Review and send in your mail app, or write to <span className="select-all text-foreground">{contact}</span>.
                </p>
              )}
            </article>
          ))}
        </div>

        {children ?? (
          <p id="api" className="mx-auto mt-6 max-w-2xl text-center text-sm">
            The REST API and MCP tools are free. Enable JavaScript to manage an optional API key.
          </p>
        )}

        <div className="mx-auto mt-8 max-w-2xl text-center text-xs leading-5 text-muted-foreground">
          <p>The pilot is a proposed offer. A paid annual membership is unavailable.</p>
          <p>Membership requires ten active partners and 500 verified engagements in twelve months. Every published comparison also needs adequate coverage, independent firms and privacy checks.</p>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
