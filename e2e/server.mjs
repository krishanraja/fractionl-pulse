// Separate cache and no filesystem watcher, HMR channel, .env files or
// access to any running development server. Playwright owns the listener.
import { createServer } from 'vite';
const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid test port');
const server = await createServer({
  mode: 'test', envDir: false, envPrefix: 'PULSE_E2E_',
  cacheDir: `node_modules/.vite-pulse-test-${port}`,
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false, watch: null, ws: false, open: false },
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://pulse-fixture.invalid'),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('fixture-anonymous'),
  },
});
await server.listen();
for (const signal of ['SIGTERM','SIGINT']) process.once(signal, async () => {
  await server.close();
  process.exit(0);
});
