// Render only account-free components, using the project's existing TSX
// loader. No listener, app entry point, auth client, trackers or .env files.
import { join } from 'node:path';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';

export async function renderPublicPages(root) {
  const vite = await createServer({
    root, configFile: false, envDir: false, appType: 'custom',
    resolve: { alias: { '@': join(root, 'src') } },
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const pages = new Map();
    for (const [path, component] of [
      ['/terms', '/src/pages/Terms.tsx'],
      ['/privacy', '/src/pages/Privacy.tsx'],
      ['/pricing', '/src/components/PublicOffers.tsx'],
    ]) {
      const { default: Page } = await vite.ssrLoadModule(component);
      const view = createElement(StaticRouter, { location: path }, createElement(Page));
      pages.set(path, renderToStaticMarkup(view));
    }
    return pages;
  } finally {
    await vite.close();
  }
}
