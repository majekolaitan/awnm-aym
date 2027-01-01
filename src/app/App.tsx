import { lazy, LocationProvider, Route, Router } from 'preact-iso';
import { useEffect, useState } from 'preact/hooks';
import { formatDateTime } from '@shared/format';
import { AppProvider, useApp } from './context';
import {
  dismissInstallPrompt,
  hasUserRegistered,
  incrementVisitCount,
  isInstallDismissed,
  type BeforeInstallPromptEvent,
} from './lib/install';
import { Button } from './components/Button';
import { NavigationShell } from './components/Nav';
import { Banner, Toast } from './components/States';
import { AlertsScreen } from './screens/AlertsScreen';
import { CalendarScreen } from './screens/CalendarScreen';
import { DiscoverScreen } from './screens/DiscoverScreen';
import { EventScreen } from './screens/EventScreen';
import { FindTicketScreen } from './screens/FindTicketScreen';
import { GuestManageScreen } from './screens/GuestManageScreen';
import { MeScreen } from './screens/MeScreen';
import { NotFoundScreen } from './screens/NotFoundScreen';
import { PrivacyScreen } from './screens/PrivacyScreen';
import { SignInScreen } from './screens/SignInScreen';
import { TicketsScreen } from './screens/TicketsScreen';
import { TicketStatusScreen } from './screens/TicketStatusScreen';

// Lazy-loaded heavy routes to keep first-load JS <= 120 KB compressed (Spec §20)
const RegisterScreen = lazy(() => import('./screens/RegisterScreen'));
const ManageHomeScreen = lazy(() => import('./screens/manage/ManageHomeScreen'));
const EventEditorScreen = lazy(() => import('./screens/manage/EventEditorScreen'));
const EventRegistrationsScreen = lazy(() => import('./screens/manage/EventRegistrationsScreen'));
const LeadersScreen = lazy(() => import('./screens/manage/LeadersScreen'));
const AdminScreen = lazy(() => import('./screens/admin/AdminScreen'));

function ShellLayout() {
  const { offline, lastUpdatedAt, updateReady, applyUpdate, toast, dismissToast } = useApp();
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [showInstall, setShowInstall] = useState(false);

  useEffect(() => {
    const visits = incrementVisitCount();
    let deferred: BeforeInstallPromptEvent | null = null;
    const maybeShow = () => {
      if (deferred && !isInstallDismissed() && (visits >= 2 || hasUserRegistered())) {
        setInstallEvent(deferred);
        setShowInstall(true);
      }
    };
    const onPrompt = (e: Event) => {
      e.preventDefault();
      deferred = e as BeforeInstallPromptEvent;
      maybeShow();
    };
    const onRegistered = () => maybeShow();
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('ay:registered', onRegistered);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('ay:registered', onRegistered);
    };
  }, []);

  const handleInstall = async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    setShowInstall(false);
    setInstallEvent(null);
  };

  const handleDismissInstall = () => {
    dismissInstallPrompt();
    setShowInstall(false);
  };

  return (
    <div class="app-shell">
      <a href="#main-content" class="skip-link">
        Skip to content
      </a>

      <NavigationShell />

      <div class="app-body">
        {updateReady && (
          <Banner
            tone="info"
            icon="refresh"
            action={
              <Button variant="primary" compact onClick={applyUpdate}>
                Reload
              </Button>
            }
          >
            Update available.
          </Banner>
        )}

        {offline && (
          <Banner tone="neutral" icon="wifiOff">
            Offline.
            {lastUpdatedAt ? ` Last updated ${formatDateTime(lastUpdatedAt)}.` : ''}
          </Banner>
        )}

        {showInstall && installEvent && (
          <Banner
            tone="info"
            icon="download"
            action={
              <div class="row-gap-1">
                <Button variant="primary" compact onClick={() => void handleInstall()}>
                  Install app
                </Button>
                <Button variant="quiet" compact onClick={handleDismissInstall}>
                  Later
                </Button>
              </div>
            }
          >
            Add AY Events to your home screen.
          </Banner>
        )}

        <main id="main-content" class="app-main">
          <Router>
            <Route path="/" component={CalendarScreen} />
            <Route path="/discover" component={DiscoverScreen} />
            <Route path="/e/:slugCode" component={EventScreen} />
            <Route path="/register/:code" component={RegisterScreen} />
            <Route path="/tickets" component={TicketsScreen} />
            <Route path="/find-ticket" component={FindTicketScreen} />
            <Route path="/t/:token" component={TicketStatusScreen} />
            <Route path="/m/:token" component={GuestManageScreen} />
            <Route path="/alerts" component={AlertsScreen} />
            <Route path="/me" component={MeScreen} />
            <Route path="/sign-in" component={SignInScreen} />
            <Route path="/privacy" component={PrivacyScreen} />
            <Route path="/manage" component={ManageHomeScreen} />
            <Route path="/manage/events/:id" component={EventEditorScreen} />
            <Route path="/manage/events/:id/registrations" component={EventRegistrationsScreen} />
            <Route path="/manage/leaders" component={LeadersScreen} />
            <Route path="/admin" component={AdminScreen} />
            <Route default component={NotFoundScreen} />
          </Router>
        </main>
      </div>

      {toast && <Toast text={toast.text} tone={toast.tone} onDismiss={dismissToast} />}
    </div>
  );
}

export function App({
  updateReady,
  applyUpdate,
}: {
  updateReady: boolean;
  applyUpdate: () => void;
}) {
  return (
    <LocationProvider>
      <AppProvider updateReady={updateReady} applyUpdate={applyUpdate}>
        <ShellLayout />
      </AppProvider>
    </LocationProvider>
  );
}
