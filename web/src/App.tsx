import { Button } from '@mantine/core';
import { CloudSlash } from '@phosphor-icons/react';
import { Suspense, useEffect } from 'react';
import AppLogo from './components/common/AppLogo';
import ActivityPage from './components/activity/ActivityPage';
import FirstRun from './components/home/FirstRun';
import OverviewPage from './components/home/HomePage';
import PlanPage from './components/plan/PlanPage';
import ErrorBoundary from './components/ui/ErrorBoundary';
import StateCard from './components/ui/StateCard';
import AppLayout from './components/shell/AppLayout';
import type { Route } from './hooks/useRoute';
import { navigate, useRoute } from './hooks/useRoute';
import { ImportPage, SettingsPage } from './components/shell/lazy-pages';
import { sendWhenBack } from './ledger/ledger';
import { useAccounts } from './ledger/useLedger';
import { signIn, useProfile } from './profile/ProfileContext';

// Signing in happens in front of the app (Cloudflare Access), so by the time this
// runs the user is known; /api/me just tells us who
function App() {
  const route = useRoute();
  const { signedOut, unreachable, profile, retry } = useProfile();
  // Changes kept on this device go as soon as the connection, or the person, is back
  useEffect(sendWhenBack, []);

  if (signedOut) {
    return (
      <StateCard
        icon={<AppLogo size={48} />}
        title="You're signed out"
        body="Sign in again to carry on."
        action={<Button onClick={signIn}>Sign in</Button>}
      />
    );
  }

  if (unreachable && profile == null) {
    return (
      <StateCard
        icon={<CloudSlash size={36} />}
        title="Couldn't reach Mahnee"
        body="Something went wrong on our side, or with the connection. Try again in a moment."
        action={<Button onClick={retry}>Try again</Button>}
      />
    );
  }

  return (
    <AppLayout route={route}>
      {(route.view === 'activity' || route.view === 'overview') && <FirstScreen route={route} />}
      {route.view === 'plan' && (
        <PlanPage
          month={route.month}
          half={route.half}
          category={route.category}
        />
      )}
      {route.view !== 'activity' && route.view !== 'overview' && route.view !== 'plan' && (
        <ErrorBoundary
          // Me's sections, Accounts and an account are one page
          key={route.view === 'import' ? 'import' : 'me'}
          fallback={
            <StateCard
              icon={
                <CloudSlash
                  size={36}
                  aria-hidden
                />
              }
              title="Couldn't open this page"
              body="Reload the app to try again."
              action={
                <>
                  <Button onClick={() => window.location.reload()}>Reload app</Button>
                  <Button
                    variant="subtle"
                    onClick={() => navigate('')}
                  >
                    Go to Activity
                  </Button>
                </>
              }
            />
          }
        >
          <Suspense
            fallback={<p role="status">Loading {route.view === 'import' ? 'Import' : 'Me'}…</p>}
          >
            {route.view === 'import' ? (
              <ImportPage />
            ) : (
              <SettingsPage
                section={route.view === 'settings' ? route.section : 'accounts'}
                accountId={route.view === 'account' ? route.id : null}
              />
            )}
          </Suspense>
        </ErrorBoundary>
      )}
    </AppLayout>
  );
}

export default App;

/**
 * Activity, the first screen, or Overview; until the first account is added, either asks
 * where the money is kept instead
 */
function FirstScreen({ route }: { route: Extract<Route, { view: 'activity' | 'overview' }> }) {
  const { accounts } = useAccounts();
  if (accounts?.length === 0) return <FirstRun />;
  return route.view === 'overview' ? (
    <OverviewPage month={route.month} />
  ) : (
    <ActivityPage query={route.query} />
  );
}
