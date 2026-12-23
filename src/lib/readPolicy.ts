// PostgREST has its own multi-second retry sequence. Public queries opt out
// of that sequence and let React Query own one retry, cancel and recovery.
export const readPolicy = {
  retry: 1,
  retryDelay: 350,
  networkMode: 'always',
  staleTime: 2 * 60 * 1000,
} as const;

export function readSignal(signal: AbortSignal) {
  if (AbortSignal.any && AbortSignal.timeout) return AbortSignal.any([signal, AbortSignal.timeout(6500)]);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 6500);
  const cancel = () => { window.clearTimeout(timer); controller.abort(); };
  if (signal.aborted) cancel();
  else signal.addEventListener('abort', cancel, { once: true });
  return controller.signal;
}
