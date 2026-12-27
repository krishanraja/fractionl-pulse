// Three line drawings, in the stroke of the text beside them. No icon sits in a circle.
const base = { viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false } as const;
export const Arrow = () => <svg className="pl-arr" {...base}><path d="M4 12h15M13 6l6 6-6 6" /></svg>;
export const Refresh = () => (
  <svg className="pl-arr" {...base}><path d="M20 11a8 8 0 0 0-14.3-4.6L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14.3 4.6l1.7-2.1M20 20v-4.5h-4.5" /></svg>
);
/** The band mark, beside the word Pulse: the dot is a reading and the bar is its band, as each day is drawn in the seven-day chart. The mark closes the bar with two ends. */
export const BandMark = () => (
  <svg className="pl-bandmark" viewBox="0 0 34 16" aria-hidden="true" focusable="false">
    <rect x="0" y="6.5" width="34" height="3" /><rect x="0" y="2" width="3" height="12" /><rect x="31" y="2" width="3" height="12" />
    <circle cx="19" cy="8" r="6" />
  </svg>
);
