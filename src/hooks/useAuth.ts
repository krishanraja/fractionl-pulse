import { useState, useEffect, createContext, useContext, createElement } from 'react';
import type { User, Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { accountError, authFlow } from '@/lib/authFlow';
import { emitEvent } from '@/lib/attribution';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  isLoading: boolean;
  isPasswordRecovery: boolean;
  signInWithEmail: (email: string, password: string) => Promise<{ error: string | null }>;
  signUpWithEmail: (email: string, password: string, role: string) => Promise<{ error: string | null; signedIn: boolean }>;
  resetPassword: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (password: string) => Promise<{ error: string | null }>;
  signInWithGoogle: () => Promise<{ error: string | null }>;
  signOut: () => Promise<boolean>;
  joinWaitlist: (email: string) => Promise<{ error: string | null }>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider(props: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);

  useEffect(() => {
    // Supabase sends INITIAL_SESSION on subscription. A late getSession
    // response must never replace a newer auth event or dismiss recovery.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session);
      setUser(session?.user ?? null);
      setIsLoading(false);
      if (event === 'PASSWORD_RECOVERY') setIsPasswordRecovery(true);
      if (event === 'SIGNED_OUT' || event === 'SIGNED_IN') setIsPasswordRecovery(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  const signInWithEmail = async (email: string, password: string) => {
    const { error, data } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error ? accountError(error.code, error.status) : data.session ? null : 'Sign in could not be confirmed. Try again.' };
  };

  const signUpWithEmail = async (email: string, password: string, role: string) => {
    const { error, data } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { business_type: role },
        emailRedirectTo: window.location.origin + authFlow(window.location.search).callback,
      },
    });
    return { error: error ? accountError(error.code, error.status) : null, signedIn: Boolean(data.session) };
  };

  const resetPassword = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + authFlow(window.location.search).recovery,
    });
    return { error: error ? accountError(error.code, error.status) : null };
  };

  const updatePassword = async (password: string) => {
    const { error } = await supabase.auth.updateUser({ password });
    if (!error) setIsPasswordRecovery(false);
    return { error: error ? accountError(error.code, error.status) : null };
  };

  const signInWithGoogle = async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + authFlow(window.location.search).callback },
    });
    return { error: error ? accountError(error.code, error.status) : null };
  };

  const signOut = async () => {
    try {
      const { error } = await supabase.auth.signOut();
      return !error;
    } catch { return false; }
  };

  // Waitlist: just insert email into a waitlist table (no auth required)
  // The table has joined_at with a default, so we only need to send email
  // Using insert instead of upsert because RLS only allows INSERT, not UPDATE
  const joinWaitlist = async (email: string) => {
    const { error } = await supabase
      .from('waitlist')
      .insert({ email });
    // If email already exists, treat as success (they're already on the list)
    if (!error || error.code === '23505') {
      // Record the conversion with first-touch attribution (no-ops until wired).
      void emitEvent('signed_up', { email });
      return { error: null };
    }
    return { error: error.message ?? null };
  };

  const value: AuthContextType = {
    user, session, isLoading, isPasswordRecovery,
    signInWithEmail, signUpWithEmail, resetPassword, updatePassword, signInWithGoogle, signOut, joinWaitlist,
  };

  return createElement(AuthContext.Provider, { value }, props.children);
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
