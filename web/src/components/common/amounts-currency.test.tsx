// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Recurring } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import type { FakeServer } from '../../testing/app';
import { fakeServer, renderApp, setupAppTests } from '../../testing/app';

// Every amount in a list of entries says its currency, the main one too (owner feedback
// 2026-11-30): "−RM 8.50" on a row and on its day's total, "+RM 3,250.00" for income, a
// transfer's "RM 75.00". One typed in another currency shows what was typed ("−THB
// 500.00"), with what it came to in the main currency beside it. Figures are made up.

setupAppTests();

const SIZES = ['phone', 'tablet', 'desktop'] as const;
const WALLET = 'a'.repeat(16);
const BANK = 'b'.repeat(16);
const id = (name: string) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id;
const TODAY = '2026-11-30';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 30, 18, 0, 0));
  return () => vi.useRealTimers();
});

/** A wallet and a bank, with lunch, pay, a top-up and a night market in baht today */
function withEntries(): FakeServer {
  const server = fakeServer();
  for (const [i, account] of [WALLET, BANK].entries()) {
    server.accounts.push({
      id: account,
      name: ['Wallet', 'Bank'][i],
      kind: 'cash',
      currency: 'MYR',
      openingCents: 0,
      position: i,
      archived: false,
    });
  }
  server.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  server.me.settings = { ...server.me.settings, otherCurrencies: ['THB'] };
  const base = { toAccountId: null, note: null, date: TODAY, accountId: WALLET };
  server.transactions.push(
    {
      ...base,
      id: '1'.padStart(16, 'd'),
      kind: 'expense',
      amountCents: 850,
      categoryId: id('Food'),
      payee: 'Kopitiam',
      createdAt: 1,
    },
    {
      ...base,
      id: '2'.padStart(16, 'd'),
      kind: 'income',
      amountCents: 325_000,
      categoryId: id('Salary'),
      payee: 'Acme',
      createdAt: 2,
    },
    {
      ...base,
      id: '3'.padStart(16, 'd'),
      kind: 'transfer',
      accountId: BANK,
      toAccountId: WALLET,
      amountCents: 7_500,
      categoryId: null,
      payee: 'Top-up',
      createdAt: 3,
    },
    {
      ...base,
      id: '4'.padStart(16, 'd'),
      kind: 'expense',
      amountCents: 6_375,
      categoryId: id('Food'),
      payee: 'Night market',
      createdAt: 4,
      original: {
        currency: 'THB',
        cents: 50_000,
        rate: 0.1275,
        source: 'wise',
        at: Date.parse(`${TODAY}T12:00:00Z`),
      },
    },
  );
  return server;
}

/** An entry's row on Activity: a table row on a computer, a button on a phone or tablet */
const activityRow = (size: (typeof SIZES)[number], payee: string) =>
  screen.findByRole(size === 'desktop' ? 'row' : 'button', { name: new RegExp(`^${payee},`) });

describe.each(SIZES)('Activity (%s)', (size) => {
  test('each amount says its currency, the main one too', async () => {
    renderApp(withEntries(), '/?activity&kind=all', { size });
    expect(within(await activityRow(size, 'Kopitiam')).getByText('−RM 8.50')).toBeTruthy();
    expect(within(await activityRow(size, 'Acme')).getByText('+RM 3,250.00')).toBeTruthy();
    expect(within(await activityRow(size, 'Top-up')).getByText('RM 75.00')).toBeTruthy();
    // A phone's or tablet's row is read out with its currency too
    if (size !== 'desktop')
      expect(await activityRow(size, 'Kopitiam')).toHaveProperty(
        'ariaLabel',
        expect.stringMatching(/, −RM 8\.50$/),
      );
  });

  test('one typed in another currency shows it as typed, then the main amount', async () => {
    renderApp(withEntries(), '/?activity', { size });
    const row = within(await activityRow(size, 'Night market'));
    expect(row.getByText('−THB 500.00')).toBeTruthy();
    expect(row.getByText('RM 63.75')).toBeTruthy();
  });
});

describe.each(['phone', 'tablet'] as const)('Activity day totals (%s)', (size) => {
  test("the day's total says its currency", async () => {
    renderApp(withEntries(), '/?activity&kind=all', { size });
    // RM 3,250.00 in, RM 8.50 and RM 63.75 out
    const day = await screen.findByRole('heading', { name: /^Today/ });
    expect(day.textContent).toBe('Today+RM 3,177.75');
  });
});

describe.each(SIZES)("an account's entries (%s)", (size) => {
  test('each amount says its currency', async () => {
    renderApp(withEntries(), `/?account=${WALLET}`, { size });
    const row = (payee: string) =>
      size === 'desktop'
        ? screen.findByRole('row', { name: new RegExp(payee) })
        : screen.findByRole('button', { name: new RegExp(`^${payee},`) });
    expect(within(await row('Kopitiam')).getByText('−RM 8.50')).toBeTruthy();
    expect(within(await row('Acme')).getByText('+RM 3,250.00')).toBeTruthy();
    const thb = within(await row('Night market'));
    expect(thb.getByText('−THB 500.00')).toBeTruthy();
    expect(thb.getByText('RM 63.75')).toBeTruthy();
  });
});

describe.each(['phone', 'desktop'] as const)('Scheduled (%s)', (size) => {
  test('each amount says its currency', async () => {
    const server = withEntries();
    const item = (more: Partial<Recurring>): Recurring => ({
      id: '9'.repeat(15) + String(server.recurring.length),
      kind: 'expense',
      accountId: BANK,
      toAccountId: null,
      amountCents: 135_000,
      categoryId: id('Bills'),
      payee: 'Rent',
      schedule: 'monthly',
      day: 1,
      startDate: '2026-10-01',
      nextDue: '2026-12-01',
      archived: false,
      amountVaries: false,
      askFirst: false,
      ...more,
    });
    server.recurring = [item({})];
    server.recurring.push(
      item({ kind: 'income', payee: 'Pay', categoryId: id('Salary'), amountCents: 520_000 }),
    );
    renderApp(server, '/?plan=scheduled', { size });
    const rent = await screen.findByRole('button', { name: /Rent/ });
    expect(within(rent).getByText('−RM 1,350.00')).toBeTruthy();
    const pay = await screen.findByRole('button', { name: /Pay/ });
    expect(within(pay).getByText('+RM 5,200.00')).toBeTruthy();
  });
});

describe("Home's glance (phone)", () => {
  test('one typed in another currency shows it as typed, then the main amount', async () => {
    const server = withEntries();
    server.me.settings.homeDensity = 'essentials';
    renderApp(server, '/?overview', { size: 'phone' });
    const recent = within(await screen.findByRole('region', { name: 'Recent activity' }));
    const row = within(await recent.findByRole('button', { name: /Night market/ }));
    expect(row.getByText('−THB 500.00')).toBeTruthy();
    expect(row.getByText('RM 63.75')).toBeTruthy();
    expect(
      within(recent.getByRole('button', { name: /Kopitiam/ })).getByText('−RM 8.50'),
    ).toBeTruthy();
  });
});
