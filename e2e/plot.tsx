// Draws the reading at any value, by the site's own component. A test imports this from the page,
// because the published method cannot reach every value the scale can hold.
import { createRoot } from 'react-dom/client';
import { ReadingHero } from '@/components/reading/ReadingHero';
import type { FWIData } from '@/lib/types';

export function draw(at: HTMLElement, low: number, high: number) {
  const overall = Math.round((low + high) / 2);
  const data = { asOf: '2026-12-22', today: { overall, range: { low, high }, delta30d: 1 } } as FWIData;
  createRoot(at).render(
    <ReadingHero data={data} compact={false} isLoading={false} refreshing={false} level={overall < 50 ? 'Contracting' : 'Surging'}
      coverage={100} carry={null} onRefresh={() => {}} />,
  );
}
