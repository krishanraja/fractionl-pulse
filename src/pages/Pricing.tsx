import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Database, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import ApiKeyManager from '@/components/ApiKeyManager';
import PublicOffers from '@/components/PublicOffers';

const Pricing = () => {
  const navigate = useNavigate();
  const { hash, search } = useLocation();
  const openAfterLogin = hash === '#api' || new URLSearchParams(search).get('open') === 'api';
  const { user, isLoading } = useAuth();
  const accountId = user?.id;
  const [apiOpen, setApiOpen] = useState(false);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Pulse pricing | Public index and benchmark partnerships';
    return () => { document.title = previousTitle; };
  }, []);

  useEffect(() => {
    if (hash === '#partner') {
      const offer = document.getElementById('partner');
      offer?.focus({ preventScroll: true });
      offer?.scrollIntoView({ block: 'start' });
    }
    if (openAfterLogin && !isLoading) {
      document.getElementById('api-manager')?.focus();
      if (accountId) setApiOpen(true);
    }
  }, [accountId, hash, isLoading, openAfterLogin]);

  const openApiKeyManager = () => {
    if (user) {
      setApiOpen(true);
      return;
    }
    navigate('/login?next=api');
  };

  return (
    <>
      <PublicOffers>
        <section id="api" className="mx-auto mt-6 grid max-w-5xl grid-cols-1 gap-4 rounded-2xl border border-border/70 bg-card/40 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,235px)] lg:items-center">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-lg border border-primary/20 bg-primary/10 p-2 text-primary">
              <Database size={18} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-foreground">Developer access stays public</h2>
              <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                The REST API and MCP tools remain free. An optional API key provides operational rate controls. It does not unlock a paid version of the same public score.
              </p>
            </div>
          </div>
          <Button id="api-manager" disabled={isLoading} variant="outline" onClick={openApiKeyManager} className="h-auto min-h-11 w-full whitespace-normal lg:h-auto">
            <LockKeyhole size={15} aria-hidden="true" />
            {user ? 'Manage API key' : 'Sign in for an API key'}
          </Button>
        </section>
      </PublicOffers>
      <ApiKeyManager open={apiOpen} onOpenChange={setApiOpen} />
    </>
  );
};

export default Pricing;
