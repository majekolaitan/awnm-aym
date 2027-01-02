import { apiRequest, getPublicConfig } from './api';
import { getOrCreateDeviceId } from './idb';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function needsIosHomeScreenForPush(): boolean {
  return isIosDevice() && !isStandalonePwa();
}

export function supportsPush(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function subscribeToPush(): Promise<
  | { ok: true }
  | { ok: false; reason: 'ios_install_required' | 'unsupported' | 'denied' | 'error'; message: string }
> {
  if (needsIosHomeScreenForPush()) {
    return {
      ok: false,
      reason: 'ios_install_required',
      message: 'On iPhone or iPad, tap Share, then Add to Home Screen to turn on reminders.',
    };
  }
  if (!supportsPush()) {
    return {
      ok: false,
      reason: 'unsupported',
      message: 'Push notifications are not supported on this browser.',
    };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return {
        ok: false,
        reason: 'denied',
        message: 'Notifications are blocked. Enable them in your browser settings.',
      };
    }

    const cfg = await getPublicConfig();
    if (!cfg.vapidPublicKey || cfg.vapidPublicKey.startsWith('REPLACE_')) {
      return {
        ok: false,
        reason: 'error',
        message: 'Push notifications are not configured yet.',
      };
    }

    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(cfg.vapidPublicKey),
    });

    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      return { ok: false, reason: 'error', message: 'Could not register push subscription.' };
    }

    await apiRequest('/api/push-subscriptions', {
      method: 'POST',
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: {
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
        },
        deviceId: getOrCreateDeviceId(),
      }),
    });

    return { ok: true };
  } catch {
    return { ok: false, reason: 'error', message: 'Could not enable notifications right now.' };
  }
}

export async function unsubscribeFromPush(): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return;

    if (sub.endpoint) {
      try {
        const deviceId = getOrCreateDeviceId();
        await fetch(
          `/api/push-subscriptions?endpoint=${encodeURIComponent(sub.endpoint)}&deviceId=${encodeURIComponent(deviceId)}`,
          { method: 'DELETE', credentials: 'same-origin' },
        );
      } catch {
        // Offline or network error; still unsubscribe locally below
      }
    }

    await sub.unsubscribe();
  } catch {
    // Ignore unsupported/storage errors during sign-out
  }
}
