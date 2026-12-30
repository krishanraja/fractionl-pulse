// Load the real modules with method v3 switched on, as the go-live release will.
// Only the one switch line changes. Import the method modules dynamically, after this.
import { registerHooks } from 'node:module';

export const link = {
  id: 'fwi-v3-2027-01-11', effective: '2027-01-11', link_offset: -8.2,
  link_window: { n: 28, first: '2026-12-14', last: '2027-01-10' },
};
const off = 'export const V3_LINK: MethodLink | null = null;';
registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    if (!url.endsWith('/_shared/fwi-method.ts')) return loaded;
    const source = String(loaded.source);
    // Once the release itself sets the link, the tests run on that link.
    if (!source.includes(off)) return loaded;
    return { ...loaded, source: source.replace(off, `export const V3_LINK: MethodLink | null = ${JSON.stringify(link)};`) };
  },
});
