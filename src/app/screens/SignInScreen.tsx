import { useEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { useApp } from '../context';
import { apiRequest, getPublicConfig } from '../lib/api';
import { isInAppBrowser } from '../lib/auth';
import { Button } from '../components/Button';
import { Field, TextInput } from '../components/Field';
import { AppHeader } from '../components/Nav';
import { Banner, ErrorState } from '../components/States';
import { Turnstile } from '../components/Turnstile';
import styles from './SignInScreen.module.css';

function GoogleLogo() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export function SignInScreen() {
  const { route } = useLocation();
  const { profile, refreshProfile, showToast } = useApp();
  const [googleEnabled, setGoogleEnabled] = useState(true);
  const [inApp] = useState(() => isInAppBrowser());
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [cooldown, setCooldown] = useState(0);
  const [busyMode, setBusyMode] = useState<'none' | 'google' | 'code'>('none');
  const [error, setError] = useState<string | null>(null);

  const handledInviteRef = useRef<string | null>(null);
  const inviteToken = new URLSearchParams(
    typeof window !== 'undefined' ? window.location.search : '',
  ).get('invite');

  useEffect(() => {
    void getPublicConfig()
      .then((c) => setGoogleEnabled(c.googleEnabled))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (profile && inviteToken) {
      if (handledInviteRef.current === inviteToken) return;
      handledInviteRef.current = inviteToken;
      void (async () => {
        try {
          await apiRequest(`/api/invitations/${encodeURIComponent(inviteToken)}/accept`, {
            method: 'POST',
          });
          await refreshProfile();
          showToast('Leadership invitation accepted.');
          route('/manage');
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Could not accept invitation.', 'danger');
        }
      })();
    } else if (profile) {
      route(profile.profileComplete ? '/me' : '/me?setup=1');
    }
  }, [profile, inviteToken]);

  const startGoogle = async () => {
    setError(null);
    setBusyMode('google');
    try {
      const callbackURL = inviteToken ? `/sign-in?invite=${encodeURIComponent(inviteToken)}` : '/me';
      const res = await fetch('/api/auth/sign-in/social', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ provider: 'google', callbackURL }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        url?: string;
        message?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.url) {
        throw new Error(data.error?.message || data.message || 'Could not start Google sign-in.');
      }
      window.location.href = data.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Google sign-in.');
      setBusyMode('none');
    }
  };

  const requestCode = async (e: Event) => {
    e.preventDefault();
    setError(null);
    setBusyMode('code');
    try {
      const res = await fetch('/api/auth/email-otp/send-verification-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          type: 'sign-in',
          turnstileToken,
        }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
          message?: string;
        };
        throw new Error(d.error?.message || d.message || 'Could not send code.');
      }
      setStep('code');
      setCooldown(60);
      showToast('Code sent. Check your inbox and spam folder.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send code.');
    } finally {
      setBusyMode('none');
      setTurnstileToken('');
      setTurnstileResetKey((k) => k + 1);
    }
  };

  const verifyCode = async (e: Event) => {
    e.preventDefault();
    setError(null);
    setBusyMode('code');
    try {
      const res = await fetch('/api/auth/sign-in/email-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          otp: otp.trim(),
        }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
          message?: string;
        };
        throw new Error(d.error?.message || d.message || 'Invalid or expired code.');
      }
      await refreshProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired code.');
      setBusyMode('none');
    }
  };

  const busy = busyMode !== 'none';

  return (
    <div>
      <AppHeader backHref="/" title="Sign in" />
      <div class="container-form stack-4">
        <div class="stack-2">
          <h1>Sign in</h1>
          <p class="muted">
            Accounts are for people aged 18 and over. Under-18s browse freely and are registered
            as guests or in a group with guardian consent.
          </p>
        </div>

        {import.meta.env.DEV && step === 'email' && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {[
              { label: 'Mission Admin', email: 'admin@awnm.test' },
              { label: 'District Leader', email: 'district@awnm.test' },
              { label: 'Member', email: 'member@awnm.test' },
            ].map((u) => (
              <Button
                key={u.email}
                type="button"
                variant="quiet"
                compact
                onClick={() => setEmail(u.email)}
              >
                {u.label}
              </Button>
            ))}
          </div>
        )}

        {inApp && (
          <Banner
            tone="warn"
            icon="alertTriangle"
            action={
              <Button
                variant="secondary"
                compact
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(window.location.href)
                    .then(() => showToast('Link copied. Open it in Chrome or Safari.'))
                    .catch(() => showToast('Could not copy link.', 'danger'));
                }}
              >
                Copy link
              </Button>
            }
          >
            Google sign-in does not work inside this app browser. Open in Chrome or Safari, or use
            an email code below.
          </Banner>
        )}

        {googleEnabled && !inApp && (
          <button
            type="button"
            class={styles.googleBtn}
            disabled={busy}
            onClick={() => void startGoogle()}
          >
            <GoogleLogo />
            <span>{busyMode === 'google' ? 'Opening Google...' : 'Continue with Google'}</span>
          </button>
        )}

        <div class={`muted ${styles.divider}`}>
          or use a 6-digit email code
        </div>

        {error && <ErrorState message={error} />}

        {step === 'email' ? (
          <form class="stack-3" onSubmit={(e) => void requestCode(e)}>
            <Field id="si-email" label="Email address" required>
              <TextInput
                id="si-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)}
              />
            </Field>
            <Turnstile onToken={setTurnstileToken} resetKey={turnstileResetKey} />
            <Button
              type="submit"
              variant="secondary"
              fullWidth
              loading={busyMode === 'code'}
              loadingText="Sending code..."
            >
              Send 6-digit code
            </Button>
          </form>
        ) : (
          <form class="stack-3" onSubmit={(e) => void verifyCode(e)}>
            <Banner tone="info" icon="bell">
              We sent a 6-digit code to {email}. Check your spam folder if it does not arrive, or
              sign in with Google instead.
            </Banner>
            <Field id="si-otp" label="6-digit code" required>
              <TextInput
                id="si-otp"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                autoComplete="one-time-code"
                value={otp}
                onInput={(e) => setOtp((e.currentTarget as HTMLInputElement).value)}
              />
            </Field>
            <Button
              type="submit"
              variant="primary"
              fullWidth
              loading={busyMode === 'code'}
              loadingText="Checking..."
            >
              Verify and sign in
            </Button>
            <Button
              variant="quiet"
              fullWidth
              disabled={cooldown > 0}
              onClick={() => setStep('email')}
            >
              {cooldown > 0 ? `Request another code in ${cooldown}s` : 'Request another code'}
            </Button>
            {cooldown > 0 && (
              <Button
                variant="quiet"
                fullWidth
                onClick={() => {
                  setError(null);
                  setOtp('');
                  setStep('email');
                }}
              >
                Change email address
              </Button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
