const VISIT_KEY = 'ay_visit_count';
const DISMISS_KEY = 'ay_install_dismissed_at';
const REGISTERED_KEY = 'ay_has_registered';
const DISMISS_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function incrementVisitCount(): number {
  try {
    const current = Number(localStorage.getItem(VISIT_KEY) || '0') + 1;
    localStorage.setItem(VISIT_KEY, String(current));
    return current;
  } catch {
    return 1;
  }
}

export function getVisitCount(): number {
  try {
    return Number(localStorage.getItem(VISIT_KEY) || '0');
  } catch {
    return 1;
  }
}

export function markUserRegistered(): void {
  try {
    localStorage.setItem(REGISTERED_KEY, '1');
    window.dispatchEvent(new Event('ay:registered'));
  } catch {
    // ignore
  }
}

export function hasUserRegistered(): boolean {
  try {
    return localStorage.getItem(REGISTERED_KEY) === '1';
  } catch {
    return false;
  }
}

export function isInstallDismissed(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) || '0');
    return at > 0 && Date.now() - at < DISMISS_DURATION_MS;
  } catch {
    return false;
  }
}

export function dismissInstallPrompt(): void {
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch {
    // ignore
  }
}
