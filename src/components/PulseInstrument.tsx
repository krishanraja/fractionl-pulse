import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import fractionlLogo from '@/assets/fractionl-logo-ink.png';
import { useMediaQuery, usePrinting } from '@/hooks/use-mobile';
import { useRoleBreakdown } from '@/hooks/useRoleBreakdown';
import { FRACTIONAL_ROLES } from '@/hooks/useUserRole';
import { displayScore, formatDelta } from '@/lib/format';
import { readingCopy } from '@/lib/readingCopy';
import { label } from '../../supabase/functions/_shared/calculation.ts';
import type { FWIData } from '@/lib/types';
import { WeeklyRoleRoom, WeeklyRoleTable } from '@/components/WeeklyRoleTable';
import { Dates } from '@/components/Dates';
import { weeklyChange } from '@/lib/weeklyRole';
import { RecentReadings } from '@/components/RecentReadings';
import { ReadingHero } from '@/components/reading/ReadingHero';
import { CitationBand, CitationRoom } from '@/components/reading/CitationBand';
import { VoteChart } from '@/components/reading/VoteChart';
import { Field, Mark, Numeral, Row, Ruler, ZoneShape } from '@/components/scale/scale';
import { vars, zoneOf } from '@/components/scale/zones';
import { Arrow, BandMark } from '@/components/scale/icons';
import SiteFooter from '@/components/layout/SiteFooter';

interface PulseInstrumentProps {
  data: FWIData | null;
  refreshing: boolean;
  refreshFailed: boolean;
  isLoading: boolean;
  unavailable: boolean;
  stale: boolean;
  target: string | null;
  onLatest: () => void;
  activeTab: string;
  onTabChange: (tab: string) => void;
  role: string | null;
  roleFromLink: boolean;
  roleNotice: string;
  onRoleChange: (role: string) => void;
  onAsk: (prompt?: string) => void;
  onShowMethodology: () => void;
  onRefresh: () => void;
  isSignedIn: boolean;
  onSignOut: () => void;
  overlayOpen: boolean;
  secondaryContent?: ReactNode;
}

const PulseInstrument = ({
  data,
  refreshing,
  refreshFailed,
  isLoading,
  unavailable,
  stale,
  target,
  onLatest,
  activeTab,
  onTabChange,
  role,
  roleFromLink,
  roleNotice,
  onRoleChange,
  onAsk,
  onShowMethodology,
  onRefresh,
  isSignedIn,
  onSignOut,
  overlayOpen,
  secondaryContent,
}: PulseInstrumentProps) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [askPrompt, setAskPrompt] = useState('Should I raise my rates?');
  const [expandedCard, setExpandedCard] = useState<'changed' | 'means' | 'do' | null>(null);
  const roleWindow = useRoleBreakdown(data?.asOf ?? null);
  const { roles, isLoading: rolesLoading } = roleWindow;

  const mainRef = useRef<HTMLElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLElement>(null);
  const narrow = useMediaQuery('(max-width: 1023.98px)');
  const printing = usePrinting();
  const compact = narrow || printing;
  useEffect(() => {
    if (!menuOpen) return;
    if (!compact) { setMenuOpen(false); return; }
    menu.current?.querySelector('button')?.focus();
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target) &&
          !menuTrigger.current?.contains(event.target)) setMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setMenuOpen(false);
      menuTrigger.current?.focus();
    };
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [menuOpen, compact]);
  const retryRef = useRef<HTMLButtonElement>(null);
  const recoverFocus = useRef(false);
  useEffect(() => {
    if (unavailable || isLoading || !recoverFocus.current) return;
    recoverFocus.current = false;
    if (document.activeElement === document.body) mainRef.current?.focus();
  }, [isLoading, unavailable]);

  const score = data?.today.overall ?? null;
  const level = score === null ? 'Loading' : label(score);
  const band = { label: level, lower: level.toLowerCase(), className: `is-${level.toLowerCase()}` };
  const copy = data ? readingCopy(data) : null;
  const delta = data?.today.delta30d ?? null;
  const previous = data?.today.comparedWith;
  const deltaIsPositive = delta !== null && delta > 0;
  const movement = delta === null ? 'No 30-day comparison' : `${deltaIsPositive ? '+' : ''}${formatDelta(delta)} / 30 days`;
  const coverage = data ? Math.round(data.monthly.confidence[data.monthly.confidence.length - 1] * 100) : null;
  const receipt = data?.receipt;
  const pinned = target !== null;
  const estimated = data?.archiveSupply === 'simulated_estimate';
  const legacy = data && !receipt;
  const componentScore = (value: number) => legacy ? value.toFixed(1) : displayScore(value);
  const canAdvise = data?.basis && !stale && !refreshFailed;
  const activeRole = role ?? 'Fractional CFO';
  const selectedRole = roles.find((item) => item.label === activeRole) ?? null;
  const roleDemand = selectedRole ? displayScore(selectedRole.score) : null;
  const roleVsPeers = selectedRole?.vsRoleAverage;
  const roleDays = selectedRole?.observedDays;
  const evidence = selectedRole
    ? `${roleDays} of 7 days · ${selectedRole.sources.length} ${selectedRole.sources.length === 1 ? 'source' : 'sources'} · ${selectedRole.observations} ${selectedRole.observations === 1 ? 'observation' : 'observations'}`
    : null;

  const marketSentence = pinned
    ? `On ${target} the level was ${band.lower}.${estimated ? ' The index includes simulated supply.' : ''}`
    : stale || refreshFailed
    ? `The ${data?.asOf} reading was ${band.lower}. Check for an update before using it.`
    : copy?.band ?? '';
  const roleSentence = rolesLoading ? 'Checking role demand…'
    : roleWindow.failed ? 'The role comparison could not be loaded.'
    : !selectedRole ? `No verified role demand reading for ${activeRole} in this window.`
    : roleWindow.measured < 2 || roleVsPeers == null || roleWindow.average == null || roleDays === 1
    ? `There is too little evidence to compare ${activeRole} with other roles.`
    : `Over seven days, ${selectedRole.label} demand scored ${roleDemand} against an average of ${displayScore(roleWindow.average)} across ${roleWindow.measured} roles.`;
  const comparison = selectedRole && weeklyChange(selectedRole);
  const roleChange = isLoading || rolesLoading ? 'Retrieving'
    : !comparison ? 'Unavailable'
    : comparison.value === null ? comparison.text : `${comparison.text} vs prior week`;

  const decisionCue = !canAdvise
    ? pinned ? 'Use the latest reading to consider a decision today.' : 'Wait for a current reading before changing a hiring or pricing plan.'
    : coverage !== null && coverage < 75
    ? 'Coverage is limited. Check the missing inputs and compare with your own enquiries.'
    : band.label === 'Contracting' || band.label === 'Cooling'
    ? 'Check whether qualified enquiries have fallen in your own pipeline before changing capacity.'
    : band.label === 'Surging' || band.label === 'Growing'
    ? 'Check your proposal acceptance rate before changing price or capacity.'
    : 'Compare your recent enquiries and accepted proposals. This index cannot tell you what to charge.';

  const submitAsk = (event: FormEvent) => {
    event.preventDefault();
    if (!canAdvise || !askPrompt.trim()) return;
    onAsk(askPrompt);
  };

  // The router can commit after the key event. Focusing the outgoing
  // region reads the old score, even when the next screen is My role.
  const pendingFocus = useRef<{ view: string; day: string | null; from: Element | null } | null>(null);
  const focusView = () => {
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  };
  useLayoutEffect(() => {
    const request = pendingFocus.current;
    pendingFocus.current = null;
    if (!request || overlayOpen || request.view !== activeTab || request.day !== target) return;
    // A closed menu can return focus to the body. Leave a newer user
    // choice alone if they already moved to a different control.
    if (document.activeElement === request.from || document.activeElement === document.body) focusView();
  }, [activeTab, target, overlayOpen]);

  const selectTab = (tab: string) => {
    // Close from the trigger so a late collapse announcement cannot pull
    // focus back from the destination in Firefox with Orca.
    if (menuOpen) menuTrigger.current?.focus({ preventScroll: true });
    setMenuOpen(false);
    if (tab === activeTab) {
      focusView();
      return;
    }
    pendingFocus.current = { view: tab, day: target, from: document.activeElement };
    onTabChange(tab);
  };

  const roleKind = roleFromLink ? 'Role from link' : role ? 'Selected role' : 'Example role';
  const viewName = unavailable && activeTab !== 'data' ? 'Index reading unavailable'
    : activeTab === 'role' ? `${roleKind}, ${activeRole}`
    : activeTab === 'signals' ? 'Signal register'
    : activeTab === 'insights' ? 'Interpretation'
    : activeTab === 'data' ? 'Source status'
    : 'Fractional Working Index';

  const navItems = [
    { id: 'dashboard', label: 'Index' },
    { id: 'role', label: 'My role' },
    { id: 'signals', label: 'Signals' },
    { id: 'insights', label: 'Interpret', accessibleLabel: 'Interpret the index' },
    { id: 'data', label: 'Sources' },
  ];

  const demandNote = !data ? 'Retrieving' : data.today.demand.delta30d == null ? 'No 30-day comparison'
    : `${data.today.demand.delta30d > 0 ? '+' : ''}${formatDelta(data.today.demand.delta30d)} / 30d`;
  const supplyNote = !data ? 'Retrieving' : data.today.supply.score == null ? 'Not measured' : estimated ? 'Simulated estimate' : 'Market-wide';
  const cultureNote = !data ? 'Retrieving' : data.today.culture.score == null ? 'Not measured' : 'Market-wide';
  const market = [
    { name: 'Overall hiring demand', score: data?.today.demand.score ?? null, note: demandNote },
    { name: 'Executive availability', score: data?.today.supply.score ?? null, note: supplyNote },
    { name: 'Market interest', score: data?.today.culture.score ?? null, note: cultureNote },
  ];

  const rolePicker = (
    <label className="pl-pick pulse-role-select-label">
      <span className="sr-only">Choose role</span>
      <select value={role ?? ''} onChange={(event) => onRoleChange(event.target.value)}>
        <option value="" disabled>Choose role</option>
        {FRACTIONAL_ROLES.map((item) => <option key={item} value={item}>{item}</option>)}
      </select>
    </label>
  );

  const roleAsides = (
    <>
      {roleFromLink && role && (
        <button type="button" className="pl-note-link" onClick={event => {
          event.currentTarget.closest('section')?.querySelector('select')?.focus();
          onRoleChange(role);
        }}>Use as my role</button>
      )}
      {roleNotice && <p role="status" className="pl-role-note">{roleNotice}</p>}
      {roleWindow.failed && (
        <button type="button" className="pl-btn pl-btn-line" onClick={event => {
          if (roleWindow.isFetching) return;
          event.currentTarget.closest('section')?.querySelector('select')?.focus();
          roleWindow.retry();
        }} aria-disabled={roleWindow.isFetching}>
          {roleWindow.isFetching ? 'Checking roles…' : 'Retry role comparison'}
        </button>
      )}
    </>
  );

  const roleSay = (
    <div className={`pl-say${isLoading || rolesLoading ? ' is-pending' : ''}`}>
      <p role="status">{isLoading ? 'Loading the role and market comparison.' : roleSentence}</p>
      {roleWindow.from && (
        <p className="pl-evidence">
          <Dates>{`US postings · ${roleWindow.from} to ${roleWindow.asOf}${evidence ? ` · ${evidence}` : ''}`}</Dates>
        </p>
      )}
    </div>
  );

  // Market-wide figures sit on the same scale as the roles they are read beside.
  const marketRows = market.map(item => (
    <Row role="listitem" key={item.name} className="pl-row-market" gutter={<>
      <span className="pl-n">{item.name}</span>
      <b className="pl-val">{isLoading || item.score == null ? '--' : componentScore(item.score)}</b>
      <span className="pl-ch">{item.note}</span>
    </>}>
      {!isLoading && item.score != null && <Mark v={item.score} kind="diamond" />}
    </Row>
  ));

  // The role lens on the index: six roles and the market on one scale.
  const renderRoleLens = () => (
    <section className="pl-rolelens" aria-labelledby="role-lens-heading">
      <div className="pl-rolelens-head">
        <div className="pl-rolelens-name pulse-role-heading-row">
          <p className="pl-kind pulse-section-kicker" aria-live="polite">{roleKind}</p>
          <h2 id="role-lens-heading">{activeRole}</h2>
          <p className="pl-rolefig">
            <strong>{isLoading || rolesLoading ? '--' : roleDemand ?? '--'}</strong>
            <span><span>Demand for this role</span><small>{roleChange}</small></span>
          </p>
        </div>
        {roleSay}
        {rolePicker}
        {roleAsides}
      </div>
      <div className="pl-plot pl-plot-roles">
        <Ruler />
        <Field grid="fives" average={roleWindow.average} list="role-lens-heading">
          {(roleWindow.comparison?.roles ?? []).map(item => {
            const change = weeklyChange(item);
            return (
              <Row role="listitem" key={item.role} className={`pl-row-role${item.label === activeRole ? ' is-selected' : ''}`} gutter={<>
                <span className="pl-n">{item.label}</span>
                <b className="pl-val">{item.demandDisplay ?? '--'}</b>
                <span className="pl-ch">{change.text}</span>
              </>}>
                {item.demand !== null && <Mark v={item.demand} size={item.label === activeRole ? 'large' : undefined} />}
              </Row>
            );
          })}
          {roleWindow.average != null && (
            <Row role="listitem" className="pl-row-avg" gutter={<>average of {displayScore(roleWindow.average)} across {roleWindow.measured} roles</>} />
          )}
          {marketRows}
        </Field>
      </div>
    </section>
  );

  const recentReadings = (isLoading || data) && <RecentReadings key="week" data={isLoading ? null : data} mobile={compact} />;

  const taskCards = [
    {
      id: 'changed' as const,
      title: 'What changed',
      body: isLoading ? 'Checking the dates of both readings.' : copy?.pair,
      detail: copy?.detail,
    },
    {
      id: 'means' as const,
      title: 'What it means',
      body: isLoading ? 'Checking the market level against your role.' : canAdvise ? `${marketSentence} ${roleSentence}` : marketSentence,
      detail: legacy ? 'Pulse published this reading under the earlier method, without a band.' :
        `The band shows how much the reading depends on which sources voted.${copy?.carry ? ` ${copy.carry}` : ''}`,
    },
    {
      id: 'do' as const,
      title: 'What to consider',
      body: isLoading ? 'A decision cue will appear after the evidence is verified.' : decisionCue,
      detail: 'Postings cover advertised US roles. Referrals, agreed rates and signed contracts are outside this measure.',
    },
  ];

  const renderIndex = () => (
    <div className={`pl-index ${compact ? 'pulse-mobile-index' : 'pulse-desktop-index'}`}>
      <section className="pl-lede">
        <h1>Fractional <br />Working Index</h1>
        <div className="pl-lede-deck">
          <p className="pl-scope">US fractional leadership</p>
          <p>A daily measure of hiring activity, executive availability and market interest.</p>
        </div>
      </section>

      <ReadingHero data={data} compact={compact} isLoading={isLoading} refreshing={refreshing} level={band.label}
        coverage={coverage} carry={copy?.carry ?? null} onRefresh={onRefresh} />
      {isLoading ? <CitationRoom /> : data && <CitationBand data={data} />}
      {(isLoading || data) && <VoteChart data={isLoading ? null : data} onShowMethodology={onShowMethodology} />}
      {recentReadings}
      {!compact && renderRoleLens()}

      {compact && (
        <>
          <section className="pl-cards" aria-label="Index interpretation">
            {taskCards.map((card) => {
              const expanded = expandedCard === card.id;
              return (
                <button key={card.id} type="button" className={`pl-card pl-card-${card.id}`} disabled={isLoading} onClick={() => setExpandedCard(expanded ? null : card.id)} aria-expanded={expanded}>
                  <span className="pl-card-copy"><strong>{card.title}</strong><span><Dates>{card.body}</Dates></span>{expanded && <small><Dates>{card.detail}</Dates></small>}</span>
                  <i className="pl-plus" aria-hidden="true" />
                </button>
              );
            })}
          </section>
          <button type="button" className="pl-provenance pulse-provenance-link" onClick={onShowMethodology}>
            <span>Sources and methods</span><Arrow />
          </button>
        </>
      )}
    </div>
  );

  // Facts are a ruled list, the reading is a paragraph, the cue is the one
  // larger line with its action: three evidence levels, three forms.
  const renderAskPanel = () => (
    <aside className="pl-ask" aria-labelledby="ask-panel-heading">
      <div className="pl-ask-form">
        <h2 id="ask-panel-heading">{pinned ? 'Dated reading' : 'Ask the Index'}</h2>
        {!pinned && <form onSubmit={submitAsk} className="pulse-ask-form">
          <label htmlFor="pulse-ask-question">Your decision</label>
          <div className="pl-ask-field">
            <input id="pulse-ask-question" autoComplete="off" className="ph-no-capture" value={askPrompt} disabled={!canAdvise} onChange={(event) => setAskPrompt(event.target.value)} maxLength={280} placeholder="What are you deciding?" />
            {askPrompt && <button type="button" className="pl-clear" onClick={() => setAskPrompt('')} aria-label="Clear Ask the Index question"><i aria-hidden="true" /></button>}
            <button type="submit" className="pl-btn" aria-label="Ask the Index" disabled={!canAdvise || !askPrompt.trim()}><Arrow /></button>
          </div>
        </form>}
      </div>

      <div className="pl-levels" aria-busy={isLoading}>
        <section className="pl-lv pl-lv-fact">
          <h3>{estimated ? 'Published figures' : 'Measured facts'}</h3>
          {isLoading ? (
            <p role="status" aria-live="polite">Retrieving the reading.</p>
          ) : (
            <ul>
              <li><Dates>FWI {score} on {data.asOf}{data.today.range && ` (band ${data.today.range.low} to ${data.today.range.high})`}.</Dates></li>
              {estimated && <li>Supply is a simulated estimate.</li>}
              <li>Hiring activity was {componentScore(data.today.demand.score)}.</li>
              <li>{legacy ? 'Reported' : 'Weighted'} data coverage was {coverage}%.</li>
              {previous && <li><Dates>30 days earlier, {previous.overall} on {previous.date}.</Dates></li>}
              {copy?.carry && <li><Dates>{copy.carry}</Dates></li>}
            </ul>
          )}
          {receipt && <p className="pl-receipt">{receipt.count} of {receipt.possible} voting inputs</p>}
        </section>
        <section className="pl-lv pl-lv-read">
          <h3>What the data suggests</h3>
          <p><Dates>{isLoading ? 'Interpretation will appear after the current evidence is verified.' : canAdvise ? `${marketSentence} ${roleSentence}` : marketSentence}</Dates></p>
        </section>
        <section className="pl-lv pl-lv-cue">
          <h3>What to consider</h3>
          <p>{isLoading ? 'A decision cue will appear after the current evidence is verified.' : decisionCue}</p>
          {canAdvise && <button type="button" className="pl-btn pl-btn-line" onClick={() => onAsk(askPrompt)}>Ask about my situation <Arrow /></button>}
        </section>
      </div>

      <button className="pl-provenance pulse-provenance-link" type="button" onClick={onShowMethodology}>
        <span>Sources and methods</span><span className="pl-pv">{receipt ? `${receipt.possible} voting inputs` : 'How it works'}</span><Arrow />
      </button>
    </aside>
  );

  const roleZone = selectedRole ? zoneOf(displayScore(selectedRole.score)) : null;
  const roleView = !unavailable && (
    <div className="pl-roleview">
      <section className="pl-lede pl-lede-role" aria-labelledby="role-heading">
        <div className="pulse-role-heading-row">
          <p className="pl-kind pulse-section-kicker" aria-live="polite">{roleKind}</p>
          <h1 id="role-heading">{activeRole}</h1>
        </div>
        {roleSay}
        {rolePicker}
        {roleAsides}
      </section>
      <section className="pl-plot pl-plot-rolenum" aria-label="Demand for this role">
        <Ruler zones current={roleZone} />
        <Field grid="edges">
          <div className="pl-row pl-row-reading">
            <div className="pl-g pl-facts">
              <p className="pl-lead">Demand for this role</p>
              <p className="pl-fig">{roleChange}</p>
              {roleZone && <p className="pl-level-small"><ZoneShape name={roleZone} />{roleZone}</p>}
            </div>
            <div className="pl-c pl-reading" style={vars({ '--v': selectedRole?.score ?? 50 })}>
              <Numeral value={isLoading || rolesLoading ? null : roleDemand} />
            </div>
          </div>
        </Field>
      </section>
      {(isLoading || rolesLoading) && <WeeklyRoleRoom />}
      {roleWindow.comparison && <WeeklyRoleTable data={roleWindow.comparison} active={activeRole} />}
      <div className="pl-plot pl-plot-market">
        <Ruler />
        <Field grid="fives" list="role-heading">{marketRows}</Field>
      </div>
      <p className="pl-note pl-note-in">Each source gets equal weight in the seven-day role score. Adzuna and Google Jobs can list the same US posting. The other figures describe the wider market on the reading date.</p>
    </div>
  );

  return (
    <div className="pulse-stage pl-root">
      <a className="pulse-skip pl-skip" href="#pulse-main">Skip to main content</a>
      <div className="pulse-product-frame pl-frame">
        <header className="pulse-product-header pl-top">
          <div className="pl-top-in">
            <div className="pl-brand">
              <img className="pl-wordmark" src={fractionlLogo} alt="Fractionl" />
              <strong className="pl-product"><BandMark />Pulse</strong>
            </div>
            {!compact && (
              <nav className="pl-views" aria-label="Primary navigation">
                {navItems.map((item) => (
                  <button key={item.id} type="button" onClick={() => selectTab(item.id)} className={activeTab === item.id ? 'is-active' : ''} aria-label={item.accessibleLabel ?? item.label} aria-current={activeTab === item.id ? 'page' : undefined}>
                    <span>{item.label}</span>
                  </button>
                ))}
                <button type="button" disabled={!canAdvise || unavailable} title={!canAdvise ? 'Ask needs a current reading' : undefined} onClick={() => {
                  const question = document.getElementById('pulse-ask-question');
                  question?.focus({ preventScroll: true });
                  question?.scrollIntoView({ block: 'center' });
                }}><span>Ask</span></button>
              </nav>
            )}
            <nav className="pulse-header-links pl-resources" aria-label="Resources">
              <a href="/answers/how-to-cite-the-fractional-working-index">Citation guide</a>
              <Link to="/pricing#partner">Partner access</Link>
              {isSignedIn
                ? <button type="button" onClick={onSignOut}>Sign out</button>
                : <Link to="/login">Sign in</Link>}
            </nav>
            <button type="button" ref={menuTrigger} className="pulse-mobile-menu-button pl-menu-button" onClick={() => setMenuOpen((current) => !current)} aria-expanded={menuOpen} aria-controls={menuOpen ? 'pulse-mobile-menu' : undefined} aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}>
              <i aria-hidden="true" />
            </button>
          </div>
          {menuOpen && (
            <nav ref={menu} id="pulse-mobile-menu" className="pulse-mobile-menu pl-menu" aria-label="More navigation">
              <button type="button" onClick={() => selectTab('signals')}>Signals</button>
              <button type="button" onClick={() => selectTab('insights')}>Interpretation</button>
              <button type="button" onClick={() => selectTab('data')}>Source status</button>
              <a href="/answers/how-to-cite-the-fractional-working-index">Citation guide</a>
              <Link to="/pricing#partner">Partner access</Link>
              {isSignedIn
                ? <button type="button" onClick={() => { onSignOut(); setMenuOpen(false); }}>Sign out</button>
                : <Link to="/login">Sign in</Link>}
            </nav>
          )}
        </header>

        {/* Each destination gets a fresh landmark. Assistive clients may
            otherwise keep its previous score description after navigation. */}
        <main key={activeTab} id="pulse-main" ref={mainRef} tabIndex={-1} className="pulse-product-main pl-main" aria-label={viewName}
          aria-describedby={!unavailable && data && activeTab === 'dashboard' ? 'pulse-read-status' : undefined}>
          <span id="pulse-read-status" role="status" className="sr-only">{refreshing ? 'Refreshing index…' : !isLoading && data ? `${score}, ${band.label}, as of ${data.asOf}` : ''}</span>
          {pinned && (
            <div className="pulse-read-warning pulse-pinned pl-warning pl-pinned">
              <span role="status">{!target
                ? 'Invalid reading date. Use one date in YYYY-MM-DD format, up to today.'
                : `Reading for ${target}.${legacy ? ' Earlier method, published without a band.' : ''}${estimated ? ' Restated with simulated supply.' : ''}`}
              </span>
              <button type="button" onClick={() => {
                pendingFocus.current = { view: activeTab, day: null, from: document.activeElement };
                onLatest();
              }}>View latest</button>
            </div>
          )}
          {refreshFailed && (
            <p role="status" className="pulse-read-warning pl-warning">
              <span><Dates>Refresh failed. Showing the last verified reading from {data?.asOf}.</Dates></span>
              <button type="button" onClick={onRefresh} aria-disabled={refreshing}>Retry</button>
            </p>
          )}
          {!pinned && stale && !unavailable && (
            <p role="status" className="pulse-read-warning pl-warning">
              <span><Dates>Last available reading from {data.asOf}. The daily update is overdue. Cite only as historical.</Dates></span>
              {!refreshFailed && <button type="button" onClick={onRefresh} aria-disabled={refreshing}>Check again</button>}
            </p>
          )}
          {unavailable && ['dashboard', 'role', 'signals', 'insights'].includes(activeTab) ? (
            <section className="pulse-reading-recovery pl-stopped">
              <div className="pl-viewhead" role="status">
                <h1>Index reading unavailable</h1>
                <div className="pl-lede-deck">
                  <p className="pl-scope">Fractional Working Index</p>
                  <p>{pinned ? 'We could not verify the requested reading. No other date has been substituted.'
                    : 'We could not verify a reading. Try again or review the data sources.'}</p>
                </div>
              </div>
              <p className="pl-stopped-actions">
                {target !== '' && <button type="button" className="pl-btn" ref={retryRef} aria-disabled={refreshing}
                  onClick={() => { recoverFocus.current = document.activeElement === retryRef.current; onRefresh(); }}>
                  {refreshing ? 'Checking again…' : 'Try again'}
                </button>}
                <button type="button" className="pl-btn pl-btn-line" onClick={() => selectTab('data')}>
                  Review data sources <Arrow />
                </button>
              </p>
              {/* The scale stays, with nothing on it: no reading is not a low reading. */}
              <div className="pl-plot pl-plot-key" aria-hidden="true">
                <Ruler />
                <Field grid="edges"><Row /></Field>
              </div>
            </section>
          ) : activeTab === 'dashboard' ? (
            renderIndex()
          ) : activeTab === 'role' ? (
            roleView
          ) : (
            <div data-view={activeTab} className="pl-secondary pulse-desktop-secondary pulse-mobile-secondary">
              {secondaryContent}
            </div>
          )}
        </main>

        {!compact && !unavailable && renderAskPanel()}

        <SiteFooter variant="instrument" />

        {compact && !overlayOpen && !menuOpen && (
          <nav className="pulse-mobile-bottom-nav pl-thumb" aria-label="Mobile primary navigation">
            <button type="button" aria-current={activeTab === 'dashboard' ? 'page' : undefined} onClick={() => selectTab('dashboard')} className={activeTab === 'dashboard' ? 'is-active' : ''}><span>Index</span></button>
            <button type="button" aria-current={activeTab === 'role' ? 'page' : undefined} onClick={() => selectTab('role')} className={activeTab === 'role' ? 'is-active' : ''}><span>My role</span></button>
            <button type="button" disabled={!canAdvise} title={!canAdvise ? "Ask needs a current reading" : undefined} onClick={() => onAsk(askPrompt)}><span>Ask</span></button>
          </nav>
        )}
      </div>
    </div>
  );
};

export default PulseInstrument;
