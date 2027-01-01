import type { CatalogueSnapshot, PublicEvent } from '@shared/types';
import { getStoredCatalogue, saveStoredCatalogue } from './idb';

const REVALIDATE_MIN_INTERVAL_MS = 60 * 1000;

export interface CatalogueState {
  snapshot: CatalogueSnapshot | null;
  lastUpdatedAt: number | null;
  offline: boolean;
  loading: boolean;
  error: string | null;
}

let lastCheckAt = 0;

export async function loadCatalogueStaleWhileRevalidate(
  force = false,
): Promise<{
  snapshot: CatalogueSnapshot | null;
  lastUpdatedAt: number | null;
  offline: boolean;
  error: string | null;
}> {
  const cached = await getStoredCatalogue();
  const now = Date.now();

  if (!force && cached && now - lastCheckAt < REVALIDATE_MIN_INTERVAL_MS) {
    return {
      snapshot: cached.snapshot,
      lastUpdatedAt: cached.fetchedAt,
      offline: !navigator.onLine,
      error: null,
    };
  }

  try {
    const headers = new Headers();
    if (cached?.etag && !force) {
      headers.set('If-None-Match', cached.etag);
    }

    const res = await fetch('/api/catalogue', { headers, cache: 'no-store' });

    if (res.status === 304 && cached) {
      lastCheckAt = now;
      await saveStoredCatalogue({ ...cached, fetchedAt: now });
      return {
        snapshot: cached.snapshot,
        lastUpdatedAt: now,
        offline: false,
        error: null,
      };
    }

    if (!res.ok) {
      return {
        snapshot: cached?.snapshot ?? null,
        lastUpdatedAt: cached?.fetchedAt ?? null,
        offline: false,
        error: cached ? null : 'Could not load events right now. Try again.',
      };
    }

    const snapshot = (await res.json()) as CatalogueSnapshot;
    const etag = res.headers.get('ETag');
    lastCheckAt = now;
    await saveStoredCatalogue({ snapshot, etag, fetchedAt: now });
    return {
      snapshot,
      lastUpdatedAt: now,
      offline: false,
      error: null,
    };
  } catch {
    return {
      snapshot: cached?.snapshot ?? null,
      lastUpdatedAt: cached?.fetchedAt ?? null,
      offline: true,
      error: cached ? null : 'You are offline and no events are saved on this device yet.',
    };
  }
}

export async function fetchPastEvents(before?: number, beforeId?: string): Promise<{
  events: PublicEvent[];
  hasMore: boolean;
  nextBefore: number | null;
  nextBeforeId: string | null;
}> {
  const qs = new URLSearchParams();
  if (before !== undefined) qs.set('before', String(before));
  if (beforeId) qs.set('beforeId', beforeId);
  const url = qs.toString() ? `/api/events/past?${qs.toString()}` : '/api/events/past';
  const res = await fetch(url);
  if (!res.ok) throw new Error('Could not load past events.');
  return (await res.json()) as {
    events: PublicEvent[];
    hasMore: boolean;
    nextBefore: number | null;
    nextBeforeId: string | null;
  };
}
