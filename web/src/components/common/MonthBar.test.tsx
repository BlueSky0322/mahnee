// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import type { FakeServer } from '../../testing/app';
import { fakeServer, renderApp, setupAppTests } from '../../testing/app';

// The month under Overview's and Activity's titles: arrows to the months either side, and
// its name opening a picker of every month, a year at a time, to go straight to one. Months
// after this one can't be picked; Back closes the picker before anything else. Each page
// keeps the month in its own address. The figures are made up.

setupAppTests();

const WALLET = 'a'.repeat(16);
const FOOD = DEFAULT_CATEGORIES.find((c) => c.name === 'Food')!.id;

/** A Wallet with lunch in June 2026 and coffee this month, November */
function withSpending(): FakeServer {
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
  const spend = (id: string, date: string, amountCents: number, note: string) =>
    server.transactions.push({
      id,
      kind: 'expense',
      accountId: WALLET,
      toAccountId: null,
      amountCents,
      categoryId: FOOD,
      payee: null,
      note,
      date,
      createdAt: 1,
    });
  spend('1'.repeat(16), '2026-06-12', 1_850, 'lunch');
  spend('2'.repeat(16), '2026-11-03', 450, 'coffee');
  return server;
}

/** Tuesday 10 November 2026, mid-morning, still ticking */
function onTheTenth() {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 10, 10, 0, 0));
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

const SIZES = ['phone', 'desktop'] as const;
const picker = () => within(screen.getByRole('dialog', { name: 'Choose month' }));
/** Opens the picker, once it shows */
async function openPicker(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Choose month' }));
  await screen.findByRole('dialog', { name: 'Choose month' });
}
const monthTitle = (name: string) => screen.findByRole('heading', { level: 2, name });

describe('the month picker', () => {
  test.each(SIZES)('Overview: picking a month goes straight to it (%s)', async (size) => {
    onTheTenth();
    renderApp(withSpending(), '/?overview', { size });
    expect(await monthTitle('November')).toBeTruthy();
    const user = userEvent.setup();
    const choose = screen.getByRole('button', { name: 'Choose month' });
    expect(choose.getAttribute('aria-haspopup')).toBe('dialog');
    await openPicker(user);

    // This year's months, this one marked, the ones after it not to be picked
    expect(picker().getByText('2026')).toBeTruthy();
    expect(
      picker().getByRole('button', { name: 'November 2026' }).getAttribute('aria-current'),
    ).toBe('date');
    expect(picker().getByRole('button', { name: 'December 2026' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(picker().getByRole('button', { name: 'June 2026' })).toHaveProperty('disabled', false);
    expect(picker().getByRole('button', { name: 'Next year' })).toHaveProperty('disabled', true);

    await user.click(picker().getByRole('button', { name: 'June 2026' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Choose month' })).toBeNull());
    expect(window.location.search).toBe('?overview&month=2026-06');
    expect(await monthTitle('June')).toBeTruthy();
    // June's own figures: its lunch
    const went = await screen.findByRole('region', { name: 'Where it went' });
    expect(
      await within(went).findByRole('img', { name: 'Spending by category: Food RM 18.50, 100%' }),
    ).toBeTruthy();
  });

  test('Overview: an earlier year, and the arrows still step a month at a time', async () => {
    onTheTenth();
    renderApp(withSpending(), '/?overview', { size: 'phone' });
    await monthTitle('November');
    const user = userEvent.setup();
    await openPicker(user);
    await user.click(picker().getByRole('button', { name: 'Previous year' }));
    expect(picker().getByText('2025')).toBeTruthy();
    // A year that's over can be picked whole
    expect(picker().getByRole('button', { name: 'December 2025' })).toHaveProperty(
      'disabled',
      false,
    );
    await user.click(picker().getByRole('button', { name: 'March 2025' }));
    await waitFor(() => expect(window.location.search).toBe('?overview&month=2025-03'));
    expect(await monthTitle('March 2025')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    await waitFor(() => expect(window.location.search).toBe('?overview&month=2025-04'));
  });

  test('Back closes the picker and nothing else', async () => {
    onTheTenth();
    renderApp(withSpending(), '/?overview&month=2026-10', { size: 'phone' });
    await monthTitle('October');
    await openPicker(userEvent.setup());
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Choose month' })).toBeNull());
    expect(window.location.search).toBe('?overview&month=2026-10');
    expect(screen.getByRole('heading', { level: 2, name: 'October' })).toBeTruthy();
  });

  test.each(SIZES)('Activity: picking a month shows its entries (%s)', async (size) => {
    onTheTenth();
    renderApp(withSpending(), '/', { size });
    expect(await monthTitle('November')).toBeTruthy();
    expect(await screen.findByText('coffee')).toBeTruthy();
    const user = userEvent.setup();
    await openPicker(user);
    expect(picker().getByRole('button', { name: 'December 2026' })).toHaveProperty(
      'disabled',
      true,
    );
    await user.click(picker().getByRole('button', { name: 'June 2026' }));
    await waitFor(() => expect(window.location.search).toBe('?activity&month=2026-06'));
    expect(await monthTitle('June')).toBeTruthy();
    expect(await screen.findByText('lunch')).toBeTruthy();
    expect(screen.queryByText('coffee')).toBeNull();
    // Back to this month through the picker leaves the address plain
    await openPicker(user);
    await user.click(picker().getByRole('button', { name: 'November 2026' }));
    await waitFor(() => expect(window.location.search).toBe('?activity'));
    expect(await screen.findByText('coffee')).toBeTruthy();
  });
});
