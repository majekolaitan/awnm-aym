/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

const FLYER_CACHE = 'ay-flyers-v1';
const MAX_FLYERS = 30;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
clientsClaim();

registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/api(\/|$)/],
  }),
);

// Only activate update when user taps "Update available: Reload"
self.addEventListener('message', (event) => {
  if (event.data && typeof event.data === 'object' && 'type' in event.data && event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

// Cache last 30 viewed flyers (LRU eviction)
async function trimFlyerCache(): Promise<void> {
  const cache = await caches.open(FLYER_CACHE);
  const keys = await cache.keys();
  if (keys.length <= MAX_FLYERS) return;
  const excess = keys.length - MAX_FLYERS;
  for (let i = 0; i < excess; i++) {
    const k = keys[i];
    if (k) await cache.delete(k);
  }
}

registerRoute(
  ({ url }) => url.pathname.startsWith('/api/files/flyer'),
  async ({ request, event }) => {
    const strategy = new CacheFirst({ cacheName: FLYER_CACHE });
    const res = await strategy.handle({ request, event });
    event.waitUntil(trimFlyerCache());
    return res;
  },
);

// Web Push notification handler
self.addEventListener('push', (event) => {
  let title = 'AY Events & Programmes';
  let body = '';
  let url = '/';
  let tag = 'ay-events';

  if (event.data) {
    try {
      const data = event.data.json() as {
        title?: string;
        body?: string;
        url?: string;
        tag?: string;
      };
      if (data.title) title = data.title;
      if (data.body) body = data.body;
      if (data.url) url = data.url;
      if (data.tag) tag = data.tag;
    } catch {
      body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      icon: '/icons/icon.svg',
      badge: '/icons/icon.svg',
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data as { url?: string } | undefined)?.url || '/';

  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of allClients) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) {
            await client.navigate(targetUrl);
          }
          return;
        }
      }
      await self.clients.openWindow(targetUrl);
    })(),
  );
});
