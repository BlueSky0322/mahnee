// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Transaction } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import type { FakeServer } from './testing/app';
import { fakeServer, renderApp, setupAppTests } from './testing/app';

// On a phone, Back follows the path the person took. Something open over a page (a sheet,
// the search and filters) is a step of its own, and Back closes only it. A link from one page
// into another with what it shows (a day, a category) opens over the page it was tapped on,
// so Back returns there as it was. Moving between places in the tab bar, or changing a
// filter or month within a page, takes the page's place instead. The figures and names here
// are this file's own.

setupAppTests();

beforeEach(() => {
  // Tuesday 10 November 2026, in the device's own time
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 10, 10, 0, 0));
  return () => vi.useRealTimers();
});

const WALLET = 'a'.repeat(16);
const FOOD = DEFAULT_CATEGORIES.find((c) => c.name === 'Food')!.id;

let seeded = 0;
function seed(server: FakeServer, t: Partial<Transaction>) {
  seeded++;
  server.transactions.push({
    id: seeded.toString(16).padStart(16, '0'),
    kind: 'expense',
    accountId: WALLET,
    toAccountId: null,
    amountCents: 100,
    categoryId: FOOD,
    payee: null,
    note: null,
    date: '2026-11-01',
    createdAt: seeded,
    ...t,
  });
}

/** A Wallet with "coffee" on Nov 9 and "noodles" on Nov 3, both Food */
function withSpending() {
  const server = fakeServer();
  server.accounts.push({
    id: WALLET,
    name: 'Wallet',
    kind: 'cash',
    currency: 'MYR',
    openingCents: 10_000,
    position: 0,
    archived: false,
  });
  server.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  seed(server, { date: '2026-11-09', amountCents: 400, note: 'coffee' });
  seed(server, { date: '2026-11-03', amountCents: 1_200, note: 'noodles' });
  return server;
}

const back = () => act(() => window.history.back());

/** Overview for October, opened from November's by its arrow, as a person gets there */
async function overviewOnOctober() {
  renderApp(withSpending(), '/?overview&month=2026-10', { size: 'phone' });
  await screen.findByRole('heading', { name: /^Oct/, level: 2 });
}

describe('Back on a phone follows the path taken', () => {
  test("a day on Overview's calendar opens Activity on it; Back returns to Overview as it was", async () => {
    renderApp(withSpending(), '/?overview', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const calendar = await screen.findByRole('grid', { name: /each day against the median/ });
    await user.click(within(calendar).getByRole('link', { name: /^November 9/ }));
    expect(await screen.findByRole('heading', { name: 'Activity', level: 1 })).toBeTruthy();
    expect(window.location.search).toBe('?activity&day=2026-11-09');
    expect(await screen.findByText('coffee')).toBeTruthy();
    expect(screen.queryByText('noodles')).toBeNull();

    back();
    await waitFor(() => expect(window.location.search).toBe('?overview'));
    expect(await screen.findByRole('heading', { name: /^Nov/, level: 2 })).toBeTruthy();
    expect(await screen.findByRole('grid', { name: /each day against the median/ })).toBeTruthy();
  });

  test('an earlier month on Overview is still that month after Back from Plan', async () => {
    await overviewOnOctober();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    // October has no spending; the Expenses card opens its 12 months on Plan
    await user.click(await screen.findByRole('link', { name: /^Expenses so far/ }));
    await waitFor(() => expect(window.location.search).toMatch(/^\?plan/));
    back();
    await waitFor(() => expect(window.location.search).toBe('?overview&month=2026-10'));
    expect(await screen.findByRole('heading', { name: /^Oct/, level: 2 })).toBeTruthy();
  });

  test('a category in Where it went opens it on Plan; Back returns to Overview', async () => {
    renderApp(withSpending(), '/?overview', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const list = await screen.findByRole('list', { name: 'Categories, largest first' });
    await user.click(within(list).getByRole('button', { name: /% Food/ }));
    await user.click(screen.getByRole('link', { name: 'See 12 months' }));
    await waitFor(() => expect(window.location.search).toBe(`?plan&category=${FOOD}`));
    back();
    await waitFor(() => expect(window.location.search).toBe('?overview'));
    expect(await screen.findByRole('list', { name: 'Categories, largest first' })).toBeTruthy();
  });

  test("Activity's search and filters, opened from the header, close with Back first", async () => {
    renderApp(withSpending(), '/?overview', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(
      within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('link', {
        name: 'Activity',
      }),
    );
    await screen.findByRole('heading', { name: 'Activity', level: 1 });
    await user.click(screen.getByRole('button', { name: 'Search and filters' }));
    expect(screen.getByRole('searchbox', { name: 'Search' })).toBeTruthy();

    back();
    await waitFor(() => expect(screen.queryByRole('searchbox', { name: 'Search' })).toBeNull());
    // Still on Activity: only the panel closed
    expect(screen.getByRole('heading', { name: 'Activity', level: 1 })).toBeTruthy();
    expect(window.location.search).toBe('');
  });

  test('a sheet over Activity closes with Back, and the page stays as it was', async () => {
    renderApp(withSpending(), '/?activity', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(await screen.findByRole('button', { name: /^coffee, / }));
    expect(await screen.findByRole('dialog', { name: 'coffee' })).toBeTruthy();

    back();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('heading', { name: 'Activity', level: 1 })).toBeTruthy();
    expect(window.location.search).toBe('?activity');
  });
});
