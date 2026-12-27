import { Link } from 'react-router-dom';
import fractionlLogo from '@/assets/fractionl-logo-ink.png';
import { BandMark } from '@/components/scale/icons';

// The same top rule as the instrument, for the pages that stand outside it.
const PageTop = () => (
  <header className="pl-top">
    <div className="pl-top-in">
      <div className="pl-brand">
        <img className="pl-wordmark" src={fractionlLogo} alt="Fractionl" />
        <strong className="pl-product"><BandMark />Pulse</strong>
      </div>
      <nav className="pl-resources pl-resources-page" aria-label="Pulse">
        <Link to="/">Back to the index</Link>
      </nav>
    </div>
  </header>
);

export default PageTop;
