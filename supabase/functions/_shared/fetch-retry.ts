// One more chance for a source that was only busy.
//
// trial_wikipedia read each page once, so a single 5xx, 429 or dropped
// connection lost the day's reading for every page (its collector failed on
// 2026-12-21 and the last reading was carried). A 4xx other than 429 is an
// answer, not a hiccup, and comes straight back: 404 means the page is missing.

export interface RetryDeps { fetchImpl?: typeof fetch; wait?: (ms: number) => Promise<void> }

const retryable = (status: number) => status === 429 || status >= 500;

export async function fetchWithRetry(url: string, init: RequestInit = {}, tries = 3, deps: RetryDeps = {}): Promise<Response> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
  for (let i = 1; ; i++) {
    try {
      init.signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(10000);
      const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
      const r = await fetchImpl(url, { ...init, signal });
      if (!retryable(r.status) || i >= tries) return r;
      await r.body?.cancel();
    } catch (e) {
      if (init.signal?.aborted || i >= tries) throw e;
    }
    await wait(2500 * i);
  }
}
