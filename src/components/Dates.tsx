import { Children, Fragment, type ReactNode } from 'react';

const month = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*';
const DATE = new RegExp(`(\\d{4}-\\d{2}-\\d{2}|\\b\\d{1,2} ${month}\\b(?: \\d{4})?)`);

/** Running text in which a date is never split across two lines. The words are untouched. */
export function Dates({ children }: { children: ReactNode }) {
  return <>{Children.map(children, child => typeof child !== 'string' ? child
    : child.split(DATE).map((part, i) => i % 2 ? <span key={i} className="pl-date">{part}</span> : <Fragment key={i}>{part}</Fragment>))}</>;
}
