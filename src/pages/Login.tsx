import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ArrowRight } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { FRACTIONAL_ROLES } from '@/hooks/useUserRole';
import { authFlow } from '@/lib/authFlow';
import fractionlLogo from '@/assets/fractionl-logo.png';
import fractionlIcon from '@/assets/fractionl-icon.png';
import SiteFooter from '@/components/layout/SiteFooter';

type Mode = 'login' | 'signup' | 'reset' | 'recovery';
type Success = 'confirmation' | 'sent' | 'updated';
const titles = {
  login: 'Sign in to Pulse', signup: 'Create your account', reset: 'Reset your password',
  recovery: 'Choose a new password', confirmation: 'Check your email', sent: 'Check your email',
  updated: 'Password updated',
};
const submitText = { login: 'Sign in', signup: 'Create account', reset: 'Send recovery link', recovery: 'Update password' };
const action = 'h-auto min-h-11 w-full whitespace-normal px-[12px] lg:h-auto';
const switchStyle = 'inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4';

const Login = () => {
  const { search, hash } = useLocation();
  const flow = authFlow(search);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('');
  const [mode, setMode] = useState<Mode>('login');
  const [success, setSuccess] = useState<Success | null>(null);
  const [pending, setPending] = useState<'google' | 'email' | null>(null);
  const [error, setError] = useState<string | null>(() =>
    new URLSearchParams(hash.slice(1)).has('error') || new URLSearchParams(search).has('error')
      ? 'That link is unavailable or has expired. Sign in or request a new link.' : null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const navigate = useNavigate();
  const {
    signInWithEmail, signUpWithEmail, signInWithGoogle, resetPassword,
    updatePassword, isPasswordRecovery, user, isLoading,
  } = useAuth();
  const busy = Boolean(pending) || isLoading;
  const canSignIn = mode === 'login' || mode === 'signup';

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setPassword('');
    setSuccess(null);
  };
  useEffect(() => {
    if (isPasswordRecovery) switchMode('recovery');
  }, [isPasswordRecovery]);

  useEffect(() => {
    document.title = `${titles[success ?? mode]} | Pulse by Fractionl`;
    heading.current?.focus();
  }, [mode, success]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error, pending]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setPending('email');
    try {
      if (mode === 'reset') {
        const response = await resetPassword(email.trim());
        if (response.error) setError(response.error);
        else setSuccess('sent');
      } else if (mode === 'recovery') {
        if (!isPasswordRecovery || !user) {
          setError('Recovery has expired. Request another link.');
          return;
        }
        const response = await updatePassword(password);
        if (response.error) setError(response.error);
        else { setPassword(''); setSuccess('updated'); }
      } else if (mode === 'login') {
        const response = await signInWithEmail(email.trim(), password);
        if (response.error) setError(response.error);
        else navigate(flow.returnTo, { replace: true });
      } else {
        const response = await signUpWithEmail(email.trim(), password, role);
        if (response.error) setError(response.error);
        else if (response.signedIn) navigate(flow.returnTo, { replace: true });
        else {
          // The role belongs to the new account's metadata. Never overwrite
          // a guest or a different account's preference during confirmation.
          setPassword('');
          setSuccess('confirmation');
        }
      }
    } catch {
      setError('Pulse could not confirm that request. Check your connection and try again.');
    } finally {
      setPending(null);
    }
  };

  const google = async () => {
    if (busy) return;
    setError(null);
    setPending('google');
    try {
      const response = await signInWithGoogle();
      if (response.error) setError(response.error);
    } catch {
      setError('Google sign-in is unavailable. Try again or use email.');
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <main className="flex flex-1 [overflow-wrap:anywhere]">
        <div className="flex min-w-0 flex-1 items-center justify-center px-[18px] py-8 sm:p-8">
          <div className="ph-no-capture w-full min-w-0 max-w-sm space-y-6">
            <div className="space-y-4 text-center">
              <img src={fractionlLogo} alt="Fractionl" className="mx-auto h-10 max-w-full object-contain" />
              <div>
                <h1 tabIndex={-1} ref={heading} className="text-xl font-semibold text-foreground">{titles[success ?? mode]}</h1>
                {!success && (
                  <p className="mt-1 text-sm text-muted-foreground">
                    {mode === 'reset' ? 'Enter your account email to request a recovery link.'
                      : mode === 'recovery' ? 'Use at least eight characters and a unique password.'
                      : flow.api ? 'Manage your optional API key. The index and API are free to read without a key.'
                      : 'Save your role across devices. The index is free to read without an account.'}
                  </p>
                )}
              </div>
            </div>
            {success ? (
              <div className="space-y-4 text-center">
                <p className="text-sm text-muted-foreground" role="status">
                  {success === 'confirmation'
                    ? <>Look for a confirmation link at <strong>{email}</strong>. If you already have an account, sign in below.</>
                    : success === 'sent'
                    ? <>If <strong>{email}</strong> has an account, look for a recovery link in your inbox or spam folder.</>
                    : 'Your new password is active.'}
                </p>
                {success === 'updated'
                  ? <Button asChild className={action}><Link to={flow.returnTo}>{flow.api ? 'Manage API keys' : 'Return to the index'}</Link></Button>
                  : <button type="button" className={switchStyle} onClick={() => switchMode('login')}>Back to sign in</button>}
              </div>
            ) : (
              <>
                <form onSubmit={handleSubmit} className="space-y-4" aria-busy={busy}>
                  {mode !== 'recovery' && (
                    <div className="space-y-2">
                      <Label htmlFor="email">Email</Label>
                      <Input
                        id="email" type="email" value={email}
                        onChange={e => setEmail(e.target.value)} autoComplete="email"
                        required disabled={busy} className="h-auto min-h-11 min-w-0 border-muted-foreground"
                      />
                    </div>
                  )}
                  {mode !== 'reset' && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-x-2">
                        <Label htmlFor="password">{mode === 'recovery' ? 'New password' : 'Password'}</Label>
                        {mode === 'login' && (
                          <button type="button" disabled={busy} onClick={() => switchMode('reset')} className={switchStyle}>
                            Forgot password?
                          </button>
                        )}
                      </div>
                      <Input
                        id="password" type="password" value={password}
                        onChange={e => setPassword(e.target.value)}
                        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                        required disabled={busy} minLength={mode === 'login' ? undefined : 8}
                        className="h-auto min-h-11 min-w-0 border-muted-foreground"
                        aria-describedby={mode === 'signup' ? 'password-hint' : undefined}
                      />
                      {mode === 'signup' && <p id="password-hint" className="text-sm text-muted-foreground">Use at least eight characters.</p>}
                    </div>
                  )}
                  {mode === 'signup' && (
                    <div className="space-y-2">
                      <Label htmlFor="role">Your fractional role</Label>
                      <select
                        id="role" value={role} onChange={e => setRole(e.target.value)} required disabled={busy}
                        className="block min-h-11 w-full min-w-0 max-w-full rounded-md border border-muted-foreground bg-background px-[8px] py-2 text-base"
                      >
                        <option value="" disabled>Select role</option>
                        {FRACTIONAL_ROLES.map(r => <option key={r} value={r}>{r}</option>)}
                      </select>
                    </div>
                  )}
                  {error && (
                    <p ref={errorRef} id="auth-error" role="alert" tabIndex={-1} className="text-sm font-medium text-red-800 dark:text-red-200">{error}</p>
                  )}
                  <Button type="submit" className={action} disabled={busy}>
                    {pending === 'email' ? 'Working…' : submitText[mode]}
                    <ArrowRight size={16} aria-hidden="true" />
                  </Button>
                </form>
                {canSignIn && (
                  <Button variant="outline" className={action} disabled={busy} onClick={google} type="button">
                    <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24">
                        <path fill="currentColor" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                        <path fill="currentColor" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                        <path fill="currentColor" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                        <path fill="currentColor" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                      </svg>
                    {pending === 'google' ? 'Opening Google…' : 'Continue with Google'}
                  </Button>
                )}
                <div className="text-center text-sm text-muted-foreground">
                  {mode === 'login'
                    ? <>New to Pulse?{' '}<button disabled={busy} onClick={() => switchMode('signup')} className={switchStyle}>Create account</button></>
                    : mode === 'recovery'
                    ? <button disabled={busy} onClick={() => switchMode('reset')} className={switchStyle}>Request a new link</button>
                    : <button disabled={busy} onClick={() => switchMode('login')} className={switchStyle}>Back to sign in</button>}
                </div>
              </>
            )}
            <div className="border-t border-border pt-2 text-center">
              <Link className={switchStyle} to="/">Read the free index</Link>
            </div>
          </div>
        </div>

        <aside className="hidden min-w-0 flex-1 items-center justify-center bg-gradient-to-br from-primary/5 via-secondary/10 to-primary/5 p-12 lg:flex">
          <div className="max-w-md space-y-8">
            <img src={fractionlIcon} alt="" className="h-20 w-20 object-contain" />
            <h2 className="text-3xl font-semibold leading-tight text-foreground">
              A daily reading on fractional leadership
            </h2>
            <p className="leading-relaxed text-foreground">
              Compare hiring activity, executive availability and market interest. Check the date, coverage and uncertainty band before citing a reading.
            </p>
            <dl className="flex flex-wrap gap-4 text-center text-foreground">
              {[['Index scale', '0–100'], ['Pillars', '3'], ['Refresh', 'Daily']].map(([label, value]) => (
                <div className="glass-card flex min-w-0 flex-1 flex-col-reverse p-4" key={label}>
                  <dt className="mt-1 text-sm">{label}</dt>
                  <dd className="text-2xl font-bold">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </aside>
      </main>
      <SiteFooter />
    </div>
  );
};

export default Login;
