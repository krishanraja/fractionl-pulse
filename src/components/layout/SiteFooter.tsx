import { Link } from 'react-router-dom';

const COMPANY_NOTE = 'Pulse is a Mindmaker LLC company. Mindmaker Ltd in the UK.';

interface SiteFooterProps {
  /** `instrument` uses the chart-paper styles of the product; `page` uses the shared muted text tokens. */
  variant?: 'instrument' | 'page';
}

const SiteFooter = ({ variant = 'page' }: SiteFooterProps) => {
  if (variant === 'instrument') {
    return (
      <footer className="pulse-site-footer pl-foot">
        <p>{COMPANY_NOTE}</p>
        <nav aria-label="Legal">
          <Link to="/terms">Terms</Link>
          <Link to="/privacy">Privacy</Link>
        </nav>
      </footer>
    );
  }

  return (
    <footer className="mx-auto mt-10 flex max-w-5xl flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4 pb-6 text-center text-xs leading-5 text-muted-foreground">
      <p className="text-balance">{COMPANY_NOTE}</p>
      <nav aria-label="Legal" className="flex gap-3">
        <Link to="/terms" className="inline-flex min-h-11 min-w-11 items-center justify-center underline underline-offset-2 hover:text-foreground">Terms</Link>
        <Link to="/privacy" className="inline-flex min-h-11 min-w-11 items-center justify-center underline underline-offset-2 hover:text-foreground">Privacy</Link>
      </nav>
    </footer>
  );
};

export default SiteFooter;
