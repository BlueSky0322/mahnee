import React from 'react';
import ReactDOM from 'react-dom/client';
import ErrorBoundary from './components/ui/ErrorBoundary';
import { Root } from './Root';
import { trackKeyboardInset } from './pwa/keyboard-inset';
import { trackInstall } from './pwa/install';
import { hideLaunchScreen } from './pwa/launch-screen';
import { dropSignInMark, forgetGettingStarted, forgetStartScreen } from './offline/cache';
import { keepStorageOnceInstalled } from './offline/storage';
import { keepInstallIcons } from './pwa/install-icons';

// Back from signing in: the address as it was, before anything reads it
dropSignInMark();
// The app always opens on Activity: the page to open on that older versions kept goes
forgetStartScreen();
// Overview has no Getting started any more: each account's Hide of it goes
forgetGettingStarted();
// Bottom sheets stay above the on-screen keyboard
trackKeyboardInset();
// The browser's install prompt comes once, early; keep it for the app's own buttons
trackInstall();
// Once installed, ask the browser not to clear what this device keeps when space runs low
keepStorageOnceInstalled();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary fallback={<p>Something went wrong</p>}>
      <Root />
    </ErrorBoundary>
  </React.StrictMode>,
);
hideLaunchScreen();

// Installable app: the service worker keeps the built files for offline starts, and
// sends changes kept on the device once the connection is back, even with the app closed
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('online', keepInstallIcons);
  navigator.serviceWorker.addEventListener('controllerchange', keepInstallIcons);
  window.addEventListener('load', () => {
    // Without it, starting offline just doesn't work; the app runs the same otherwise
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    keepInstallIcons();
  });
}
