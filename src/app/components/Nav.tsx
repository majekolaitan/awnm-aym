import { useLocation } from 'preact-iso';
import { isAnyLeader, isMissionAdmin } from '@shared/permissions';
import { useApp } from '../context';
import { Icon, type IconName } from './Icon';
import styles from './Nav.module.css';

interface NavEntry {
  href: string;
  label: string;
  icon: IconName;
  match: (path: string) => boolean;
}

function getNavEntries(showManage: boolean, showAdmin: boolean): NavEntry[] {
  const items: NavEntry[] = [
    { href: '/', label: 'Calendar', icon: 'calendar', match: (p) => p === '/' },
    { href: '/discover', label: 'Discover', icon: 'search', match: (p) => p.startsWith('/discover') },
    {
      href: '/tickets',
      label: 'Tickets',
      icon: 'ticket',
      match: (p) => p.startsWith('/tickets') || p.startsWith('/find-ticket'),
    },
    {
      href: '/me',
      label: 'Me',
      icon: 'user',
      match: (p) => p.startsWith('/me') || p.startsWith('/sign-in'),
    },
  ];
  if (showManage) {
    items.push({
      href: '/manage',
      label: 'Manage',
      icon: 'briefcase',
      match: (p) => p.startsWith('/manage') || (showAdmin && p.startsWith('/admin')),
    });
  }
  return items;
}

export function AppHeader({
  title,
  backHref,
  rightAction,
}: {
  title?: string;
  backHref?: string;
  rightAction?: preact.ComponentChildren;
}) {
  const { unreadAlerts, profile } = useApp();
  return (
    <header class={styles.header}>
      <div class={styles.headerBrand}>
        {backHref ? (
          <a href={backHref} class={styles.iconBtn} aria-label="Back">
            <Icon name="chevronLeft" />
          </a>
        ) : (
          <a href="/" class={styles.headerBrand}>
            <span class={styles.brandMark} aria-hidden="true">AY</span>
            <span class={styles.headerTitle}>{title || 'AY Events'}</span>
          </a>
        )}
        {backHref && title && <span class={styles.headerTitle}>{title}</span>}
      </div>

      <div class={styles.headerActions}>
        {rightAction}
        {profile && (
          <a
            href="/alerts"
            class={styles.iconBtn}
            aria-label={unreadAlerts > 0 ? `Alerts, ${unreadAlerts} unread` : 'Alerts'}
          >
            <Icon name="bell" />
            {unreadAlerts > 0 && <span class={styles.dot} aria-hidden="true" />}
          </a>
        )}
      </div>
    </header>
  );
}

export function NavigationShell() {
  const { path } = useLocation();
  const { profile } = useApp();
  const showManage = profile ? isAnyLeader(profile.assignments, profile.isSuperAdmin) : false;
  const showAdmin = profile ? isMissionAdmin(profile.assignments, profile.isSuperAdmin) : false;
  const entries = getNavEntries(showManage, showAdmin);

  return (
    <>
      <nav class={styles.sideRail} aria-label="Primary navigation">
        <a href="/" class={styles.railBrand} aria-label="AY Events home">
          <span class={styles.brandMark}>AY</span>
        </a>
        {entries.map((item) => {
          const active = item.match(path);
          return (
            <a
              key={item.href}
              href={item.href}
              class={`${styles.railItem} ${active ? styles.active : ''}`}
              aria-current={active ? 'page' : undefined}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </a>
          );
        })}
        {showAdmin && (
          <a
            href="/admin"
            class={`${styles.railItem} ${path.startsWith('/admin') ? styles.active : ''}`}
            aria-current={path.startsWith('/admin') ? 'page' : undefined}
          >
            <Icon name="shield" />
            <span>Admin</span>
          </a>
        )}
      </nav>

      <nav class={`${styles.bottomBar} bottom-nav`} aria-label="Primary navigation">
        {entries.map((item) => {
          const active = item.match(path);
          return (
            <a
              key={item.href}
              href={item.href}
              class={`${styles.navItem} ${active ? styles.active : ''}`}
              aria-current={active ? 'page' : undefined}
            >
              <span class={styles.navIconWrap}>
                <Icon name={item.icon} size={22} />
              </span>
              <span>{item.label}</span>
            </a>
          );
        })}
      </nav>
    </>
  );
}
