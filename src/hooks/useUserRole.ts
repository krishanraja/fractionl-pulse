import { useEffect, useState, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { ROLES } from '../../supabase/functions/_shared/role-windows.ts';

export const FRACTIONAL_ROLES = [
  ROLES.cmo, ROLES.cfo, ROLES.cto, ROLES.coo, ROLES.cro, ROLES.ceo,
] as const;

export type FractionalRole = (typeof FRACTIONAL_ROLES)[number];

function knownRole(value: unknown): value is FractionalRole {
  return typeof value === 'string' && FRACTIONAL_ROLES.some(role => role === value);
}
function read(key: string) {
  try {
    const value = localStorage.getItem(key);
    return knownRole(value) ? value : null;
  } catch { return null; }
}
function store(key: string, role: FractionalRole) {
  try { localStorage.setItem(key, role); return true; }
  catch { return false; }
}

export function useUserRole() {
  const { user } = useAuth();
  const userId = user?.id;
  const signupRole = user?.user_metadata?.business_type;
  const key = user ? `fwi_role:${user.id}` : 'fwi_role';
  const [selection, setSelection] = useState(() => ({ key, role: read(key) }));
  const [notice, setNotice] = useState('');
  const revision = useRef(0);
  const saves = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    const version = ++revision.current;
    const stored = read(key);
    setSelection({ key, role: stored });
    setNotice('');
    function sync(event: StorageEvent) {
      if (event.key !== key && event.key !== null) return;
      revision.current++;
      setSelection({ key, role: read(key) });
      setNotice('');
    }
    window.addEventListener('storage', sync);
    if (userId && !stored) {
      void (async () => {
        const { data } = await supabase.from('user_profiles')
          .select('business_type').eq('user_id', userId).maybeSingle();
        if (!active || version !== revision.current) return;
        const role = knownRole(data?.business_type) ? data.business_type : signupRole;
        if (!knownRole(role)) return;
        setSelection({ key, role });
        store(key, role);
      })().catch(() => { /* The picker remains usable without a profile. */ });
    }
    return () => { active = false; window.removeEventListener('storage', sync); };
  }, [key, signupRole, userId]);

  const setRole = useCallback(async (next: string) => {
    if (!knownRole(next)) return;
    const version = ++revision.current;
    setSelection({ key, role: next });
    const saved = store(key, next);
    setNotice(saved ? '' : 'Storage is unavailable. This choice may reset when you reload.');
    if (!user) return;
    // A quick second selection must remain the last write, including when
    // the first request was slow. Hydration never writes to a profile.
    saves.current = saves.current.then(async () => {
      if (version !== revision.current) return;
      const { error } = await supabase.from('user_profiles')
        .upsert({ user_id: user.id, email: user.email, business_type: next }, { onConflict: 'user_id' });
      if (error) throw error;
    }).catch(() => {
      if (version === revision.current) setNotice(saved
        ? 'This role is saved on this device. Your profile could not sync.'
        : 'This role is available for this page only. Choose again to retry saving.');
    });
    await saves.current;
  }, [key, user]);

  return { role: selection.key === key ? selection.role : null, setRole, notice };
}
