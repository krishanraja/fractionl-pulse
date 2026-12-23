import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BrainCircuit,
  Database,
  FileText,
  LayoutGrid,
  LogIn,
  LogOut,
  Menu,
  MessageSquareText,
  Minus,
  RefreshCw,
  Send,
  UserRound,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import fractionlIcon from '@/assets/fractionl-icon.png';
import fractionlLogo from '@/assets/fractionl-logo.png';
import { useMediaQuery } from '@/hooks/use-mobile';
import { useRoleBreakdown } from '@/hooks/useRoleBreakdown';
import { FRACTIONAL_ROLES } from '@/hooks/useUserRole';
import { displayScore, formatDelta } from '@/lib/format';
import { readingCopy } from '@/lib/readingCopy';
import { label } from '../../supabase/functions/_shared/calculation.ts';
import type { FWIData } from '@/lib/types';
import { WeeklyRoleTable } from '@/components/WeeklyRoleTable';
import { weeklyChange } from '@/lib/weeklyRole';
import { RecentReadings } from '@/components/RecentReadings';
import { PILLAR_WEIGHTS } from '../../supabase/functions/_shared/fwi-method.ts';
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
  const compact = useMediaQuery('(max-width: 1023.98px)');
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
  const deltaIsFlat = delta === 0;
  const deltaIsPositive = delta !== null && delta > 0;
  const movement = delta === null ? 'No 30-day comparison' : `${deltaIsPositive ? '+' : ''}${formatDelta(delta)} / 30 days`;
  const coverage = data ? Math.round(data.monthly.confidence[data.monthly.confidence.length - 1] * 100) : null;
  const weights = data?.weights ?? PILLAR_WEIGHTS;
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
    { id: 'dashboard', label: 'Index', icon: Activity },
    { id: 'role', label: 'My role', icon: UserRound },
    { id: 'signals', label: 'Signals', icon: LayoutGrid },
    { id: 'insights', label: 'Interpret', accessibleLabel: 'Interpret the index', icon: BrainCircuit },
    { id: 'data', label: 'Sources', icon: Database },
  ];

  const renderRoleLens = (mobile = false) => (
    <section className={mobile ? 'pulse-mobile-role-card' : 'pulse-role-lens'} aria-labelledby={mobile ? 'mobile-role-heading' : 'role-lens-heading'}>
      <div className="pulse-role-heading-row">
        <div>
          <span className="pulse-section-kicker" aria-live="polite">
            {roleKind}
          </span>
          {mobile ? <h1 id="mobile-role-heading">{activeRole}</h1> : <h2 id="role-lens-heading">{activeRole}</h2>}
        </div>
        <label className="pulse-role-select-label">
          <span className="sr-only">Choose role</span>
          <select value={role ?? ''} onChange={(event) => onRoleChange(event.target.value)}>
            <option value="" disabled>Choose role</option>
            {FRACTIONAL_ROLES.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
      </div>
      {roleFromLink && role && (
        <button type="button" className="pulse-note-link" onClick={event => {
          event.currentTarget.closest('section')?.querySelector('select')?.focus();
          onRoleChange(role);
        }}>Use as my role</button>
      )}
      {roleNotice && <p role="status" className="pulse-role-note">{roleNotice}</p>}
      <div className="pulse-role-metrics">
        <div>
          <span>Demand for this role</span>
          <strong>{isLoading || rolesLoading ? '--' : roleDemand ?? '--'}</strong>
          <small>{roleChange}</small>
        </div>
        <div>
          <span>Overall hiring demand</span>
          <strong>{isLoading ? '--' : componentScore(data.today.demand.score)}</strong>
          <small>{isLoading ? 'Retrieving' : data.today.demand.delta30d == null ? 'No 30-day comparison' : `${data.today.demand.delta30d > 0 ? '+' : ''}${formatDelta(data.today.demand.delta30d)} / 30d`}</small>
        </div>
        <div>
          <span>Executive availability</span>
          <strong>{isLoading || data.today.supply.score == null ? '--' : componentScore(data.today.supply.score)}</strong>
          <small>{isLoading ? 'Retrieving' : data.today.supply.score == null ? 'Not measured' : estimated ? 'Simulated estimate' : 'Market-wide'}</small>
        </div>
        <div>
          <span>Market interest</span>
          <strong>{isLoading || data.today.culture.score == null ? '--' : componentScore(data.today.culture.score)}</strong>
          <small>{isLoading ? 'Retrieving' : data.today.culture.score == null ? 'Not measured' : 'Market-wide'}</small>
        </div>
      </div>
      <p className="pulse-role-note" role="status">{isLoading ? 'Loading the role and market comparison.' : roleSentence}</p>
      {roleWindow.failed && (
        <button type="button" className="pulse-role-retry" onClick={event => {
          if (roleWindow.isFetching) return;
          event.currentTarget.closest('section')?.querySelector('select')?.focus();
          roleWindow.retry();
        }} aria-disabled={roleWindow.isFetching}>
          {roleWindow.isFetching ? 'Checking roles…' : 'Retry role comparison'}
        </button>
      )}
      {roleWindow.from && (
        <p className="pulse-role-evidence">
          US postings · {roleWindow.from} to {roleWindow.asOf}{evidence && ` · ${evidence}`}
        </p>
      )}
    </section>
  );

  // A single keyed chart survives the change of layout. In particular, a
  // selected manual citation must survive rotating a phone or zooming in.
  const recentReadings = isLoading
    ? <div className={`${compact ? 'pulse-mobile-trend' : 'pulse-timeline'} pulse-loading-copy`} role="status">
        <span>Checking seven days of readings…</span>
      </div>
    : data && <RecentReadings key="week" data={data} mobile={compact} />;

  const renderDesktopIndex = () => (
    <div className="pulse-desktop-index">
      <section className="pulse-index-intro">
        <p className="pulse-overline">US fractional leadership</p>
        <h1>Fractional<br />Working Index</h1>
        <p className="pulse-index-deck">A daily measure of hiring activity, executive availability and market interest.</p>
      </section>

      <section className="pulse-score-band" aria-label={isLoading ? 'Loading the Fractional Working Index reading' : `Fractional Working Index ${score}, ${band.label}`}>
        <div className="pulse-score-figure">
          <div className="pulse-score-number">{isLoading ? '--' : score}</div>
          {data?.today.range && (
            <a className="pulse-score-range" href="/methodology#what-a-reading-is" aria-label={`Band ${data.today.range.low} to ${data.today.range.high}: how much the reading depends on which sources voted`}>
              Band {data.today.range.low} to {data.today.range.high}
            </a>
          )}
        </div>
        <div className="pulse-score-state">
          <div className={`pulse-band-label ${band.className}`}><span />{band.label}</div>
          {isLoading ? (
            <div className="pulse-delta is-flat" role="status" aria-live="polite"><RefreshCw /><strong>Retrieving</strong><span>evidence</span></div>
          ) : delta === null ? (
            <div className="pulse-delta is-flat">No 30-day comparison</div>
          ) : (
            <div className={`pulse-delta ${deltaIsFlat ? 'is-flat' : deltaIsPositive ? 'is-up' : 'is-down'}`}>
              {deltaIsFlat ? <Minus /> : deltaIsPositive ? <ArrowUpRight /> : <ArrowDownRight />}
              <strong>{deltaIsPositive && !deltaIsFlat ? '+' : ''}{formatDelta(delta)}</strong>
              <span>/ 30 days</span>
            </div>
          )}
        </div>
        <div className="pulse-score-meta">
          <strong>{isLoading ? '--' : `${coverage}%`}</strong>
          <span>{isLoading ? 'checking data coverage' : 'data coverage'}</span>
          <small>{isLoading ? 'Checking sources' : `As of ${data.asOf}`}</small>
          <button type="button" onClick={onRefresh} aria-label="Refresh index" aria-disabled={isLoading || refreshing}><RefreshCw /></button>
        </div>
      </section>

      {recentReadings}
      {renderRoleLens()}

      <section className="pulse-calibration" aria-labelledby="calibration-heading">
        <div className="pulse-section-kicker-row">
          <span id="calibration-heading">{data?.weightKnown ? 'Weights for this reading' : 'Standard weights'}</span>
          <button type="button" onClick={onShowMethodology}>View methodology <ArrowRight /></button>
        </div>
        <div className="pulse-calibration-grid">
          {[
            ['Hiring activity', weights.demand, 'Demand'],
            ['Executive availability', weights.supply, 'Availability'],
            ['Market interest', weights.culture, 'Interest'],
          ].map(([label, weight, short]) => (
            <div key={String(label)}>
              <div><span>{String(label)}</span><strong>{Number((Number(weight) * 100).toFixed(1))}%</strong></div>
              <span className="pulse-weight-track"><span style={{ width: `${Number(weight) * 100}%` }} /></span>
              <small>{String(short)} pillar</small>
            </div>
          ))}
        </div>
      </section>
    </div>
  );

  const taskCards = [
    {
      id: 'changed' as const,
      title: 'What changed',
      body: isLoading ? 'Checking the dates of both readings.' : copy?.pair,
      detail: copy?.detail,
      icon: Activity,
    },
    {
      id: 'means' as const,
      title: 'What it means',
      body: isLoading ? 'Checking the market level against your role.' : canAdvise ? `${marketSentence} ${roleSentence}` : marketSentence,
      detail: legacy ? 'Pulse published this reading under the earlier method, without a band.' :
        `The band shows how much the reading depends on which sources voted.${copy?.carry ? ` ${copy.carry}` : ''}`,
      icon: BrainCircuit,
    },
    {
      id: 'do' as const,
      title: 'What to consider',
      body: isLoading ? 'A decision cue will appear after the evidence is verified.' : decisionCue,
      detail: 'Postings cover advertised US roles. Referrals, agreed rates and signed contracts are outside this measure.',
      icon: ArrowUpRight,
    },
  ];

  const renderMobileIndex = () => (
    <div className="pulse-mobile-index">
      <section className="pulse-mobile-score" aria-label={isLoading ? 'Loading the Fractional Working Index reading' : `Fractional Working Index ${score}, ${band.label}`}>
        <h1>Fractional Working Index</h1>
        <span className="pulse-mobile-scope">US fractional leadership</span>
        <strong>{isLoading ? '--' : score}</strong>
        {data?.today.range && (
          <a className="pulse-score-range" href="/methodology#what-a-reading-is">Band {data.today.range.low} to {data.today.range.high}</a>
        )}
        <div className={`pulse-mobile-band ${band.className}`}>{band.label}<i /></div>
        <p>{isLoading ? 'Comparing dates' : movement}</p>
        <div className="pulse-mobile-coverage"><span>{isLoading ? 'Data coverage' : `${coverage}% data coverage`}</span><span>{isLoading ? 'Verifying date' : data.asOf}</span></div>
      </section>
      {recentReadings}
      <section className="pulse-mobile-decisions" aria-label="Index interpretation">
        {taskCards.map((card) => {
          const Icon = card.icon;
          const expanded = expandedCard === card.id;
          return (
            <button key={card.id} type="button" disabled={isLoading} onClick={() => setExpandedCard(expanded ? null : card.id)} aria-expanded={expanded}>
              <span className="pulse-mobile-card-icon"><Icon /></span>
              <span className="pulse-mobile-card-copy"><strong>{card.title}</strong><span>{card.body}</span>{expanded && <small>{card.detail}</small>}</span>
              <ArrowRight className={expanded ? 'is-rotated' : ''} />
            </button>
          );
        })}
      </section>
      <button type="button" className="pulse-mobile-provenance" onClick={onShowMethodology}>
        <FileText /> Sources and methods <ArrowRight />
      </button>
    </div>
  );

  const renderAskPanel = () => (
    <aside className="pulse-ask-panel" aria-labelledby="ask-panel-heading">
      <div className="pulse-ask-heading">
        <span id="ask-panel-heading">{pinned ? 'Dated reading' : 'Ask the Index'}</span>
        {!pinned && <button type="button" onClick={() => setAskPrompt('')} aria-label="Clear Ask the Index question"><Minus /></button>}
      </div>
      {!pinned && <form onSubmit={submitAsk} className="pulse-ask-form">
        <label htmlFor="pulse-ask-question">Your decision</label>
        <div>
          <input id="pulse-ask-question" autoComplete="off" className="ph-no-capture" value={askPrompt} disabled={!canAdvise} onChange={(event) => setAskPrompt(event.target.value)} maxLength={280} placeholder="What are you deciding?" />
          <button type="submit" aria-label="Ask the Index" disabled={!canAdvise || !askPrompt.trim()}><Send /></button>
        </div>
      </form>}

      <div className="pulse-ask-stack" aria-busy={isLoading}>
        <section>
          <div className="pulse-ask-card-title"><span><Activity /></span><strong>{estimated ? 'Published figures' : 'Measured facts'}</strong></div>
          {isLoading ? (
            <p role="status" aria-live="polite">Retrieving the reading.</p>
          ) : (
            <ul>
              <li>FWI {score} on {data.asOf}{data.today.range && ` (band ${data.today.range.low} to ${data.today.range.high})`}.</li>
              {estimated && <li>Supply is a simulated estimate.</li>}
              <li>Hiring activity was {componentScore(data.today.demand.score)}.</li>
              <li>{legacy ? 'Reported' : 'Weighted'} data coverage was {coverage}%.</li>
              {previous && <li>30 days earlier, {previous.overall} on {previous.date}.</li>}
              {copy?.carry && <li>{copy.carry}</li>}
            </ul>
          )}
          {receipt && <div className="pulse-receipts">
            <span>{receipt.count} of {receipt.possible} voting inputs</span>
          </div>}
        </section>
        <section>
          <div className="pulse-ask-card-title"><span><BrainCircuit /></span><strong>What the data suggests</strong></div>
          <p>{isLoading ? 'Interpretation will appear after the current evidence is verified.' : canAdvise ? `${marketSentence} ${roleSentence}` : marketSentence}</p>
        </section>
        <section className="is-decision">
          <div className="pulse-ask-card-title"><span><ArrowUpRight /></span><strong>What to consider</strong></div>
          <p>{isLoading ? 'A decision cue will appear after the current evidence is verified.' : decisionCue}</p>
          {canAdvise && <button type="button" onClick={() => onAsk(askPrompt)}>Ask about my situation <ArrowRight /></button>}
        </section>
      </div>

      <button className="pulse-provenance-link" type="button" onClick={onShowMethodology}>
        <FileText /> Sources and methods <span>{receipt ? `${receipt.possible} voting inputs` : 'How it works'}</span><ArrowRight />
      </button>
    </aside>
  );

  const mobileRoleView = !unavailable && (
    <div className="pulse-mobile-role-view pulse-desktop-secondary">
      {renderRoleLens(true)}
      {roleWindow.comparison && <WeeklyRoleTable data={roleWindow.comparison} active={activeRole} />}
      <p>Each source gets equal weight in the seven-day role score. Adzuna and Google Jobs can list the same US posting. The other figures describe the wider market on the reading date.</p>
    </div>
  );

  return (
    <div className="pulse-stage">
      <a className="pulse-skip" href="#pulse-main">Skip to main content</a>
      <div className="pulse-product-frame">
        <header className="pulse-product-header">
          {compact && <img className="pulse-mobile-brand-icon" src={fractionlIcon} alt="" />}
          <div className="pulse-brand-lockup">
            {!compact && <img src={fractionlLogo} alt="Fractionl" />}
            <span aria-hidden="true" />
            <strong>Pulse</strong>
          </div>
          <nav className="pulse-header-links" aria-label="Resources">
            <a href="/answers/how-to-cite-the-fractional-working-index">Citation guide</a>
            <Link to="/pricing#partner">Partner access <ArrowUpRight aria-hidden="true" /></Link>
          </nav>
          <button type="button" ref={menuTrigger} className="pulse-mobile-menu-button" onClick={() => setMenuOpen((current) => !current)} aria-expanded={menuOpen} aria-controls={menuOpen ? 'pulse-mobile-menu' : undefined} aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}>
            {menuOpen ? <X /> : <Menu />}
          </button>
        </header>

        {!compact && <aside className="pulse-desktop-rail" aria-label="Primary navigation">
          <div className="pulse-rail-mark"><img src={fractionlIcon} alt="" /></div>
          <nav>
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button key={item.id} type="button" onClick={() => selectTab(item.id)} className={activeTab === item.id ? 'is-active' : ''} aria-label={item.accessibleLabel ?? item.label} aria-current={activeTab === item.id ? 'page' : undefined}>
                  <Icon /><span>{item.label}</span>
                </button>
              );
            })}
          </nav>
          {isSignedIn ? (
            <button type="button" onClick={onSignOut} aria-label="Sign out"><LogOut /><span>Sign out</span></button>
          ) : (
            <Link className="pulse-rail-auth-link" to="/login" aria-label="Sign in"><LogIn /><span>Sign in</span></Link>
          )}
        </aside>}

        {menuOpen && (
          <nav ref={menu} id="pulse-mobile-menu" className="pulse-mobile-menu" aria-label="More navigation">
            <button type="button" onClick={() => selectTab('signals')}><LayoutGrid /> Signals</button>
            <button type="button" onClick={() => selectTab('insights')}><BrainCircuit /> Interpretation</button>
            <button type="button" onClick={() => selectTab('data')}><Database /> Source status</button>
            <a href="/answers/how-to-cite-the-fractional-working-index"><FileText /> Citation guide</a>
            <Link to="/pricing#partner"><ArrowUpRight /> Partner access</Link>
            {isSignedIn
              ? <button type="button" onClick={() => { onSignOut(); setMenuOpen(false); }}><LogOut /> Sign out</button>
              : <Link to="/login"><LogIn /> Sign in</Link>}
          </nav>
        )}

        {/* Each destination gets a fresh landmark. Assistive clients may
            otherwise keep its previous score description after navigation. */}
        <main key={activeTab} id="pulse-main" ref={mainRef} tabIndex={-1} className="pulse-product-main" aria-label={viewName}
          aria-describedby={!unavailable && data && activeTab === 'dashboard' ? 'pulse-read-status' : undefined}>
          <span id="pulse-read-status" role="status" className="sr-only">{refreshing ? 'Refreshing index…' : !isLoading && data ? `${score}, ${band.label}, as of ${data.asOf}` : ''}</span>
          {pinned && (
            <div className="pulse-read-warning pulse-pinned">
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
            <p role="status" className="pulse-read-warning">
              Refresh failed. Showing the last verified reading from {data?.asOf}.
              <button type="button" onClick={onRefresh} aria-disabled={refreshing}>Retry</button>
            </p>
          )}
          {!pinned && stale && !unavailable && (
            <p role="status" className="pulse-read-warning">
              Last available reading from {data.asOf}. The daily update is overdue. Cite only as historical.
              {!refreshFailed && <button type="button" onClick={onRefresh} aria-disabled={refreshing}>Check again</button>}
            </p>
          )}
          {unavailable && ['dashboard', 'role', 'signals', 'insights'].includes(activeTab) ? (
            <section className="pulse-responsive-secondary pulse-desktop-secondary pulse-mobile-secondary pulse-reading-recovery">
              <div className="pulse-secondary-heading" role="status">
                <span>Fractional Working Index</span>
                <h1>Index reading unavailable</h1>
                <p>{pinned ? 'We could not verify the requested reading. No other date has been substituted.'
                  : 'We could not verify a reading. Try again or review the data sources.'}</p>
              </div>
              {target !== '' && <button type="button" className="pulse-method-entry" ref={retryRef} aria-disabled={refreshing}
                onClick={() => { recoverFocus.current = document.activeElement === retryRef.current; onRefresh(); }}>
                <strong>{refreshing ? 'Checking again…' : 'Try again'}</strong><RefreshCw aria-hidden="true" />
              </button>}
              <button type="button" className="pulse-method-entry" onClick={() => selectTab('data')}>
                <strong>Review data sources</strong><ArrowRight aria-hidden="true" />
              </button>
            </section>
          ) : activeTab === 'dashboard' ? (
            compact ? renderMobileIndex() : renderDesktopIndex()
          ) : activeTab === 'role' ? (
            mobileRoleView
          ) : (
            <div className="pulse-responsive-secondary pulse-desktop-secondary pulse-mobile-secondary">
              {secondaryContent}
            </div>
          )}
        </main>

        {!compact && !unavailable && <div className="pulse-desktop-only">{renderAskPanel()}</div>}

        <SiteFooter variant="instrument" />

        {compact && !overlayOpen && !menuOpen && (
          <nav className="pulse-mobile-bottom-nav" aria-label="Mobile primary navigation">
            <button type="button" aria-current={activeTab === 'dashboard' ? 'page' : undefined} onClick={() => selectTab('dashboard')} className={activeTab === 'dashboard' ? 'is-active' : ''}><Activity /><span>Index</span></button>
            <button type="button" aria-current={activeTab === 'role' ? 'page' : undefined} onClick={() => selectTab('role')} className={activeTab === 'role' ? 'is-active' : ''}><UserRound /><span>My role</span></button>
            <button type="button" disabled={!canAdvise} title={!canAdvise ? "Ask needs a current reading" : undefined} onClick={() => onAsk(askPrompt)}><MessageSquareText /><span>Ask</span></button>
          </nav>
        )}
      </div>
    </div>
  );
};

export default PulseInstrument;
