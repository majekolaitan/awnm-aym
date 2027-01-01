Yes — **H9 still exists**.

`src/app/components/Turnstile.tsx` has no `reset` declaration or reset trigger, and none of the three screens using it clear the spent token or reset the widget after a submission:
- `src/app/screens/register/useRegisterForm.ts` + `src/app/screens/RegisterScreen.tsx`
- `src/app/screens/FindTicketScreen.tsx`
- `src/app/screens/SignInScreen.tsx` (`requestCode` — also leaves the old spent token in state if the user switches back from the code step to request another code)

---

### Fix

#### 1. `src/app/components/Turnstile.tsx`
Declare `reset` on `window.turnstile`, store `widgetId` in a ref, and accept an optional `resetKey` prop that clears the token and calls `window.turnstile.reset(widgetId)`:

```tsx
import { useEffect, useRef } from 'preact/hooks';
import { getPublicConfig } from '../lib/api';

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        opts: {
          sitekey: string;
          callback: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        },
      ) => string;
      reset?: (id: string) => void;
      remove?: (id: string) => void;
    };
  }
}
```

```tsx
export function Turnstile({
  onToken,
  resetKey = 0,
}: {
  onToken: (token: string) => void;
  resetKey?: number;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const cfg = await getPublicConfig();
        await loadTurnstileScript();
        if (cancelled || !ref.current || !window.turnstile) return;
        widgetIdRef.current = window.turnstile.render(ref.current, {
          sitekey: cfg.turnstileSiteKey,
          callback: (tok) => onTokenRef.current(tok),
          'expired-callback': () => onTokenRef.current(''),
          'error-callback': () => onTokenRef.current(''),
        });
      } catch {
        // Offline or blocked; parent form displays friendly message
      }
    })();

    return () => {
      cancelled = true;
      const widgetId = widgetIdRef.current;
      widgetIdRef.current = null;
      if (widgetId && window.turnstile?.remove) {
        window.turnstile.remove(widgetId);
      }
    };
  }, []);

  useEffect(() => {
    if (resetKey === 0) return;
    onTokenRef.current('');
    const widgetId = widgetIdRef.current;
    if (widgetId && window.turnstile?.reset) {
      window.turnstile.reset(widgetId);
    }
  }, [resetKey]);

  return <div ref={ref} class="turnstile-slot" />;
}
```

---

#### 2. `src/app/screens/register/useRegisterForm.ts`
Add `turnstileResetKey` state, clear and reset in `finally` for guest submissions, and return `turnstileResetKey`:

```ts
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
```

In `handleSubmit`:

```ts
    } finally {
      setSubmitting(false);
      if (!profile) {
        setTurnstileToken('');
        setTurnstileResetKey((k) => k + 1);
      }
    }
```

In the returned object:

```ts
    setTurnstileToken,
    turnstileResetKey,
```

---

#### 3. `src/app/screens/RegisterScreen.tsx`
Pass `resetKey` to `<Turnstile />`:

```tsx
{!reg.profile && (
  <Turnstile onToken={reg.setTurnstileToken} resetKey={reg.turnstileResetKey} />
)}
```

---

#### 4. `src/app/screens/FindTicketScreen.tsx`
Add `turnstileResetKey`, clear and reset in `finally`, and pass `resetKey`:

```ts
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
```

In `handleSubmit`:

```ts
    } finally {
      setLoading(false);
      setTurnstileToken('');
      setTurnstileResetKey((k) => k + 1);
    }
```

In JSX:

```tsx
<Turnstile onToken={setTurnstileToken} resetKey={turnstileResetKey} />
```

---

#### 5. `src/app/screens/SignInScreen.tsx`
Add the same reset after every OTP request (covers both failed requests and coming back via "Request another code"):

```ts
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
```

In `requestCode`:

```ts
    } finally {
      setBusyMode('none');
      setTurnstileToken('');
      setTurnstileResetKey((k) => k + 1);
    }
```

In JSX:

```tsx
<Turnstile onToken={setTurnstileToken} resetKey={turnstileResetKey} />
```

---

### Notes
- Using `window.turnstile.reset(widgetId)` resets the existing widget in place instead of removing/re-loading the script.
- Because `turnstileResetKey` increments in `finally`, every submission (typo, duplicate, not found, rate limit, or error) clears the spent token and triggers a fresh check automatically.