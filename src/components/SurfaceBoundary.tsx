import { Component, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

type Options =
  | { kind: 'page' | 'view'; title: string }
  | { kind: 'dialog'; title: string; dismiss: () => void };

type Props = Options & { children: ReactNode };

// No lazy dependencies here. In particular, a missing dialog library must
// still leave a working close button, Escape and focus containment.
function Notice({ options, failed }: { options: Options; failed: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // A dialog must own focus on the first frame. Even a short invisible
  // delay lost Escape and let another launcher open a second dialog.
  const modal = options.kind === 'dialog';
  const [waiting, setWaiting] = useState(modal);
  useEffect(() => {
    if (failed || modal) return;
    const timer = setTimeout(() => setWaiting(true), 350);
    return () => clearTimeout(timer);
  }, [failed, modal]);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, [modal]);

  if (!failed && !waiting) return <span role="status" className="sr-only">Opening {options.title}…</span>;

  const message = failed
    ? <>We couldn’t open {options.title}. Check your connection and reload when you’re ready.</>
    : <>Opening {options.title}…</>;
  const controls = <>
    <p role={failed ? 'alert' : 'status'}>{message}</p>
    <div>
      {options.kind === 'dialog' && <button type="button" onClick={options.dismiss}>Close</button>}
      {failed && <button type="button" onClick={() => window.location.reload()}>Reload Pulse</button>}
      {options.kind === 'page' && <a href="/">Return to the index</a>}
    </div>
  </>;

  if (options.kind === 'dialog') return (
    <dialog ref={dialog} className="pulse-unavailable" aria-label={options.title}
      onCancel={event => { event.preventDefault(); options.dismiss(); }}>
      {controls}
    </dialog>
  );
  const Element = options.kind === 'page' ? 'main' : 'section';
  return (
    <Element className="pulse-unavailable">
      <h1>{failed ? 'Page unavailable' : 'Pulse'}</h1>
      {controls}
    </Element>
  );
}

// React caches a rejected import. A user-initiated document reload gets a
// fresh asset manifest. Do not auto-refresh, discard input or retry writes.
class SurfaceBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) return <Notice options={this.props} failed />;
    return (
      <Suspense fallback={<Notice options={this.props} failed={false} />}>
        {this.props.children}
      </Suspense>
    );
  }
}

export default SurfaceBoundary;
