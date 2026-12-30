/**
 * Detects Facebook, Instagram, TikTok, and similar in-app browsers where Google OAuth is blocked.
 */
export function isInAppBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /FBAN|FBAV|Instagram|Line|Twitter|BytedanceWebview|musical_ly|TikTok|Snapchat|MicroMessenger/i.test(
    ua,
  );
}
