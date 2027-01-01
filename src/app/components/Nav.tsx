import { useLocation } from 'preact-iso';
import { isAnyLeader, isMissionAdmin } from '@shared/permissions';
import { useApp } from '../context';
import { Icon, type IconName } from './Icon';
import styles from './Nav.module.css';

let spaNavDepth = 0;
let lastObservedUrl = '';

interface NavEntry {
  href: string;
  label: string;
  icon: IconName;
  match: (path: string) => boolean;
}

function getNavEntries(showManage: boolean, includeAdminInManage: boolean): NavEntry[] {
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
      match: (p) => p.startsWith('/manage') || (includeAdminInManage && p.startsWith('/admin')),
    });
  }
  return items;
}

export function AppHeader({
  title,
  backHref,
  rightAction,
  headingLevel = 'span',
}: {
  title?: string;
  backHref?: string;
  rightAction?: preact.ComponentChildren;
  headingLevel?: 'h1' | 'span';
}) {
  const { url } = useLocation();
  const { unreadAlerts, profile } = useApp();

  if (lastObservedUrl === '') {
    lastObservedUrl = url;
  } else if (lastObservedUrl !== url) {
    lastObservedUrl = url;
    spaNavDepth += 1;
  }

  const TitleTag = headingLevel;

  const handleBackClick = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (typeof window !== 'undefined' && spaNavDepth > 0 && window.history.length > 1) {
      e.preventDefault();
      spaNavDepth = Math.max(0, spaNavDepth - 1);
      window.history.back();
    }
  };

  return (
    <header class={styles.header}>
      <div class={styles.headerLeft}>
        {backHref ? (
          <a href={backHref} class={styles.iconBtn} aria-label="Back" onClick={handleBackClick}>
            <Icon name="chevronLeft" />
          </a>
        ) : (
          <a href="/" class={styles.headerBrand}>
            <span class={styles.brandMark} aria-hidden="true">AY</span>
            <TitleTag class={styles.headerTitle}>{title || 'AY Events'}</TitleTag>
          </a>
        )}
        {backHref && title && <TitleTag class={styles.headerTitle}>{title}</TitleTag>}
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
  const railEntries = getNavEntries(showManage, false);
  const mobileEntries = getNavEntries(showManage, showAdmin);

  return (
    <>
      <nav class={styles.sideRail} aria-label="Primary navigation">
        <a href="/" class={styles.railBrand} aria-label="AY Events home">
          <span class={styles.brandMark}>AY</span>
        </a>
        {railEntries.map((item) => {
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
      </nav>

      <nav class={`${styles.bottomBar} bottom-nav`} aria-label="Primary navigation">
        {mobileEntries.map((item) => {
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
