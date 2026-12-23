// Only destinations owned by this app. A provider uses the hash for its
// callback, so the API destination travels in the query until auth completes.
export function authFlow(search: string) {
  const api = new URLSearchParams(search).get('next') === 'api';
  return {
    api,
    returnTo: api ? '/pricing#api' : '/',
    callback: api ? '/pricing?open=api' : '/',
    recovery: api ? '/login?next=api' : '/login',
  };
}

export function accountError(code: string | undefined, status: number | undefined) {
  if (status === 429) return 'Too many requests. Wait a few minutes and try again.';
  if (status === 0 || status >= 500) return 'Pulse could not reach the account service. Check your connection and try again.';
  switch (code) {
    case 'invalid_credentials': return 'Check your email and password, or use Forgot password.';
    case 'email_not_confirmed': return 'Confirm your email before signing in. Check your inbox and spam folder.';
    case 'weak_password': return 'Choose a stronger password with a mix of letters, numbers and symbols.';
    case 'same_password': return 'Choose a password you have not used for this account.';
    case 'session_not_found':
    case 'otp_expired': return 'The link has expired. Request a new recovery link.';
    default: return 'Pulse could not complete that request. Review the details and try again.';
  }
}
