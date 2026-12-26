import type { Mover } from '@/lib/types';
import { vars } from '@/components/scale/zones';

interface SignalsTableProps {
  /** null while the register is read. */
  movers: Mover[] | null;
}

const sanitizeSkillName = (skill: string) => {
  const nameMap: Record<string, string> = {
    'Brave News Coverage': 'News Coverage',
    'Web Discourse': 'Online Discourse',
    'Prestige Media': 'Major Publications',
    'Audio Culture': 'Podcast Mentions',
    'Community Buzz': 'Community Discourse',
    'Marketplace Listings': 'Marketplace Supply',
    'Supply Intent': 'Supply Search Interest',
    'Self-Employment Rate': 'Self-Employment',
  };
  return Object.prototype.hasOwnProperty.call(nameMap, skill) ? nameMap[skill] : skill;
};

const sanitizeNote = (note: string) =>
  note.replace(/\s*\(Brave\)/gi, '').replace(/\s*\(NewsAPI\)/gi, '');

const TYPE_LABEL: Record<string, string> = {
  demand: 'Hiring activity',
  supply: 'Executive availability',
  culture: 'Market interest',
};

// One register for every width. The distance from the daily mean is drawn on
// its own rule, which is centred on the mean and is never the 0 to 100 index scale.
const SignalsTable = ({ movers }: SignalsTableProps) => {
  if (!movers) {
    // The rule and its rows hold their room, with nothing on them, until the register is read.
    return (
      <div key="waiting" className="pl-plot pl-plot-signals pl-signals-room">
        <div className="pl-row pl-row-ruler">
          <p className="pl-g" role="status">Retrieving the signal register…</p>
          <div className="pl-c pl-ruler" aria-hidden="true"><div className="pl-nums" /><svg className="pl-ticks" focusable="false" /></div>
        </div>
        <div className="pl-field" aria-hidden="true">
          {[0, 1, 2, 3].map(row => <div key={row} className="pl-row pl-row-signal"><div className="pl-g" /><div className="pl-c" /></div>)}
        </div>
      </div>
    );
  }
  if (movers.length === 0) {
    return <div className="pulse-register-empty pl-empty"><p>No role comparisons were published for this reading. We cannot tell whether demand changed.</p></div>;
  }
  const reach = Math.max(100, Math.ceil(Math.max(...movers.map(m => Math.abs(m.change_pct))) / 50) * 50);
  const place = (pct: number) => 50 + pct / reach * 50;
  const steps = [-reach, -reach / 2, 0, reach / 2, reach];
  const signed = (pct: number) => `${pct > 0 ? '+' : ''}${pct}%`;

  return (
    <div key="register" className="pulse-signal-register pl-plot pl-plot-signals" role="table" aria-label="Reported signals compared with the daily mean">
      <div className="pl-row pl-row-ruler" role="row">
        <div className="pl-g pl-sigcols">
          <span role="columnheader">Signal</span>
          <span role="columnheader">What it measures</span>
          <span role="columnheader">Vs. daily mean</span>
          <span role="columnheader" className="sr-only">Evidence</span>
        </div>
        <div className="pl-c pl-ruler" aria-hidden="true">
          <div className="pl-nums">
            {steps.map((step, i) => (
              <span key={step} style={vars({ '--v': i * 25 })} className={i === 0 ? 'is-first' : i === 4 ? 'is-last' : undefined}>{step === 0 ? '0%' : signed(step)}</span>
            ))}
          </div>
          <svg className="pl-ticks" focusable="false">
            {Array.from({ length: 9 }, (_, k) => k * 12.5).map(n => (
              <line key={n} x1={`${n}%`} x2={`${n}%`} y1={n === 50 ? 0 : n % 25 === 0 ? 4 : 9} y2="14" className={n === 50 ? 'is-edge' : undefined} />
            ))}
          </svg>
        </div>
      </div>
      <div className="pl-field">
        <div className="pl-sheet pl-sheet-plain" aria-hidden="true">
          <svg className="pl-grid" focusable="false">
            {[0, 25, 75, 100].map(n => <line key={n} x1={`${n}%`} x2={`${n}%`} y1="0" y2="100%" className="is-ten" />)}
          </svg>
          <i className="pl-needle-line" style={vars({ '--v': 50 })} />
        </div>
        {movers.map((mover, index) => {
          const at = place(mover.change_pct);
          return (
            <div key={index} className="pulse-signal-card pl-row pl-row-signal" role="row">
              <div className="pl-g">
                <strong role="rowheader">{sanitizeSkillName(mover.skill)}</strong>
                <span className="pl-sigkind" role="cell">{TYPE_LABEL[mover.type] ?? TYPE_LABEL.demand}</span>
                <b className="pl-val pulse-signal-change" role="cell">{signed(mover.change_pct)}</b>
                <span className="pl-sigproof" role="cell">{sanitizeNote(mover.note)}</span>
              </div>
              <div className="pl-c" aria-hidden="true">
                <span className="pl-link pl-link-thick" style={vars({ '--a': Math.min(50, at), '--b': Math.max(50, at) })} />
                <span className="pl-mark pl-mark-dot is-large" style={vars({ '--v': at })} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default SignalsTable;
