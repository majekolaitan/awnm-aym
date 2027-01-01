import type { ComponentChildren } from 'preact';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import styles from './States.module.css';

export function ListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div class="stack-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} class={`${styles.skeletonBox} ${styles.skelCard}`} />
      ))}
    </div>
  );
}

export function DetailSkeleton() {
  return (
    <div class="stack-4" aria-busy="true" aria-label="Loading">
      <div class={`${styles.skeletonBox} ${styles.skelLg}`} />
      <div class={`${styles.skeletonBox} ${styles.skelMd}`} />
      <div class={`${styles.skeletonBox} ${styles.skelSm}`} />
      <div class={`${styles.skeletonBox} ${styles.skelCard}`} />
    </div>
  );
}

export function EmptyState({
  icon = 'calendar',
  message,
  actionLabel,
  onAction,
}: {
  icon?: IconName;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div class={styles.empty}>
      <Icon name={icon} size={32} />
      <p class="muted">{message}</p>
      {actionLabel && onAction && (
        <Button variant="secondary" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div class={styles.errorBox} role="alert">
      <div class={styles.bannerLeft}>
        <Icon name="alertTriangle" size={20} />
        <strong>{message}</strong>
      </div>
      {onRetry && (
        <Button variant="danger" compact onClick={onRetry}>
          <Icon name="refresh" size={16} />
          <span>Try again</span>
        </Button>
      )}
    </div>
  );
}

export function Banner({
  tone = 'neutral',
  icon,
  children,
  action,
}: {
  tone?: 'neutral' | 'info' | 'warn';
  icon?: IconName;
  children: ComponentChildren;
  action?: ComponentChildren;
}) {
  const toneClass =
    tone === 'info'
      ? styles.bannerInfo
      : tone === 'warn'
        ? styles.bannerWarn
        : styles.bannerNeutral;
  return (
    <div class={`${styles.banner} ${toneClass}`} role="status">
      <div class={styles.bannerLeft}>
        {icon && <Icon name={icon} size={18} />}
        <span>{children}</span>
      </div>
      {action}
    </div>
  );
}

export function Toast({
  text,
  tone,
  onDismiss,
}: {
  text: string;
  tone: 'ok' | 'warn' | 'danger' | 'info';
  onDismiss: () => void;
}) {
  const toneCls =
    tone === 'ok'
      ? styles.toastOk
      : tone === 'warn'
        ? styles.toastWarn
        : tone === 'danger'
          ? styles.toastDanger
          : styles.toastInfo;
  return (
    <div class={`${styles.toast} ${toneCls}`} role="status" aria-live="polite">
      <span>{text}</span>
      <button
        type="button"
        aria-label="Dismiss message"
        onClick={onDismiss}
        class={styles.toastClose}
      >
        <Icon name="x" size={18} />
      </button>
    </div>
  );
}
