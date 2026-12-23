import { Link } from 'react-router-dom';
import { useEffect } from 'react';
import SiteFooter from '@/components/layout/SiteFooter';

const NotFound = () => {
  useEffect(() => { document.title = 'Page not found | Pulse by Fractionl'; }, []);

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <main className="flex flex-1 flex-col items-center justify-center p-6 text-center [overflow-wrap:anywhere]">
        <p className="mb-2 text-sm text-muted-foreground">Pulse · 404</p>
        <h1 className="mb-4 text-3xl font-bold">Page not found</h1>
        <Link to="/" className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">
          Return to the Fractional Working Index
        </Link>
      </main>
      <SiteFooter />
    </div>
  );
};

export default NotFound;
