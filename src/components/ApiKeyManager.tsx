import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Copy, Check, KeyRound, Trash2 } from 'lucide-react';
import { supabase, SUPABASE_FUNCTIONS_URL } from '@/lib/supabase';
import { activeKeys, type KeyEntry } from '@/lib/keyList';
import { useAuth } from '@/hooks/useAuth';

interface ApiKeyManagerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type Operation = 'GET' | 'POST' | 'DELETE';
const button = 'h-auto min-h-11 whitespace-normal px-3 lg:h-auto';
const expired = 'Sign in again to manage your keys.';
const cap = 'Five keys are active. Revoke an unused key before creating another.';
const failure = {
  GET: 'The key list is unavailable. Reload it to check your active keys.',
  POST: 'Creation could not be confirmed. Reload the list before trying again. Revoke any new key you could not save.',
  DELETE: 'Revocation could not be confirmed. Reload the list before assuming the key has stopped working.',
};

async function request(owner: string, method: Operation, signal: AbortSignal, id?: string) {
  const { data: { session } } = await Promise.race([
    supabase.auth.getSession(),
    new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error()), { once: true })),
  ]);
  signal.throwIfAborted();
  if (!session?.access_token || session.user.id !== owner) throw new Error(expired);
  const query = id ? `?id=${encodeURIComponent(id)}` : method === 'GET' ? '?active=true' : '';
  const response = await fetch(`${SUPABASE_FUNCTIONS_URL}/manage-api-key${query}`, {
    method, signal, cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: method === 'POST' ? JSON.stringify({ label: 'API key' }) : undefined,
  });
  if (response.status === 401) throw new Error(expired);
  const result = await response.json();
  if (!response.ok || !result || result.error) {
    if (result?.error === 'key_limit_reached') throw new Error(cap);
    throw new Error('Request unconfirmed');
  }
  return result;
}

// The session unmounts on close or account change. The one-time value never
// enters durable storage, logs, analytics, the query cache or a shared list.
function KeySession({ owner, close }: { owner?: string; close: () => void }) {
  const [keys, setKeys] = useState<KeyEntry[] | null>(null);
  const [pending, setPending] = useState<Operation | null>('GET');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<KeyEntry | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [manual, setManual] = useState(false);
  const active = useRef<AbortController | null>(null);
  const secret = useRef<HTMLTextAreaElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const waiting = useRef<HTMLParagraphElement>(null);
  const reloaded = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);

  const update = useCallback(async (method: Operation = 'GET', id?: string) => {
    if (active.current || !owner) return;
    const controller = new AbortController();
    active.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 12000);
    setPending(method);
    setNotice('');
    setError('');
    try {
      const receipt = await request(owner, method, controller.signal, id);
      if (controller.signal.aborted) return;
      if (method === 'POST') {
        if (typeof receipt.key !== 'string' || !receipt.key.trim() || !receipt.id) throw new Error();
        setCopied(false);
        setManual(false);
        setFresh(receipt.key);
      }
      if (method === 'DELETE' && (!receipt.revoked || receipt.id !== id)) throw new Error();
      const result = method === 'GET' ? receipt : await request(owner, 'GET', controller.signal);
      const verified = activeKeys(result);
      if (controller.signal.aborted) return;
      if (!verified || (method === 'DELETE' && verified.some(k => k.id === id)) ||
          (method === 'POST' && !verified.some(k => k.id === receipt.id))) throw new Error();
      setKeys(verified);
      if (method === 'DELETE') setNotice('Key revoked. The active list has been updated.');
    } catch (reason) {
      if (active.current !== controller) return;
      setKeys(null);
      setError(reason instanceof Error && [cap, expired].includes(reason.message) ? reason.message : failure[method]);
    } finally {
      window.clearTimeout(timer);
      if (active.current === controller) {
        if (controller.signal.aborted) { setError(failure[method]); setKeys(null); }
        active.current = null;
        setSelected(null);
        setPending(null);
      }
    }
  }, [owner]);

  useEffect(() => {
    void update();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [update]);
  useEffect(() => {
    if (discard) keep.current?.focus();
    else if (selected && !pending) cancel.current?.focus();
    else if (error || notice) feedback.current?.focus();
    else if (fresh) secret.current?.focus();
    else if (reloaded.current && !pending) (create.current ?? feedback.current)?.focus();
    if (!pending) reloaded.current = false;
  }, [selected, fresh, error, notice, discard, pending]);

  const dismiss = () => {
    if (pending === 'POST' || pending === 'DELETE') {
      waiting.current?.focus();
      return;
    }
    if (fresh && !copied) {
      if (discard) keep.current?.focus();
      setDiscard(true);
      return;
    }
    close();
  };

  const copy = async () => {
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(fresh);
      setDiscard(false);
      setCopied(true);
      setManual(false);
    } catch {
      setCopied(false);
      setManual(true);
      secret.current?.focus();
      secret.current?.select();
    }
  };

  const contents = (
    <div className="ph-no-capture min-w-0 space-y-4 text-sm">
      {fresh && (
        <div className="space-y-2 rounded-lg border border-primary/40 p-3">
          <label className="font-medium" htmlFor="new-key">Save this key now. It appears only once.</label>
          <textarea
            id="new-key" ref={secret} rows={3} readOnly spellCheck={false} autoComplete="off"
            className="block w-full resize-none break-all rounded border border-muted-foreground bg-background p-2 font-mono text-base"
            onFocus={e => e.target.select()} value={fresh}
          />
          <p role="status">{manual ? 'Clipboard unavailable. Copy the selected key manually.' :
            copied ? 'Copied. Keep this key private.' : <>Send it only in the <code>x-api-key</code> header.</>}</p>
          <div className="flex flex-wrap gap-2">
            <Button className={button} onClick={copy}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} Copy key
            </Button>
            <Button variant="outline" className={button} onClick={() => {
              setDiscard(false);
              setFresh(null);
              window.requestAnimationFrame(() => (create.current ?? feedback.current)?.focus());
            }}>I saved it</Button>
          </div>
          {discard && (
            <div className="space-y-2">
              <p role="alert">Closing will hide this key forever. It will still be active.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" ref={keep} className={button} onClick={() => setDiscard(false)}>Keep open</Button>
                <Button variant="destructive" className={button} onClick={close}>Close without saving</Button>
              </div>
            </div>
          )}
        </div>
      )}
      {pending && <p role="status" tabIndex={-1} ref={waiting}>{pending === 'GET' ? 'Loading active keys…' :
        pending === 'POST' ? 'Stay here while we create the key and check your list…' : 'Stay here while we check revocation…'}</p>}
      {error && <p ref={feedback} tabIndex={-1} role="alert" className="font-medium text-red-800 dark:text-red-200">{error}</p>}
      {notice && <p ref={feedback} tabIndex={-1} role="status">{notice}</p>}
      {error === expired && !fresh && (
        <Button asChild className={button}><Link to="/login?next=api">Sign in again</Link></Button>
      )}
      {error && error !== expired && <Button variant="outline" className={button} onClick={() => {
        reloaded.current = true;
        void update();
      }}>Reload keys</Button>}
      {keys && (
        <>
          {keys.length === 0 && !pending && <p>No active keys.</p>}
          <ul className="space-y-2">
            {keys.map(key => (
              <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                <div>
                  <span className="font-medium">{key.label}</span>
                  <p className="text-muted-foreground">{key.usage}</p>
                </div>
                {selected?.id === key.id ? (
                  <div className="w-full space-y-2">
                    <p>Revoke this key permanently? Any integration using it will stop working.</p>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" className={button} ref={cancel} disabled={!!pending} onClick={() => {
                        setSelected(null);
                        window.requestAnimationFrame(() => document.getElementById(`revoke-${key.id}`)?.focus());
                      }}>Cancel</Button>
                      <Button variant="destructive" className={button} disabled={!!pending} onClick={() => void update('DELETE', key.id)}>
                        Confirm revocation
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button variant="outline" className={button} disabled={!!pending || !!selected || !!fresh}
                    aria-label={`Revoke ${key.label}`} id={`revoke-${key.id}`}
                    onClick={() => { setNotice(''); setSelected(key); }}>
                    <Trash2 aria-hidden="true" /> Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {keys.length >= 5 ? <p ref={feedback} tabIndex={-1}>{cap}</p> :
            <Button className={`${button} w-full`} ref={create} onClick={() => void update('POST')}
              disabled={!!pending || !!selected || !!fresh}>
              <KeyRound aria-hidden="true" /> Generate a new key
            </Button>}
        </>
      )}
    </div>
  );

  return (
    <Dialog open onOpenChange={next => { if (!next) dismiss(); }}>
      <DialogContent className="ph-no-capture max-h-[92dvh] w-[calc(100%-1.25rem)] max-w-lg grid-cols-[minmax(0,1fr)] overflow-y-auto p-5 [overflow-wrap:anywhere] sm:p-6"
        onCloseAutoFocus={event => { event.preventDefault(); document.getElementById('api-manager')?.focus(); }}
        onPointerDownOutside={event => {
          if (fresh) event.preventDefault();
        }}>
        <DialogTitle className="pr-9">API keys</DialogTitle>
        <DialogDescription>
          Reading the index is free. Optional keys track usage, with 1,000 requests a day for each new key.
          You can have five active keys.
        </DialogDescription>
        {owner ? contents :
          <Button asChild className={button}><Link to="/login?next=api">Sign in to manage keys</Link></Button>}
      </DialogContent>
    </Dialog>
  );
}

export default function ApiKeyManager({ open, onOpenChange }: ApiKeyManagerProps) {
  const { user } = useAuth();
  if (!open) return null;
  return <KeySession key={user?.id} owner={user?.id} close={() => onOpenChange(false)} />;
}
