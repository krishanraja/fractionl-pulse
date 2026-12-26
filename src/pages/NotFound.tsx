import { Link } from 'react-router-dom';
import { useEffect } from 'react';
import SiteFooter from '@/components/layout/SiteFooter';
import PageTop from '@/components/layout/PageTop';

const NotFound = () => {
  useEffect(() => { document.title = 'Page not found | Pulse by Fractionl'; }, []);

  return (
    <div className="pl-root pl-page">
      <PageTop />
      <main className="pl-main [overflow-wrap:anywhere]">
        <div className="pl-viewhead">
          <h1>Page not found</h1>
          <div className="pl-lede-deck"><p className="pl-scope">Pulse · 404</p></div>
        </div>
        <p className="pl-empty">
          <Link to="/" className="pl-btn">Return to the Fractional Working Index</Link>
        </p>
      </main>
      <SiteFooter variant="instrument" />
    </div>
  );
};

export default NotFound;
