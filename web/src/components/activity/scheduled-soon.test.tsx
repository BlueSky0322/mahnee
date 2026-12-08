// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Recurring } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import { navigate } from '../../hooks/useRoute';
import { fakeServer, renderApp, setupAppTests } from '../../testing/app';

// Over this month's entries on Activity, one row says what's scheduled still to come this
// month, after today: their names, their days, and what they come to together, signed. A tap
// opens them as Plan › Scheduled draws them, with the way to all of them; Back comes back.
// Only this month, never while searching, and nothing when nothing is left. What's due today
// or before waits above it to log or skip. Every figure and name here is this file's own.

setupAppTests();

const SIZES = ['desktop', 'phone'] as const;
const BANK = 'b'.repeat(16);
const WALLET = 'w'.repeat(16);
const id = (name: string) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id;

beforeEach(() => {
  // Tuesday 10 November 2026, in the device's own time
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 10, 10, 0, 0));
  return () => vi.useRealTimers();
});

let made = 0;
const scheduled = (more: Partial<Recurring>): Recurring => ({
  id: (++made).toString(16).padStart(16, '9'),
  kind: 'expense',
  accountId: BANK,
  toAccountId: null,
  amountCents: 1_000,
  categoryId: id('Bills'),
  payee: null,
  schedule: 'monthly',
  day: 1,
  startDate: '2026-10-01',
  nextDue: '2026-12-01',
  archived: false,
  amountVaries: false,
  askFirst: false,
  ...more,
});

const RENT = scheduled({ payee: 'Rent', amountCents: 135_000, day: 12, nextDue: '2026-11-12' });
/** Mondays: the 16th, 23rd and 30th still to come */
const GYM = scheduled({
  payee: 'Gym',
  categoryId: id('Health'),
  amountCents: 1_500,
  schedule: 'weekly',
  day: 1,
  nextDue: '2026-11-16',
});
const STREAMING = scheduled({
  payee: 'Streaming',
  categoryId: id('Fun'),
  amountCents: 3_990,
  day: 25,
  nextDue: '2026-11-25',
});
const PAY = scheduled({
  kind: 'income',
  payee: 'Initech',
  categoryId: id('Salary'),
  amountCents: 520_000,
  day: 25,
  nextDue: '2026-11-25',
});
/** Waiting since the 1st to be logged or skipped: above the row, not in it */
const INSURANCE = scheduled({
  payee: 'Insurance',
  amountCents: 9_900,
  nextDue: '2026-11-01',
  askFirst: true,
});
/** Not spending or income, so not counted */
const TOP_UP = scheduled({
  kind: 'transfer',
  payee: 'Top-up',
  toAccountId: WALLET,
  categoryId: null,
  amountCents: 8_000,
  day: 28,
  nextDue: '2026-11-28',
});
/** Next month's, not this one's */
const PHONE = scheduled({ payee: 'Phone', amountCents: 8_800, day: 3, nextDue: '2026-12-03' });

function withItems(recurring: Recurring[]) {
  const server = fakeServer();
  for (const [accountId, name] of [
    [BANK, 'Maybank'],
    [WALLET, 'Wallet'],
  ] as const) {
    server.accounts.push({
      id: accountId,
      name,
      kind: 'bank',
      currency: 'MYR',
      openingCents: 500_000,
      position: server.accounts.length,
      archived: false,
    });
  }
  server.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  server.recurring = recurring.map((r) => ({ ...r }));
  return server;
}

const ALL = [RENT, GYM, STREAMING, PAY, INSURANCE, TOP_UP, PHONE];
const soonRow = () => screen.queryByRole('button', { name: /^Scheduled this month: / });

describe('what is scheduled still to come this month', () => {
  test.each(SIZES)('names them, their days and what they come to, signed (%s)', async (size) => {
    renderApp(withItems(ALL), '/', { size });
    const row = await screen.findByRole('button', { name: /^Scheduled this month: / });
    // Rent, three Mondays of Gym, Streaming and the pay, by day; Insurance waits above it,
    // the top-up is a transfer and Phone is next month's. 5,200.00 − 1,350.00 − 3 × 15.00
    // − 39.90 = 3,765.10
    expect(within(row).getByText('Rent, Gym, Streaming, Salary')).toBeTruthy();
    expect(within(row).getByText('Nov 12, Nov 16, Nov 23, Nov 25, Nov 25, Nov 30')).toBeTruthy();
    expect(within(row).getByText('+RM 3,765.10')).toBeTruthy();
    expect(row.getAttribute('aria-label')).toBe(
      'Scheduled this month: Rent, Gym, Streaming, Salary, +RM 3,765.10',
    );
    // What's waiting is asked about above, as before
    expect(await screen.findByText(/Insurance/)).toBeTruthy();
  });

  test('spending alone comes to a negative total', async () => {
    renderApp(withItems([RENT, STREAMING]), '/', { size: 'phone' });
    const row = await screen.findByRole('button', { name: /^Scheduled this month: / });
    expect(within(row).getByText('−RM 1,389.90')).toBeTruthy();
  });

  test.each(SIZES)(
    'opens them as Scheduled draws them; All scheduled goes there and Back comes back (%s)',
    async (size) => {
      renderApp(withItems(ALL), '/', { size });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: /^Scheduled this month: / }));
      const sheet = within(await screen.findByRole('dialog', { name: 'Still to come this month' }));
      const rows = sheet.getAllByRole('listitem').map((li) => li.textContent);
      expect(rows).toEqual([
        'Nov 12Every monthRentMaybank · Bills−RM 1,350.00',
        'Nov 16Every MondayGymMaybank · Health−RM 15.00',
        'Nov 23Every MondayGymMaybank · Health−RM 15.00',
        'Nov 25Every monthStreamingMaybank · Fun−RM 39.90',
        'Nov 25Every monthSalaryMaybank · Initech+RM 5,200.00',
        'Nov 30Every MondayGymMaybank · Health−RM 15.00',
      ]);
      await user.click(sheet.getByRole('link', { name: 'All scheduled' }));
      await waitFor(() => expect(window.location.search).toBe('?plan=scheduled'));
      expect(await screen.findByRole('region', { name: 'Expenses' })).toBeTruthy();
      act(() => window.history.back());
      await waitFor(() => expect(window.location.search).toBe(''));
      expect(await screen.findByRole('button', { name: /^Scheduled this month: / })).toBeTruthy();
      expect(screen.queryByRole('dialog')).toBeNull();
    },
  );

  test('on a phone, Back closes the list and stays on Activity', async () => {
    renderApp(withItems(ALL), '/', { size: 'phone' });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Scheduled this month: / }));
    await screen.findByRole('dialog', { name: 'Still to come this month' });
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.search).toBe('');
    expect(soonRow()).toBeTruthy();
  });

  test('not on an earlier month, and back on this one', async () => {
    renderApp(withItems(ALL), '/', { size: 'phone' });
    await screen.findByRole('button', { name: /^Scheduled this month: / });
    act(() => navigate('?activity&month=2026-10', { replace: true }));
    await waitFor(() => expect(soonRow()).toBeNull());
    act(() => navigate('?activity', { replace: true }));
    expect(await screen.findByRole('button', { name: /^Scheduled this month: / })).toBeTruthy();
  });

  test('not while searching', async () => {
    renderApp(withItems(ALL), '/', { size: 'phone' });
    await screen.findByRole('button', { name: /^Scheduled this month: / });
    act(() => navigate('?activity&q=rent', { replace: true }));
    await waitFor(() => expect(soonRow()).toBeNull());
  });

  test('nothing when nothing is left this month', async () => {
    renderApp(withItems([PHONE, TOP_UP, INSURANCE]), '/', { size: 'phone' });
    // Insurance waiting to be logged shows once the ledger is in
    expect(await screen.findByText(/Insurance/)).toBeTruthy();
    expect(soonRow()).toBeNull();
  });
});
