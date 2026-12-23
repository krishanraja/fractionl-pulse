// The dated HTML is already readable. Enhance it with the same Pulse
// instrument and canonical URL as a reader who followed a feed link.
const location = new URL(window.location.href);
if (location.searchParams.has('week')) {
  window.history.replaceState(window.history.state, '', '/' + location.search + location.hash);
  void import('./main.tsx');
}
export {};
