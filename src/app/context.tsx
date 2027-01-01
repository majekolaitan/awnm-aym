import { createContext } from 'preact';
import { useCallback, useContext, useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { CatalogueSnapshot, Category, NotificationPrefs, Profile, Unit } from '@shared/types';
import { apiRequest } from './lib/api';
import { loadCatalogueStaleWhileRevalidate } from './lib/catalogue';
import {
  clearMemberTickets,
  getExtraUnits,
  getOrCreateDeviceId,
  requestPersistentStorage,
  setExtraUnits as saveExtraUnitsStorage,
} from './lib/idb';
import { unsubscribeFromPush } from './lib/push';

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'ok' | 'warn' | 'danger' | 'info';
}

export interface AppContextValue {
  catalogue: CatalogueSnapshot | null;
  units: Unit[];
  categories: Category[];
  lastUpdatedAt: number | null;
  offline: boolean;
  catalogueLoading: boolean;
  catalogueError: string | null;
  refreshCatalogue: (force?: boolean) => Promise<CatalogueSnapshot | null>;

  profile: Profile | null;
  authLoading: boolean;
  refreshProfile: () => Promise<void>;
  patchProfilePreferences: (preferences: NotificationPrefs) => void;
  signOut: () => Promise<void>;

  unreadAlerts: number;
  refreshUnreadAlerts: () => Promise<void>;

  followedFamilyIds: Set<string>;
  toggleFollow: (familyId: string) => Promise<boolean>;

  extraUnitIds: string[];
  setExtraUnitIds: (ids: string[]) => void;

  toast: ToastMessage | null;
  showToast: (text: string, tone?: ToastMessage['tone']) => void;
  dismissToast: () => void;

  updateReady: boolean;
  applyUpdate: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

export function AppProvider({
  children,
  updateReady,
  applyUpdate,
}: {
  children: ComponentChildren;
  updateReady: boolean;
  applyUpdate: () => void;
}) {
  const [catalogue, setCatalogue] = useState<CatalogueSnapshot | null>(null);
  const catalogueRef = useRef<CatalogueSnapshot | null>(null);
  catalogueRef.current = catalogue;
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [offline, setOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [catalogueLoading, setCatalogueLoading] = useState(true);
  const [catalogueError, setCatalogueError] = useState<string | null>(null);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [followedFamilyIds, setFollowedFamilyIds] = useState<Set<string>>(new Set());
  const [extraUnitIds, setExtraUnitIdsState] = useState<string[]>(() => getExtraUnits());
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const toastTimerRef = useRef<number | null>(null);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((text: string, tone: ToastMessage['tone'] = 'ok') => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    const id = Date.now();
    const durationMs = Math.min(8000, Math.max(4000, text.length * 65));
    setToast({ id, text, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev && prev.id === id ? null : prev));
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  const refreshCatalogue = useCallback(async (force = false): Promise<CatalogueSnapshot | null> => {
    setCatalogueLoading((prev) => (catalogueRef.current ? prev : true));
    const res = await loadCatalogueStaleWhileRevalidate(force);
    if (res.snapshot) {
      catalogueRef.current = res.snapshot;
      setCatalogue(res.snapshot);
    }
    setLastUpdatedAt(res.lastUpdatedAt);
    setOffline(res.offline);
    setCatalogueError(res.error);
    setCatalogueLoading(false);
    return res.snapshot;
  }, []);

  const refreshProfile = useCallback(async () => {
    setAuthLoading(true);
    try {
      const p = await apiRequest<Profile>('/api/me');
      setProfile(p);
    } catch {
      setProfile(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const patchProfilePreferences = useCallback((preferences: NotificationPrefs) => {
    setProfile((prev) => (prev ? { ...prev, preferences } : prev));
  }, []);

  const refreshUnreadAlerts = useCallback(async () => {
    if (!profile) {
      setUnreadAlerts(0);
      return;
    }
    try {
      const res = await apiRequest<{ unreadCount: number }>('/api/me/alerts');
      setUnreadAlerts(res.unreadCount);
    } catch {
      // ignore offline error
    }
  }, [profile]);

  const loadFollows = useCallback(async () => {
    try {
      const deviceId = getOrCreateDeviceId();
      const res = await apiRequest<{ familyIds: string[] }>(
        `/api/follows?deviceId=${encodeURIComponent(deviceId)}`,
      );
      setFollowedFamilyIds(new Set(res.familyIds));
    } catch {
      // ignore offline
    }
  }, []);

  const toggleFollow = useCallback(
    async (familyId: string): Promise<boolean> => {
      const deviceId = getOrCreateDeviceId();
      const isFollowing = followedFamilyIds.has(familyId);
      if (isFollowing) {
        await apiRequest(
          `/api/follows?familyId=${encodeURIComponent(familyId)}&deviceId=${encodeURIComponent(deviceId)}`,
          { method: 'DELETE' },
        );
        setFollowedFamilyIds((prev) => {
          const next = new Set(prev);
          next.delete(familyId);
          return next;
        });
        return false;
      }
      await apiRequest('/api/follows', {
        method: 'POST',
        body: JSON.stringify({ familyId, deviceId }),
      });
      setFollowedFamilyIds((prev) => {
        const next = new Set(prev);
        next.add(familyId);
        return next;
      });
      return true;
    },
    [followedFamilyIds],
  );

  const setExtraUnitIds = useCallback((ids: string[]) => {
    saveExtraUnitsStorage(ids);
    setExtraUnitIdsState(ids);
  }, []);

  const signOut = useCallback(async () => {
    await unsubscribeFromPush();
    try {
      await fetch('/api/auth/sign-out', { method: 'POST', credentials: 'same-origin' });
    } catch {
      // ignore
    }
    await clearMemberTickets();
    setProfile(null);
    setUnreadAlerts(0);
    showToast('Signed out.');
  }, [showToast]);

  // Initial load + online/visibility revalidation
  useEffect(() => {
    void refreshCatalogue(false);
    void refreshProfile();
    void requestPersistentStorage();

    const onOnline = () => {
      setOffline(false);
      void refreshCatalogue(false);
    };
    const onOffline = () => setOffline(true);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void refreshCatalogue(false);
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  useEffect(() => {
    void refreshUnreadAlerts();
    void loadFollows();
  }, [profile]);

  const value: AppContextValue = {
    catalogue,
    units: catalogue?.units ?? [],
    categories: catalogue?.categories ?? [],
    lastUpdatedAt,
    offline,
    catalogueLoading,
    catalogueError,
    refreshCatalogue,
    profile,
    authLoading,
    refreshProfile,
    patchProfilePreferences,
    signOut,
    unreadAlerts,
    refreshUnreadAlerts,
    followedFamilyIds,
    toggleFollow,
    extraUnitIds,
    setExtraUnitIds,
    toast,
    showToast,
    dismissToast,
    updateReady,
    applyUpdate,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
