// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Recurring } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import type { FakeServer } from '../../testing/app';
import { fakeServer, renderApp, setupAppTests } from '../../testing/app';
import { addStyles, computed, moduleCss, readBeside, tokensCss } from '../../testing/css';
import accountsCss from '../accounts/AccountsPage.module.css';
import activityCss from '../activity/Activity.module.css';
import homeCss from '../home/Home.module.css';
import scheduledCss from '../plan/Scheduled.module.css';
import mainCss from './MainAmount.module.css';

// Wherever entries are listed, a figure that sums others is larger than what it sums (owner
// request 2026-12-01): the summary over the list first, then a day's or group's total, then
// each entry's amount, which is also lighter than the total. Every entry list draws its
// amounts the same size, smaller than the entry's name. Read through the app's own
// stylesheets; the sweep checks the same in a real browser. Figures are made up.

setupAppTests();

const WALLET = 'a'.repeat(16);
const BANK = 'b'.repeat(16);
const id = (name: string) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id;
const TODAY = '2026-11-30';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 30, 18, 0, 0));
  const remove = addStyles([
    tokensCss(),
    moduleCss(readBeside('../activity/Activity.module.css', import.meta.url), activityCss),
    moduleCss(readBeside('../accounts/AccountsPage.module.css', import.meta.url), accountsCss),
    moduleCss(readBeside('../plan/Scheduled.module.css', import.meta.url), scheduledCss),
    moduleCss(readBeside('../home/Home.module.css', import.meta.url), homeCss),
    moduleCss(readBeside('./MainAmount.module.css', import.meta.url), mainCss),
  ]);
  return () => {
    remove();
    vi.useRealTimers();
  };
});

/** A wallet and a bank, with lunch and a ride out of the wallet today */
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
      kind: 'expense',
      amountCents: 1_600,
      categoryId: id('Transport'),
      payee: 'Ride share',
      createdAt: 2,
    },
  );
  return server;
}

/** What `el` is drawn at, in px, from the nearest of it and its parents that sets a size */
function sizeOf(el: Element): number {
  for (let at: Element | null = el; at != null; at = at.parentElement) {
    const value = computed(at, 'font-size');
    const rem = /^([\d.]+)rem$/.exec(value);
    if (rem != null) return Number(rem[1]) * 16;
    const px = /^([\d.]+)px$/.exec(value);
    if (px != null) return Number(px[1]);
  }
  throw new Error('No font size set');
}

/** How heavy `el` is drawn, from the nearest of it and its parents that sets a weight */
function weightOf(el: Element): number {
  for (let at: Element | null = el; at != null; at = at.parentElement) {
    const value = Number(computed(at, 'font-weight'));
    if (value > 0) return value;
  }
  return 400;
}

/** Activity's phone row amount, the size every entry list's amounts share */
const ROW = 13;

describe.each(['phone', 'tablet'] as const)('Activity (%s)', (size) => {
  test("the summary leads, then the day's total, then each entry's amount", async () => {
    renderApp(withEntries(), '/?activity', { size });
    const day = await screen.findByRole('heading', { name: /^Today/ });
    const total = within(day).getByText('−RM 24.50');
    const row = await screen.findByRole('button', { name: /^Kopitiam,/ });
    const amount = within(row).getByText('−RM 8.50');
    // The totals over the list: income, expenses and net
    const summary = within(await screen.findByRole('group', { name: 'Totals' })).getAllByRole(
      'definition',
    )[1];

    expect(sizeOf(amount)).toBe(ROW);
    expect(sizeOf(amount)).toBeLessThan(sizeOf(total));
    expect(sizeOf(total)).toBeLessThan(sizeOf(summary));
    expect(weightOf(amount)).toBeLessThan(weightOf(total));
    // Still under the entry's name, which stays the row's first line
    expect(sizeOf(amount)).toBeLessThan(sizeOf(within(row).getByText('Kopitiam')));
  });
});

describe('Activity (desktop)', () => {
  test("the summary leads the register's amounts, drawn at an entry's size", async () => {
    renderApp(withEntries(), '/?activity', { size: 'desktop' });
    const row = await screen.findByRole('row', { name: /^Kopitiam,/ });
    const amount = within(row).getByText('−RM 8.50');
    const summary = screen.getByText(/^2 found/);
    expect(sizeOf(amount)).toBe(ROW);
    expect(sizeOf(amount)).toBeLessThan(sizeOf(summary));
  });
});

describe.each(['phone', 'desktop'] as const)('Scheduled (%s)', (size) => {
  test("a group's total leads its items' amounts", async () => {
    const server = withEntries();
    const item: Recurring = {
      id: '9'.repeat(16),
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
    };
    server.recurring = [item];
    renderApp(server, '/?plan=scheduled', { size });
    const rent = await screen.findByRole('button', { name: /Rent/ });
    const amount = within(rent).getByText('−RM 1,350.00');
    const total = screen.getByText(/a month$/);
    expect(sizeOf(amount)).toBe(ROW);
    expect(sizeOf(amount)).toBeLessThan(sizeOf(total));
    expect(weightOf(amount)).toBeLessThan(weightOf(total));
  });
});

describe.each(['phone', 'desktop'] as const)("an account's entries (%s)", (size) => {
  test("are drawn at an entry's size", async () => {
    renderApp(withEntries(), `/?account=${WALLET}`, { size });
    const row = await screen.findByRole(size === 'desktop' ? 'row' : 'button', {
      name: /Kopitiam/,
    });
    expect(sizeOf(within(row).getByText('−RM 8.50'))).toBe(ROW);
  });
});

describe('Home', () => {
  test("the phone's glance draws its entries at an entry's size", async () => {
    const server = withEntries();
    server.me.settings.homeDensity = 'essentials';
    renderApp(server, '/', { size: 'phone' });
    const recent = within(await screen.findByRole('region', { name: 'Recent activity' }));
    const row = await recent.findByRole('button', { name: /Kopitiam/ });
    expect(sizeOf(within(row).getByText('−RM 8.50'))).toBe(ROW);
  });

  test("a computer's latest entries are drawn at an entry's size", async () => {
    renderApp(withEntries(), '/', { size: 'desktop' });
    const row = await screen.findByRole('button', { name: /^Kopitiam,/ });
    expect(sizeOf(within(row).getByText('−RM 8.50'))).toBe(ROW);
  });
});
