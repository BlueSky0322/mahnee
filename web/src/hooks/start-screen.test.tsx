// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { START_SCREEN_KEY, forgetStartScreen } from '../offline/cache';
import { fakeServer, renderApp, setupAppTests } from '../testing/app';

// The app always opens on Activity, its first screen: "Open the app on" is gone, and the
// choice an older version kept on the device goes at start, whoever it was for.

setupAppTests();

test('a fresh start opens on Activity, and the page kept by an older version goes', async () => {
  localStorage.setItem(
    START_SCREEN_KEY,
    JSON.stringify({ email: 'me@example.com', start: 'plan' }),
  );
  forgetStartScreen();
  expect(localStorage.getItem(START_SCREEN_KEY)).toBeNull();

  const server = fakeServer();
  server.accounts.push({
    id: 'a'.repeat(16),
    name: 'Wallet',
    kind: 'cash',
    currency: 'MYR',
    openingCents: 10_000,
    position: 0,
    archived: false,
  });
  renderApp(server, '/', { size: 'phone' });
  const places = await screen.findByRole('navigation', { name: 'Main' });
  for (const name of ['Activity', 'Overview', 'Plan', 'Me']) {
    expect(within(places).getByRole('link', { name })).toBeTruthy();
  }
  expect(within(places).getByRole('link', { name: 'Activity' }).getAttribute('aria-current')).toBe(
    'page',
  );
  expect(window.location.search).toBe('');
});
