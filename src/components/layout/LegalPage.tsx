import { useEffect, type ReactNode } from 'react';
import { LEGAL_LAST_UPDATED } from '@/lib/legal';
import SiteFooter from './SiteFooter';
import PageTop from './PageTop';

interface LegalPageProps {
  title: string;
  documentTitle: string;
  children: ReactNode;
}

const LegalPage = ({ title, documentTitle, children }: LegalPageProps) => {
  useEffect(() => {
    document.title = documentTitle;
    return () => { document.title = 'Fractional Working Index | Pulse by Fractionl'; };
  }, [documentTitle]);

  return (
    <div className="pl-root pl-page">
      <PageTop />
      <main className="pl-main [overflow-wrap:anywhere]">
        <article className="pl-legal">
          <h1>{title}</h1>
          <p className="pl-legal-date">Last updated: {LEGAL_LAST_UPDATED}</p>
          {children}
        </article>
      </main>
      <SiteFooter variant="instrument" />
    </div>
  );
};

export default LegalPage;
