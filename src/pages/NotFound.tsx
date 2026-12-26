import { Link } from 'react-router-dom';
import { useEffect } from 'react';
import SiteFooter from '@/components/layout/SiteFooter';
import PageTop from '@/components/layout/PageTop';
import { Field, Ruler } from '@/components/scale/scale';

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
        <div className="pl-lost">
          <p><Link to="/" className="pl-btn">Return to the Fractional Working Index</Link></p>
          {/* A number with no place on the scale stands at its far end, with no needle. */}
          <div className="pl-plot pl-plot-key" aria-hidden="true">
            <Ruler />
            <Field grid="edges"><div className="pl-row"><div className="pl-g" /><div className="pl-c"><strong className="pl-num">404</strong></div></div></Field>
          </div>
        </div>
      </main>
      <SiteFooter variant="instrument" />
    </div>
  );
};

export default NotFound;
