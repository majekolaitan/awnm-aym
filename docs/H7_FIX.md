Yes — **H7 still exists**.

In `src/worker/index.ts`, the catch-all:

```ts
app.on(['GET', 'POST'], '/api/auth/*', (c) => {
  const auth = createAuth(c.env, c.get('origin'));
  return auth.handler(c.req.raw);
});
```

forwards **every** Better Auth endpoint directly without your Turnstile check or rate limits — including `/api/auth/email-otp/request-password-reset`, `/api/auth/forget-password/email-otp`, and other unused routes. In addition, neither the `send-verification-otp` wrapper nor `sendVerificationOTP` checks `type === 'sign-in'`.

---

### Fix

#### 1. `src/worker/index.ts`
First, restrict the `send-verification-otp` wrapper to `type === 'sign-in'`:

```ts
  const email = (body.email ?? '').trim().toLowerCase();
  if (!email) {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Enter your email address.');
  }
  if (body.type !== 'sign-in') {
    return jsonError(c, 400, 'VALIDATION_ERROR', 'Unsupported code type.');
  }
```

Then replace the `app.on(['GET', 'POST'], '/api/auth/*', ...)` catch-all with an explicit allowlist of only the Better Auth routes the app uses, returning `404` for everything else:

```ts
// Only expose the Better Auth routes this app uses; block all others (e.g. password reset OTPs)
const handleAuth = (c: { env: Env; get: (key: 'origin') => string; req: { raw: Request } }) => {
  const auth = createAuth(c.env, c.get('origin'));
  return auth.handler(c.req.raw);
};

app.post('/api/auth/sign-in/social', handleAuth);
app.get('/api/auth/callback/google', handleAuth);
app.get('/api/auth/error', handleAuth);
app.post('/api/auth/sign-out', handleAuth);

app.all('/api/auth/*', (c) => jsonError(c, 404, 'NOT_FOUND', 'API route not found.'));
```

---

#### 2. `src/worker/auth/index.ts` (defense in depth)
Reject any OTP type other than `'sign-in'` inside `sendVerificationOTP` so no other code flow can ever spend email quota even if invoked internally:

```ts
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== 'sign-in') {
            throw new Error('Unsupported verification type.');
          }
          const isLocalDev = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
          ...
```

---

### Routes checked against the codebase
- `POST /api/auth/email-otp/send-verification-otp` — `SignInScreen.tsx` (wrapped with Turnstile + rate limits + `type === 'sign-in'`)
- `POST /api/auth/sign-in/email-otp` — `SignInScreen.tsx` (wrapped with rate limit)
- `POST /api/auth/sign-in/social` — `SignInScreen.tsx` (Google OAuth start)
- `GET /api/auth/callback/google` — Google OAuth redirect callback
- `GET /api/auth/error` — Better Auth OAuth error redirect
- `POST /api/auth/sign-out` — `context.tsx`
- All other `/api/auth/*` paths (including password-reset/forget-password OTP endpoints and trailing-slash variants) now return `404`.