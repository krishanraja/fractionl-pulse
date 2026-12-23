import { useEffect, useState } from 'react';

export interface VisualViewportMetrics {
  height: number | null;
  offsetTop: number;
}

const inactive = { height: null, offsetTop: 0 };

function measure(): VisualViewportMetrics {
  if (typeof window === 'undefined') return inactive;
  const viewport = window.visualViewport;
  return { height: viewport?.height ?? window.innerHeight, offsetTop: viewport?.offsetTop ?? 0 };
}

/** Keep portal controls within the space left by a software keyboard. */
export const useVisualViewport = (active: boolean) => {
  const [metrics, setMetrics] = useState(() => active ? measure() : inactive);
  useEffect(() => {
    if (!active) return;
    const viewport = window.visualViewport ?? window;
    const root = document.documentElement;
    let previous: VisualViewportMetrics = inactive;
    const update = () => {
      const next = measure();
      if (previous.height === next.height && previous.offsetTop === next.offsetTop) return;
      previous = next;
      setMetrics(current => current.height === next.height && current.offsetTop === next.offsetTop ? current : next);
      root.style.setProperty('--pulse-visual-height', `${next.height}px`);
      root.style.setProperty('--pulse-visual-offset-top', `${next.offsetTop}px`);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);

    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      root.style.removeProperty('--pulse-visual-height');
      root.style.removeProperty('--pulse-visual-offset-top');
      setMetrics(inactive);
    };
  }, [active]);

  return active ? metrics : inactive;
};
