import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import PageTop from '@/components/layout/PageTop';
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
    <div className="pl-root pl-page">
      <PageTop />
      <main className="pl-main [overflow-wrap:anywhere]">
        <header className="pl-viewhead">
          <h1>A free public index and a private benchmark pilot</h1>
          <div className="pl-lede-deck">
            <p className="pl-scope">Pulse by Fractionl</p>
            <p>A slow month raises a question for placement firms. Is the market shifting, or are searches taking longer at your firm? The public index tracks hiring signals. The proposed pilot tests whether a private comparison could help.</p>
          </div>
        </header>

        <div className="pl-offers">
          {TIERS.map((tier) => (
            <article
              id={tier.action}
              key={tier.name}
              aria-labelledby={`${tier.action}-title`}
              tabIndex={-1}
              className={`pl-offer${tier.highlight ? ' is-open' : ''}`}
            >
              <p className="pl-offer-status">
                <span><i className={`pl-state${tier.highlight ? ' is-on' : ''}`} aria-hidden="true" />{tier.status}</span>
                {tier.highlight && <span>Start here</span>}
              </p>

              <h2 id={`${tier.action}-title`}>{tier.name}</h2>
              <p className="pl-offer-price">
                <strong>{tier.price}</strong>
                <span>{tier.cadence}</span>
              </p>
              <p className="pl-offer-blurb">{tier.blurb}</p>

              <ul>
                {tier.features.map((feature) => <li key={feature}>{feature}</li>)}
              </ul>

              {tier.action !== 'public' && (
                <p className="pl-offer-note">
                  Share the decision you face and an approximate annual volume. <strong>Do not send records, personal details or fees.</strong>
                </p>
              )}
              {tier.action === 'public'
                ? <Link className="pl-btn" to="/">{tier.cta}</Link>
                : <a className="pl-btn pl-btn-line" href={makeLink(tier.action)}>{tier.cta}</a>}
              {tier.action !== 'public' && (
                <p className="pl-offer-note">
                  Review and send in your mail app, or write to <span className="select-all">{contact}</span>.
                </p>
              )}
            </article>
          ))}
        </div>

        {children ?? (
          <p id="api" className="pl-offer-terms">
            The REST API and MCP tools are free. Enable JavaScript to manage an optional API key.
          </p>
        )}

        <div className="pl-offer-terms">
          <p>The pilot is a proposed offer. A paid annual membership is unavailable.</p>
          <p>Membership requires ten active partners and 500 verified engagements in twelve months. Every published comparison also needs adequate coverage, independent firms and privacy checks.</p>
        </div>
      </main>

      <SiteFooter variant="instrument" />
    </div>
  );
}
