import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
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
        <section id="api" className="pl-entry pl-entry-static">
          <span>
            <h2>Developer access stays public</h2>
            <small>
              The REST API and MCP tools remain free. An optional API key provides operational rate controls. It does not unlock a paid version of the same public score.
            </small>
          </span>
          <button type="button" id="api-manager" disabled={isLoading} onClick={openApiKeyManager} className="pl-btn pl-btn-line">
            {user ? 'Manage API key' : 'Sign in for an API key'}
          </button>
        </section>
      </PublicOffers>
      <ApiKeyManager open={apiOpen} onOpenChange={setApiOpen} />
    </>
  );
};

export default Pricing;
