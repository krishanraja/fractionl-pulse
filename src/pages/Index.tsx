import { lazy, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import SurfaceBoundary from '@/components/SurfaceBoundary';
import PulseInstrument from '@/components/PulseInstrument';
import { ROLES as ROUTE_ROLES } from '../../supabase/functions/_shared/role-windows.ts';
import { PILLAR_WEIGHTS } from '../../supabase/functions/_shared/fwi-method.ts';
import { useFWIData, useMovers } from '@/hooks/useFWIData';
import { requestedDay } from '@/lib/dashboard';
import { useAuth } from '@/hooks/useAuth';
import { useUserRole } from '@/hooks/useUserRole';
import { Arrow } from '@/components/scale/icons';

const AIInsights = lazy(() => import('@/components/AIInsights'));
const AskIndexModal = lazy(() => import('@/components/AskIndexModal'));
const DataHealthCard = lazy(() => import('@/components/DataHealthCard'));
const MethodologyDrawer = lazy(() => import('@/components/MethodologyDrawer'));
const SignalsTable = lazy(() => import('@/components/SignalsTable'));

const VALID_VIEWS = new Set(['dashboard', 'signals', 'insights', 'data', 'role']);
const ROLE_ROUTES = Object.fromEntries(Object.entries(ROUTE_ROLES).map(([slug, label]) => [label, slug]));

const Index = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [askOpen, setAskOpen] = useState(false);
  const [askPrompt, setAskPrompt] = useState('');
  const [showMethodology, setShowMethodology] = useState(false);
  const [hasOpenedAsk, setHasOpenedAsk] = useState(false);
  const [hasOpenedMethodology, setHasOpenedMethodology] = useState(false);
  const askReturnFocusRef = useRef<HTMLElement | null>(null);
  const methodologyReturnFocusRef = useRef<HTMLElement | null>(null);
  const target = requestedDay(searchParams);
  const { data, isLoading, isLive, isStale, refresh, isRefreshing, refreshFailed } = useFWIData(target);
  const [signOutError, setSignOutError] = useState(false);
  const { user, signOut } = useAuth();
  const { role, setRole, notice } = useUserRole();
  const roleSlug = location.pathname.startsWith('/fractional-')
    ? location.pathname.slice('/fractional-'.length)
    : searchParams.get('role');
  const routeRole = roleSlug && Object.prototype.hasOwnProperty.call(ROUTE_ROLES, roleSlug)
    ? ROUTE_ROLES[roleSlug as keyof typeof ROUTE_ROLES] : null;
  const effectiveRole = routeRole ?? role;

  const requestedView = searchParams.get('view') ?? 'dashboard';
  const activeTab = VALID_VIEWS.has(requestedView) ? requestedView : 'dashboard';

  const legacy = Boolean(data && !data.receipt);
  const movers = useMovers(activeTab === 'signals' && !legacy ? data?.asOf : undefined);
  const canAsk = Boolean(data?.basis && !isStale && !refreshFailed);

  useEffect(() => {
    if (target !== null) {
      document.title = `${target || 'Invalid date'} | Fractional Working Index | Pulse by Fractionl`;
      return;
    }
    if (routeRole && activeTab === 'role') {
      document.title = `${routeRole} hiring demand | Pulse by Fractionl`;
      return;
    }
    const viewName = activeTab === 'dashboard'
      ? 'Fractional Working Index'
      : activeTab === 'insights'
      ? 'Interpretation'
      : activeTab === 'data'
      ? 'Sources'
      : activeTab === 'role'
      ? 'My role'
      : activeTab.charAt(0).toUpperCase() + activeTab.slice(1);
    document.title = `${viewName} | Pulse by Fractionl`;
  }, [activeTab, routeRole, target]);

  const setActiveTab = (tab: string) => {
    const next = new URLSearchParams(searchParams);
    if (tab === 'dashboard') next.delete('view');
    else next.set('view', tab);
    setSearchParams(next);
  };

  const openAsk = (prompt = '') => {
    if (!canAsk) return;
    askReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setHasOpenedAsk(true);
    setAskPrompt(prompt);
    setAskOpen(true);
  };

  const openMethodology = () => {
    methodologyReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setHasOpenedMethodology(true);
    setShowMethodology(true);
  };

  const restoreFocus = (target: HTMLElement | null, fallbackSelector: string) => {
    window.setTimeout(() => {
      // The original launcher can disappear when the layout changes
      // while a dialog is open. Focus a visible equivalent on this screen.
      const fallback = [...document.querySelectorAll<HTMLElement>(fallbackSelector)]
        .find(element => element.getClientRects().length && !element.matches(':disabled'));
      const visible = target?.isConnected && target.getClientRects().length && !target.matches(':disabled');
      (visible ? target : fallback ?? document.getElementById('pulse-main'))?.focus();
    }, 0);
  };

  const secondaryContent = <SurfaceBoundary key={activeTab} kind="view" title="this view">{activeTab === 'signals'
    ? (
      <section aria-labelledby="signals-heading">
        <div className="pl-viewhead">
          <h1 id="signals-heading" tabIndex={-1}>
            Role demand{data && <> on <time dateTime={data.asOf} className="whitespace-nowrap">{data.asOf}</time></>}
          </h1>
          <div className="pl-lede-deck">
            <p className="pl-scope">Signal register</p>
            <p>{legacy ? 'This reading predates the current daily role register.'
              : 'Adzuna role scores show distance from the daily mean across measured roles. All scores refer to the same day.'}</p>
          </div>
        </div>
        {legacy ? null : isLoading || movers.isLoading
          ? <p role="status" className="pl-empty">Retrieving the signal register…</p>
          : movers.isError
          ? <div className="pl-empty">
              <p role="status">Signal register unavailable. The reading is still available on the Index.</p>
              <button className="pl-btn pl-btn-line" type="button" aria-disabled={movers.isFetching}
                onClick={() => {
                  if (movers.isFetching) return;
                  document.getElementById('signals-heading')?.focus();
                  void movers.refetch({ cancelRefetch: false });
                }}>
                {movers.isFetching ? 'Checking signals…' : 'Retry signals'}
              </button>
            </div>
          : <SignalsTable movers={movers.data ?? []} />}
      </section>
    )
    : activeTab === 'insights'
    ? (
      <section aria-labelledby="interpretation-heading">
        <div className="pl-viewhead">
          <h1 id="interpretation-heading" tabIndex={-1}>What the index suggests</h1>
          <div className="pl-lede-deck">
            <p className="pl-scope">AI interpretation</p>
            <p>Compare US market signals with what you see in your own hiring pipeline.</p>
          </div>
        </div>
        <AIInsights basis={canAsk ? data?.basis : null} loading={isLoading} />
      </section>
    )
    : activeTab === 'data'
    ? (
      <section aria-labelledby="sources-heading">
        <div className="pl-viewhead">
          <h1 id="sources-heading">Where the data comes from</h1>
          <div className="pl-lede-deck">
            <p className="pl-scope">Data sources</p>
            <p>The inputs behind the index, whether they are current, and what the score cannot tell us.</p>
          </div>
        </div>
        <DataHealthCard reading={data} />
        <button type="button" className="pl-entry" onClick={openMethodology}>
          <span>
            <strong>How the index is calculated</strong>
            <small>See the three pillars, score bands, quality checks, limitations, and update schedule.</small>
          </span>
          <span className="pl-entry-go">Open details <Arrow /></span>
        </button>
      </section>
    )
    : null}</SurfaceBoundary>;

  return (
    <>
      {signOutError && user && (
        <p role="alert" className="sticky top-0 z-50 bg-background p-3 text-center text-sm">
          Unable to confirm sign out. Check your connection and try again.
        </p>
      )}
      <PulseInstrument
        data={data}
        isLoading={isLoading}
        unavailable={!isLoading && !isLive}
        stale={isStale}
        target={target}
        onLatest={() => {
          const next = new URLSearchParams(searchParams);
          next.delete('week');
          setSearchParams(next);
        }}
        refreshing={isRefreshing}
        refreshFailed={refreshFailed}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        role={effectiveRole}
        roleFromLink={Boolean(routeRole && routeRole !== role)}
        roleNotice={notice}
        onRoleChange={(nextRole) => {
          const slug = ROLE_ROUTES[nextRole];
          if (!slug) return;
          if (roleSlug && roleSlug !== slug) {
            const next = new URLSearchParams(searchParams);
            next.set('role', slug);
            navigate(`/?${next}`);
          }
          void setRole(nextRole);
        }}
        onAsk={openAsk}
        onShowMethodology={openMethodology}
        onRefresh={refresh}
        isSignedIn={Boolean(user)}
        onSignOut={async () => { setSignOutError(!(await signOut())); }}
        overlayOpen={askOpen || showMethodology}
        secondaryContent={secondaryContent}
      />

      {hasOpenedMethodology && (
        <SurfaceBoundary kind="dialog" title="Sources and methods" dismiss={() => {
          setShowMethodology(false);
          setHasOpenedMethodology(false);
          restoreFocus(methodologyReturnFocusRef.current, '.pulse-provenance-link, .pulse-mobile-menu-button');
        }}>
          <MethodologyDrawer
            open={showMethodology}
            onOpenChange={(open) => {
              setShowMethodology(open);
              if (!open) restoreFocus(methodologyReturnFocusRef.current, '.pulse-provenance-link, .pulse-mobile-menu-button');
            }}
            weights={legacy ? PILLAR_WEIGHTS : data?.weights ?? PILLAR_WEIGHTS}
            date={!legacy && data?.weightKnown ? data.asOf : undefined}
            link={data?.receipt?.link}
            archived={legacy}
          />
        </SurfaceBoundary>
      )}

      {hasOpenedAsk && (
        <SurfaceBoundary kind="dialog" title="Ask the Index" dismiss={() => {
          setAskOpen(false);
          setHasOpenedAsk(false);
          restoreFocus(askReturnFocusRef.current, '.pulse-ask-form button[type=submit], .pulse-mobile-bottom-nav button:last-child');
        }}>
          <AskIndexModal
            open={askOpen}
            onOpenChange={(open) => {
              setAskOpen(open);
              if (!open) restoreFocus(askReturnFocusRef.current, '.pulse-ask-form button[type=submit], .pulse-mobile-bottom-nav button:last-child');
            }}
            basis={canAsk ? data?.basis : null}
            onRefreshReading={refresh}
            defaultRole={effectiveRole}
            initialPrompt={askPrompt}
          />
        </SurfaceBoundary>
      )}
    </>
  );
};

export default Index;
