// The loopback service is the sole owner of the simulated history. Do not
// use a cached screen as a fallback. An older page can never address a new
// example with its old ID, even if both have the same journal version.
let version = 0;
let closed = false;
// A dropped withdrawal cannot silently turn into a normal read on
// reload. Store a hold for this tab and example only, never a result.
const withdrawalKey = 'pulse-pending-' + config.holdKey;
let revoking = history.state?.pendingWithdrawal === config.holdKey;
try {
  revoking ||= sessionStorage.getItem(withdrawalKey) === '1';
} catch {
  /* History still covers a reload with tab storage disabled. */
}
function markWithdrawal(value) {
  revoking = value;
  remember();
  try {
    if (value) sessionStorage.setItem(withdrawalKey, '1');
    else sessionStorage.removeItem(withdrawalKey);
  } catch {
    /* In memory only when the browser disables both mechanisms. */
  }
}
let expiry = 0;
let visit = 0;
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('pulse-' + id) : null;
const validVersion = (v) => Number.isSafeInteger(v) && v > 0;

async function request(path, write = false) {
  const headers = { 'X-Pulse-Example': id };
  if (write) headers['X-Pulse-Version'] = String(version);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch('/' + path, {
      method: write ? 'POST' : 'GET',
      headers,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(String(res.status));
    return res.status === 204 ? null : await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function verified(frame, key) {
  const { sample, version: v, full, ...screen } = frame;
  if (
    screen.book !== key ||
    !validVersion(v) ||
    v < version ||
    (full !== undefined && typeof full !== 'boolean') ||
    typeof sample !== 'string'
  )
    return false;
  if (sample === 'review' || sample === 'pending') {
    return (
      screen.report?.status === 'withheld' &&
      screen.report.reason === sample &&
      screen.report.synthetic === true &&
      !screen.previous &&
      !screen.unavailable
    );
  }
  // Match the exact projected bytes for the requested selection. This is
  // a consistency check for this fixed dataset, not proof of identity.
  const bytes = new TextEncoder().encode(JSON.stringify(screen));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return config.expected[sample]?.[key] === btoa(String.fromCharCode(...digest));
}

async function readView(key, action) {
  const write = action && action !== 'read';
  if (closed && action !== 'fresh') return hold('permission');
  if (revoking && action !== 'withdrawn') return hold('revoking');
  const initial = expiry;
  if (action === 'withdrawn') markWithdrawal(true);
  let confirmed = false;
  try {
    if (write) {
      if (revoking && !version) {
        // A reloaded tab has only the hold. Recover the version without
        // requesting any book. Repeating a withdrawal is idempotent.
        const status = await request('status');
        if (!validVersion(status.version)) throw new Error('Unknown version');
        version = status.version;
      }
      const change = await request('case/' + action, true);
      if (action === 'fresh' && change === null) {
        channel?.postMessage('ended');
        location.reload();
        return hold('loading');
      }
      if (!validVersion(change?.version)) throw new Error('Invalid change');
      version = Math.max(change.version, version);
      confirmed = true;
      channel?.postMessage(change.version);
    }
    // A response may have spent time in transit while another tab changed
    // the case. Verify the version again before rendering any figures.
    for (let pass = 0; pass < 2; pass++) {
      const started = visit;
      const frame = await request('book/' + key);
      // A notification may have advanced the journal during this read.
      // Re-read the selected book, just as when the status check advances.
      if (validVersion(frame?.version) && frame.version < version) continue;
      if (!(await verified(frame, key))) throw new Error('Invalid projection');
      const status = await request('status');
      if (frame.version !== status.version || frame.version < version) continue;
      if (frame.sample === 'withdrawn') {
        closed = true;
        markWithdrawal(false);
      }
      if (revoking) return hold('revoking');
      if (initial !== expiry && !closed) return hold(view.sample === 'ended' ? 'ended' : 'connection');
      // During a quick tab switch the write is already complete. Recheck
      // just the view so that a delayed read cannot restore old figures.
      if (visit !== started && !document.hidden && !closed) continue;
      version = frame.version;
      return frame;
    }
    return hold(revoking ? 'revoking' : 'conflict');
  } catch (error) {
    if (error.message === '410') return hold('ended');
    if (revoking) return hold('revoking');
    if (error.message === '409') return hold('conflict');
    return hold(write && !confirmed ? 'uncertain' : 'connection');
  }
}

// Background views cannot keep a sheet of figures or an open proof.
// Notifications carry no book, counts or user identifiers. A lightweight
// status check also covers browsers without BroadcastChannel.
let previousFocus;
function hide() {
  if (closed || revoking || (!busy && !view.version)) return;
  previousFocus ||= locateFocus();
  visit++;
  display(hold('loading'));
}
function restore() {
  if (document.hidden || closed || revoking || busy || view.sample !== 'loading') return;
  const focus = previousFocus;
  previousFocus = null;
  update(null, focus);
}
document.addEventListener('visibilitychange', () => (document.hidden ? hide() : restore()));
window.addEventListener('pagehide', hide);
window.addEventListener('pageshow', restore);
function showInterruption(reason) {
  const focus = locateFocus();
  display(hold(reason));
  announce(focus ? $('#comparison') : null);
}
window.addEventListener('offline', () => {
  expiry++;
  if (!closed && !revoking) showInterruption('connection');
});
channel?.addEventListener('message', (e) => {
  if (e.data === 'ended') {
    expiry++;
    showInterruption('ended');
  } else if (validVersion(e.data) && e.data > version && !closed) {
    version = e.data;
    if (!document.hidden && !busy && !revoking) update(null, locateFocus());
  }
});
async function check() {
  if (document.hidden || busy || closed || revoking || !view.version) return;
  const at = version;
  try {
    const status = await request('status');
    if (document.hidden || busy || at !== version) return;
    if (!validVersion(status.version) || status.version < at) throw new Error('Invalid version');
    if (status.version > at) {
      version = status.version;
      update(null, locateFocus());
    }
  } catch (error) {
    if (document.hidden || busy || at !== version) return;
    showInterruption(error.message === '410' ? 'ended' : 'connection');
  }
}
function schedule() {
  setTimeout(async () => {
    await check();
    schedule();
  }, 2000);
}
schedule();
