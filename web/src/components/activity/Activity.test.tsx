// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import type { Account, Transaction } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import type { FakeServer } from '../../testing/app';
import {
  fakeServer,
  goToPlace,
  pickCategory,
  reloadApp,
  renderApp,
  setupAppTests,
  startSelecting,
} from '../../testing/app';
import { change } from '../../ledger/ledger';

// Activity (?activity, R-Activity, R-Desk-Activity): the one list of every entry, this
// month's unless the filters say otherwise, with a search and four chips (account,
// category, the days, the kind). Phones and tablets group it by day, each day with its
// total; a computer shows a register table with the entry picked open beside it. Figures
// count everything found, loaded or not. Amounts say which way: a minus for spending, a
// plus for income, no sign for a transfer. Other pages link to it by its address (Home's
// calendar with &day=, Tidy up with &category=&from=&select); an address with parts that
// no longer make sense opens on what's left of it. With nothing yet, or nothing found, it
// says so (R-Empty-Activity, R-Empty-Search). Every figure and name here is this file's own.

setupAppTests();

const SIZES = ['desktop', 'phone'] as const;
type Size = (typeof SIZES)[number] | 'tablet';
const [CASH, BANK, VISA] = ['a', 'b', 'c'].map((c) => c.repeat(16));
const COFFEE = 'e'.repeat(16);
const id = (name: string) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id;

beforeEach(() => {
  // Tuesday 10 November 2026, mid-morning, in the device's own time
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 10, 10, 0, 0));
  return () => vi.useRealTimers();
});

function seedAccount(server: FakeServer, account: Partial<Account> & Pick<Account, 'id' | 'name'>) {
  server.accounts.push({
    kind: 'cash',
    currency: 'MYR',
    openingCents: 0,
    position: server.accounts.length,
    archived: false,
    ...account,
  });
}

let seeded = 0;
function seed(server: FakeServer, t: Partial<Transaction>) {
  seeded++;
  server.transactions.push({
    // Padded with 0, so every one is its own (padded with d, 13 and 221 would both be d x 16)
    id: seeded.toString(16).padStart(16, '0'),
    kind: 'expense',
    accountId: CASH,
    toAccountId: null,
    amountCents: 100,
    categoryId: id('Food'),
    payee: null,
    note: null,
    date: '2026-11-10',
    createdAt: seeded,
    ...t,
  });
}

/**
 * Cash, a Bank and a Visa card; Coffee under Food. This month (seven):
 *   Nov 10 Cash 7.25 Food "Kedai Ali"; Nov 10 Bank 4.60 Coffee "Kopitiam";
 *   Nov 9 Bank 11.30 Coffee "Kopitiam", note "teh tarik"; Nov 6 Visa 63.40 Food
 *   "Restoran Hana"; Nov 5 Bank 3,250.00 Salary "Acme"; Nov 4 Bank to Cash 75.00, note
 *   "top-up"; Nov 3 Cash 5.50 Transport "Petronas".
 * Earlier: Oct 20 Cash 13.20 Transport "Bolt"; Oct 14 Visa 212.00 Other "Furniture shop",
 *   note "desk"; Oct 2 Cash 8.80 Transport "Parking"; Sep 15 Cash 6.70 Transport "Bolt".
 */
function withMonth() {
  const server = fakeServer();
  seedAccount(server, { id: CASH, name: 'Cash' });
  seedAccount(server, { id: BANK, name: 'Bank', kind: 'bank', openingCents: 1_000_000 });
  seedAccount(server, { id: VISA, name: 'Visa', kind: 'card' });
  server.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  server.categories.push({
    id: COFFEE,
    name: 'Coffee',
    kind: 'expense',
    parentId: id('Food'),
    position: 0,
    archived: false,
  });
  const transport = id('Transport');
  // Oldest first, so createdAt orders each day as it was entered
  seed(server, { date: '2026-09-15', amountCents: 670, categoryId: transport, payee: 'Bolt' });
  seed(server, { date: '2026-10-02', amountCents: 880, categoryId: transport, payee: 'Parking' });
  seed(server, {
    date: '2026-10-14',
    accountId: VISA,
    amountCents: 21_200,
    categoryId: id('Other'),
    payee: 'Furniture shop',
    note: 'desk',
  });
  seed(server, { date: '2026-10-20', amountCents: 1_320, categoryId: transport, payee: 'Bolt' });
  seed(server, { date: '2026-11-03', amountCents: 550, categoryId: transport, payee: 'Petronas' });
  seed(server, {
    date: '2026-11-04',
    kind: 'transfer',
    accountId: BANK,
    toAccountId: CASH,
    amountCents: 7_500,
    categoryId: null,
    note: 'top-up',
  });
  seed(server, {
    date: '2026-11-05',
    kind: 'income',
    accountId: BANK,
    amountCents: 325_000,
    categoryId: id('Salary'),
    payee: 'Acme',
  });
  seed(server, { date: '2026-11-06', accountId: VISA, amountCents: 6_340, payee: 'Restoran Hana' });
  seed(server, {
    date: '2026-11-09',
    accountId: BANK,
    amountCents: 1_130,
    categoryId: COFFEE,
    payee: 'Kopitiam',
    note: 'teh tarik',
  });
  seed(server, {
    date: '2026-11-10',
    accountId: BANK,
    amountCents: 460,
    categoryId: COFFEE,
    payee: 'Kopitiam',
  });
  seed(server, { date: '2026-11-10', amountCents: 725, payee: 'Kedai Ali' });
  return server;
}

const THIS_MONTH = [
  'Kedai Ali',
  'Kopitiam',
  'Kopitiam',
  'Restoran Hana',
  'Acme',
  'top-up',
  'Petronas',
];
const EARLIER = ['Bolt', 'Furniture shop', 'Parking', 'Bolt'];
const FOUND = '7 found · RM 92.05 spent · RM 3,250.00 received';
/** What Activity starts on: expenses and income, the transfer left out until asked for */
const SHOWN = THIS_MONTH.filter((t) => t !== 'top-up');
/** Activity with every kind, the transfer too */
const ALL_KINDS = '/?activity&kind=all';

const results = () => screen.getByRole('region', { name: 'Results' });
/** A phone's or tablet's rows, each by its name: title, subtitle and amount */
const listRows = () =>
  within(results())
    .queryAllByRole('button')
    .map((b) => b.getAttribute('aria-label') ?? '')
    .filter((name) => name.includes(', '));
/** A computer's register, each row's cells (after its tick box, while ticking) */
const registerRows = () =>
  within(screen.getByRole('table', { name: 'Transactions' }))
    .getAllByRole('row')
    .slice(1)
    // A month's name over what's found in it is no entry
    .filter((row) => within(row).queryAllByRole('cell').length > 0)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .filter((cell) => cell.querySelector('input[type="checkbox"]') == null)
        .map((cell) => cell.textContent?.trim()),
    );
/** What's found, newest first, each by its title (its payee, else its note) */
function titles(size: Size) {
  if (screen.queryByText('No transactions match') != null) return [];
  return size !== 'desktop'
    ? listRows().map((name) => name.split(', ')[0])
    : registerRows().map((cells) => cells[1].split(' · ')[0]);
}
/** A filter's chip by what it says, else another button (Select) */
const chip = (name: string) => {
  const filters = screen.queryByRole('group', { name: 'Filters' });
  return (
    (filters && within(filters).queryByRole('button', { name })) ??
    screen.getByRole('button', { name })
  );
};

/**
 * The elements whose whole text is `text` (however it's split into parts), the innermost
 * one of each: a line is read as a person reads it, not by how it's marked up
 */
const lines = (text: string) =>
  screen.queryAllByText(
    (_, el) =>
      el != null &&
      el.textContent === text &&
      ![...el.children].some((child) => child.textContent === text),
  );
const hasLine = (text: string) => expect(lines(text).length).toBeGreaterThan(0);

/** The connection drops: the browser says so, and nothing reaches the server */
function goOffline(server: FakeServer) {
  server.health = 'unreachable';
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  act(() => void window.dispatchEvent(new Event('offline')));
  onTestFinished(() => onLine.mockRestore());
  return () => {
    server.health = 'up';
    onLine.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
  };
}

/** Opens Activity at `path` and waits for what it finds */
async function open(server: FakeServer, size: Size, path = '/?activity') {
  renderApp(server, path, { size });
  // Activity, or how many are ticked while a phone is selecting
  expect(
    await screen.findByRole('heading', { name: /^(Activity|\d+ selected)$/, level: 1 }),
  ).toBeTruthy();
  await screen.findByRole('region', { name: 'Results' });
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
}

/** A phone's or tablet's search and filters, opened from the header's button when shut */
async function showFilters(user: ReturnType<typeof userEvent.setup>) {
  const button = screen.queryByRole('button', { name: /^Search and filters/ });
  if (button?.getAttribute('aria-expanded') === 'false') await user.click(button);
}

/** A phone's or tablet's totals over the list: income, expenses and net */
const overall = () =>
  within(screen.getByRole('group', { name: /^Totals/ }))
    .getAllByRole('definition')
    .map((d) => d.textContent);

/** What's found: a computer's line, or a phone's income, expenses and net */
function hasFound(size: Size, line: string, totals: [string, string, string]) {
  if (size === 'desktop') hasLine(line);
  else expect(overall()).toEqual(totals);
}

/** Picks `option` from a chip's list */
async function pick(user: ReturnType<typeof userEvent.setup>, chipName: string, option: string) {
  await showFilters(user);
  await user.click(chip(chipName));
  const list = within(await screen.findByRole('dialog'));
  await user.click(list.getByRole('radio', { name: option }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

describe('the page', () => {
  test('on a phone: this month by day, each day with its total, signed by which way it went', async () => {
    const user = await open(withMonth(), 'phone', ALL_KINDS);
    // Search and the filters wait behind the header's button, marked while one is set; only
    // what's set shows, with Clear
    expect(screen.queryByRole('searchbox', { name: 'Search' })).toBeNull();
    // A long press on a row selects, so there's no Select button
    expect(screen.queryByRole('button', { name: 'Select' })).toBeNull();
    const filters = within(screen.getByRole('group', { name: 'Filters' }));
    expect(filters.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All kinds',
      'Clear',
    ]);
    expect(chip('All kinds').getAttribute('aria-pressed')).toBe('true');
    // The top says what everything found came to, in place of a count
    await waitFor(() => expect(overall()).toEqual(['RM 3,250.00', 'RM 92.05', '+RM 3,157.95']));
    expect(
      within(screen.getByRole('group', { name: 'Totals' }))
        .getAllByRole('term')
        .map((t) => t.textContent),
    ).toEqual(['Income', 'Expenses', 'Net']);
    expect(lines(FOUND)).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Search and filters, on' }));
    expect(screen.getByRole('searchbox', { name: 'Search' }).getAttribute('placeholder')).toBe(
      'Payee, note, category or amount',
    );
    for (const name of ['All accounts', 'All categories']) {
      expect(chip(name).getAttribute('aria-pressed')).toBe('false');
    }
    // The month is Activity's own, over the list: no chip for the days
    expect(within(screen.getByRole('group', { name: 'Filters' })).queryByText(/month/i)).toBeNull();
    const month = within(screen.getByRole('navigation', { name: 'Month' }));
    expect(month.getByRole('heading', { name: 'November' })).toBeTruthy();
    expect(month.getByText('Nov 1 – Nov 30')).toBeTruthy();
    expect(month.getByRole('button', { name: 'Next month' })).toHaveProperty('disabled', true);
    expect(
      within(results())
        .getAllByRole('heading', { level: 2 })
        .map((h) => h.textContent),
    ).toEqual([
      'Today−RM 11.85',
      'Yesterday−RM 11.30',
      'Fri, Nov 6−RM 63.40',
      'Thu, Nov 5+RM 3,250.00',
      'Wed, Nov 4',
      'Tue, Nov 3−RM 5.50',
    ]);
    expect(listRows()).toEqual([
      'Kedai Ali, Food · Cash, −RM 7.25',
      'Kopitiam, Food › Coffee · Bank, −RM 4.60',
      'Kopitiam, Food › Coffee · Bank, −RM 11.30',
      'Restoran Hana, Food · Visa, −RM 63.40',
      'Acme, Salary · Bank, +RM 3,250.00',
      'top-up, Bank to Cash, RM 75.00',
      'Petronas, Transport · Cash, −RM 5.50',
    ]);
    // Each day's rows are its own list, each row starting with its words, no letter tile
    const today = within(screen.getByRole('list', { name: 'Today' }));
    expect(today.getAllByRole('listitem')).toHaveLength(2);
    expect(today.getByRole('button', { name: /^Kedai Ali, / }).textContent).toMatch(/^Kedai Ali/);
    // "0 found" is a computer's alone
    expect(lines('0 found')).toHaveLength(0);
  });

  test('on a computer: a register to read, an entry opening beside it when clicked', async () => {
    const user = await open(withMonth(), 'desktop', ALL_KINDS);
    await waitFor(() => hasLine(FOUND));
    const table = screen.getByRole('table', { name: 'Transactions' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent?.trim()),
    ).toEqual(['Date', 'Payee and note', 'Category', 'Account', 'Amount']);
    // Read first: no tick boxes and nothing open until a row is clicked
    expect(within(table).queryAllByRole('checkbox')).toHaveLength(0);
    expect(within(screen.getByRole('main')).queryByRole('complementary')).toBeNull();
    expect(registerRows()).toEqual([
      ['Nov 10', 'Kedai Ali', 'Food', 'Cash', '−RM 7.25'],
      ['Nov 10', 'Kopitiam', 'Food › Coffee', 'Bank', '−RM 4.60'],
      ['Nov 9', 'Kopitiam · teh tarik', 'Food › Coffee', 'Bank', '−RM 11.30'],
      ['Nov 6', 'Restoran Hana', 'Food', 'Visa', '−RM 63.40'],
      ['Nov 5', 'Acme', 'Salary', 'Bank', '+RM 3,250.00'],
      ['Nov 4', 'top-up', 'Transfer', 'Bank to Cash', 'RM 75.00'],
      ['Nov 3', 'Petronas', 'Transport', 'Cash', '−RM 5.50'],
    ]);
    await user.click(within(table).getByRole('button', { name: 'Kedai Ali' }));
    const pane = within(screen.getByRole('complementary', { name: 'Kedai Ali, Nov 10' }));
    expect(pane.getByRole('heading', { name: 'Kedai Ali' })).toBeTruthy();
    expect(pane.getByText('Tue, Nov 10')).toBeTruthy();
    // The amount is typed where it's shown, after its sign and currency
    expect(pane.getByText('−RM')).toBeTruthy();
    expect(pane.getByLabelText('Amount')).toHaveProperty('value', '7.25');
    const way = within(pane.getByRole('radiogroup', { name: 'Which way' }));
    expect(way.getByRole('radio', { name: 'Expense' })).toHaveProperty('checked', true);
    expect(way.getAllByRole('radio')).toHaveLength(3);
    expect(pane.getByRole('button', { name: 'Delete' })).toBeTruthy();
    expect(pane.getByRole('button', { name: 'Save' })).toBeTruthy();
    // The keys aren't spelled out, only a click away
    expect(screen.queryByText('JK move X tick C category')).toBeNull();
    expect(screen.getByRole('button', { name: 'Keyboard shortcuts' })).toBeTruthy();
  });

  test('on a tablet: the list by day, no Select, and a sheet to change one', async () => {
    const user = await open(withMonth(), 'tablet');
    await waitFor(() => expect(titles('tablet')).toEqual(SHOWN));
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Select' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Restoran Hana, / }));
    expect(await screen.findByRole('dialog', { name: 'Restoran Hana' })).toBeTruthy();
  });

  test.each(SIZES)(
    'a day and the totals count what is not loaded yet, before and after Load more (%s)',
    async (size) => {
      const server = withMonth();
      for (let i = 0; i < 250; i++)
        seed(server, { date: '2026-11-01', amountCents: 100, payee: `Kiosk ${i}` });
      const user = await open(server, size);
      const all = '256 found · RM 342.05 spent · RM 3,250.00 received';
      const allTotals = ['RM 3,250.00', 'RM 342.05', '+RM 2,907.95'] as const;
      await waitFor(() => hasFound(size, all, [...allTotals]));
      if (size === 'phone') {
        expect(screen.getByRole('heading', { name: /^Sun, Nov 1/ }).textContent).toBe(
          'Sun, Nov 1−RM 250.00',
        );
      }
      await user.click(screen.getByRole('button', { name: 'Load more' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull());
      hasFound(size, all, [...allTotals]);
      if (size === 'phone') {
        expect(screen.getByRole('heading', { name: /^Sun, Nov 1/ }).textContent).toBe(
          'Sun, Nov 1−RM 250.00',
        );
      }
      expect(titles(size)).toHaveLength(256);
    },
  );

  test('an add older than what is loaded is counted once, even when its answer is lost', async () => {
    const server = withMonth();
    for (let i = 0; i < 250; i++)
      seed(server, { date: '2026-11-02', amountCents: 100, payee: `Kiosk ${i}` });
    await open(server, 'desktop');
    await waitFor(() => hasLine('256 found · RM 342.05 spent · RM 3,250.00 received'));
    // Saved, but the answer never comes back: sent again later
    server.loseNext.changes = true;
    act(() =>
      change({
        op: 'addTransaction',
        transaction: {
          id: 'f'.repeat(16),
          kind: 'expense',
          accountId: CASH,
          toAccountId: null,
          amountCents: 1_000,
          categoryId: id('Food'),
          payee: 'Backdated',
          note: null,
          date: '2026-11-01',
        },
      }),
    );
    await waitFor(() =>
      expect(server.transactions.some((t) => t.payee === 'Backdated')).toBe(true),
    );
    await waitFor(() => hasLine('257 found · RM 352.05 spent · RM 3,250.00 received'), {
      timeout: 8000,
    });
    await act(() => new Promise((r) => setTimeout(r, 300)));
    hasLine('257 found · RM 352.05 spent · RM 3,250.00 received');
    expect(lines('258 found · RM 362.05 spent · RM 3,250.00 received')).toHaveLength(0);
  });

  test.each(SIZES)(
    'a list over all months says the year of a day in another year (%s)',
    async (size) => {
      const server = withMonth();
      seed(server, { date: '2025-12-30', amountCents: 990, payee: 'Last year' });
      await open(server, size, '/?activity&dates=all');
      await waitFor(() => expect(titles(size)).toContain('Last year'));
      if (size === 'phone') {
        expect(screen.getByRole('heading', { name: /^Tue, Dec 30, 2025/ })).toBeTruthy();
      } else {
        expect(registerRows().at(-1)?.[0]).toBe('Dec 30, 2025');
      }
    },
  );

  test.each(SIZES)(
    "when the search can't be read, says so, and Try again reads it (%s)",
    async (size) => {
      const server = withMonth();
      server.pathsDown.add('/api/search');
      const user = await open(server, size);
      expect(
        await screen.findByText("Couldn't search. Check the connection and try again."),
      ).toBeTruthy();
      server.pathsDown.delete('/api/search');
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(titles(size)).toEqual(SHOWN));
    },
  );

  test("is the app's own address, a tap from Overview, and Overview a tap from it", async () => {
    renderApp(withMonth(), '/?overview', { size: 'phone' });
    await goToPlace('Activity');
    expect(await screen.findByRole('heading', { name: 'Activity', level: 1 })).toBeTruthy();
    expect(window.location.search).toBe('');
    await goToPlace('Overview');
    expect(window.location.search).toBe('?overview');
  });
});

describe('the filters', () => {
  test.each(SIZES)('an account, transfers into it too, in the address (%s)', async (size) => {
    const user = await open(withMonth(), size, ALL_KINDS);
    await waitFor(() => expect(titles(size)).toEqual(THIS_MONTH));
    // A phone's sheet keeps an entry of its own for Back while it's open: counted once opened
    await showFilters(user);
    await user.click(chip('All accounts'));
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const length = window.history.length;
    await pick(user, 'All accounts', 'Cash');
    await waitFor(() => expect(titles(size)).toEqual(['Kedai Ali', 'top-up', 'Petronas']));
    expect(chip('Cash').getAttribute('aria-pressed')).toBe('true');
    expect(window.location.search).toBe(`?activity&account=${CASH}&kind=all`);
    expect(window.history.length).toBe(length);
  });

  test.each(SIZES)(
    'a category, with the ones under it, or one under it alone (%s)',
    async (size) => {
      const user = await open(withMonth(), size);
      await waitFor(() => expect(titles(size)).toEqual(SHOWN));
      await pick(user, 'All categories', 'Food');
      await waitFor(() =>
        expect(titles(size)).toEqual(['Kedai Ali', 'Kopitiam', 'Kopitiam', 'Restoran Hana']),
      );
      await pick(user, 'Food', 'Food › Coffee');
      await waitFor(() => expect(titles(size)).toEqual(['Kopitiam', 'Kopitiam']));
      expect(chip('Food › Coffee').getAttribute('aria-pressed')).toBe('true');
      expect(window.location.search).toBe(`?activity&category=${COFFEE}`);
    },
  );

  test.each(SIZES)('the kind: income, transfers, or expenses and income (%s)', async (size) => {
    const user = await open(withMonth(), size);
    await waitFor(() => expect(titles(size)).toEqual(SHOWN));
    await pick(user, 'Expenses and income', 'Income');
    await waitFor(() => expect(titles(size)).toEqual(['Acme']));
    hasFound(size, '1 found · RM 3,250.00 received', ['RM 3,250.00', 'RM 0.00', '+RM 3,250.00']);
    expect(new URLSearchParams(window.location.search).get('kind')).toBe('income');
    await pick(user, 'Income', 'Transfers');
    await waitFor(() => expect(titles(size)).toEqual(['top-up']));
    await pick(user, 'Transfers', 'Expenses and income');
    await waitFor(() => expect(titles(size)).toEqual(SHOWN));
    // Expenses and income is where it starts, so the address names no kind
    expect(new URLSearchParams(window.location.search).get('kind')).toBeNull();
    await pick(user, 'Expenses and income', 'Expenses');
    await waitFor(() =>
      expect(titles(size)).toEqual(THIS_MONTH.filter((t) => t !== 'top-up' && t !== 'Acme')),
    );
    hasFound(size, '5 found · RM 92.05 spent', ['RM 0.00', 'RM 92.05', '−RM 92.05']);
  });

  test.each(SIZES)(
    'the kind starts on expenses and income, leaving transfers out (%s)',
    async (size) => {
      const user = await open(withMonth(), size);
      await waitFor(() => expect(titles(size)).toEqual(SHOWN));
      await showFilters(user);
      expect(chip('Expenses and income').getAttribute('aria-pressed')).toBe('false');
      expect(screen.queryByRole('button', { name: 'All kinds' })).toBeNull();
      // What's found and its figures count what's shown, not the transfer
      hasFound(size, '6 found · RM 92.05 spent · RM 3,250.00 received', [
        'RM 3,250.00',
        'RM 92.05',
        '+RM 3,157.95',
      ]);
      expect(window.location.search).toBe('?activity');
    },
  );

  test.each(SIZES)(
    'all kinds, or transfers alone, shows transfers, and the address keeps it (%s)',
    async (size) => {
      const server = withMonth();
      const user = await open(server, size);
      await pick(user, 'Expenses and income', 'All kinds');
      await waitFor(() => expect(titles(size)).toEqual(THIS_MONTH));
      hasFound(size, FOUND, ['RM 3,250.00', 'RM 92.05', '+RM 3,157.95']);
      expect(chip('All kinds').getAttribute('aria-pressed')).toBe('true');
      expect(window.location.search).toBe('?activity&kind=all');
      await reloadApp(server, '/?activity&kind=all', { size });
      await waitFor(() => expect(titles(size)).toEqual(THIS_MONTH));
      expect(chip('All kinds').getAttribute('aria-pressed')).toBe('true');
      await pick(user, 'All kinds', 'Transfers');
      await waitFor(() => expect(titles(size)).toEqual(['top-up']));
      hasFound(size, '1 found', ['RM 0.00', 'RM 0.00', 'RM 0.00']);
      expect(window.location.search).toBe('?activity&kind=transfer');
      // Back to the start leaves the address plain
      await pick(user, 'Transfers', 'Expenses and income');
      await waitFor(() => expect(titles(size)).toEqual(SHOWN));
      expect(window.location.search).toBe('?activity');
    },
  );

  test.each(SIZES)(
    'the month: the one before, the one after, never past this one (%s)',
    async (size) => {
      const user = await open(withMonth(), size);
      await waitFor(() => expect(titles(size)).toEqual(SHOWN));
      const month = () => within(screen.getByRole('navigation', { name: 'Month' }));
      await user.click(month().getByRole('button', { name: 'Previous month' }));
      await waitFor(() => expect(titles(size)).toEqual(['Bolt', 'Furniture shop', 'Parking']));
      expect(window.location.search).toBe('?activity&month=2026-10');
      expect(month().getByRole('heading', { name: 'October' })).toBeTruthy();
      expect(month().getByText('Oct 1 – Oct 31')).toBeTruthy();
      // Its figures are October's alone
      hasFound(size, '3 found · RM 234.00 spent', ['RM 0.00', 'RM 234.00', '−RM 234.00']);
      await user.click(month().getByRole('button', { name: 'Previous month' }));
      await waitFor(() => expect(titles(size)).toEqual(['Bolt']));
      expect(window.location.search).toBe('?activity&month=2026-09');

      // Forward again, to this month, whose address is plain, and no further
      await user.click(month().getByRole('button', { name: 'Next month' }));
      await user.click(month().getByRole('button', { name: 'Next month' }));
      await waitFor(() => expect(titles(size)).toEqual(SHOWN));
      expect(window.location.search).toBe('?activity');
      expect(month().getByRole('button', { name: 'Next month' })).toHaveProperty('disabled', true);
    },
  );

  test('a month later than this one opens on this one', async () => {
    await open(withMonth(), 'phone', '/?activity&month=2027-02');
    await waitFor(() => expect(titles('phone')).toEqual(SHOWN));
    await waitFor(() => expect(window.location.search).toBe('?activity'));
  });

  test("Plan's link to a whole earlier month opens on that month", async () => {
    await open(withMonth(), 'phone', '/?activity&from=2026-10-01&to=2026-10-31');
    await waitFor(() => expect(titles('phone')).toEqual(['Bolt', 'Furniture shop', 'Parking']));
    await waitFor(() => expect(window.location.search).toBe('?activity&month=2026-10'));
    expect(screen.getByRole('heading', { name: 'October' })).toBeTruthy();
  });

  test.each(SIZES)(
    'days another page links to show as a chip that goes back to the month (%s)',
    async (size) => {
      const user = await open(withMonth(), size, '/?activity&dates=all');
      await waitFor(() => expect(titles(size)).toEqual([...SHOWN, ...EARLIER]));
      // No month to step through while every month is listed
      expect(screen.queryByRole('navigation', { name: 'Month' })).toBeNull();
      expect(chip('All months').getAttribute('aria-pressed')).toBe('true');
      await user.click(chip('All months'));
      await waitFor(() => expect(titles(size)).toEqual(SHOWN));
      expect(window.location.search).toBe('?activity');
      expect(screen.getByRole('navigation', { name: 'Month' })).toBeTruthy();
    },
  );

  test('a swipe across the list moves the month, right to the one before', async () => {
    await open(withMonth(), 'phone');
    await waitFor(() => expect(titles('phone')).toEqual(SHOWN));
    const swipe = (fromX: number, toX: number, y = 300) => {
      const list = results();
      fireEvent.touchStart(list, { touches: [{ clientX: fromX, clientY: y }] });
      fireEvent.touchEnd(list, { changedTouches: [{ clientX: toX, clientY: y + 10 }] });
    };
    // Left on this month: there's none after it
    swipe(300, 150);
    expect(window.location.search).toBe('?activity');
    // From the edge, it's the phone's own Back
    swipe(5, 200);
    expect(window.location.search).toBe('?activity');
    swipe(100, 250);
    await waitFor(() => expect(titles('phone')).toEqual(['Bolt', 'Furniture shop', 'Parking']));
    expect(window.location.search).toBe('?activity&month=2026-10');
    // Down the list is scrolling, not a swipe
    const list = results();
    fireEvent.touchStart(list, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(list, { changedTouches: [{ clientX: 170, clientY: 400 }] });
    expect(window.location.search).toBe('?activity&month=2026-10');
    swipe(300, 150);
    await waitFor(() => expect(titles('phone')).toEqual(SHOWN));
    expect(window.location.search).toBe('?activity');
  });

  test('while selecting, a swipe ticks nothing and moves no month', async () => {
    await open(withMonth(), 'phone');
    await waitFor(() => expect(titles('phone')).toEqual(SHOWN));
    await startSelecting();
    await screen.findByRole('heading', { name: '0 selected' });
    expect(screen.queryByRole('navigation', { name: 'Month' })).toBeNull();
    const list = results();
    fireEvent.touchStart(list, { touches: [{ clientX: 100, clientY: 300 }] });
    fireEvent.touchEnd(list, { changedTouches: [{ clientX: 250, clientY: 300 }] });
    expect(window.location.search).toBe('?activity&select');
  });

  test.each(SIZES)(
    'words: the payee, the note, a category, an amount; a note found shows in place of the category (%s)',
    async (size) => {
      const user = await open(withMonth(), size);
      await showFilters(user);
      const box = screen.getByRole('searchbox', { name: 'Search' });
      await user.type(box, 'kopitiam');
      await waitFor(() => expect(titles(size)).toEqual(['Kopitiam', 'Kopitiam']));
      await user.clear(box);
      // Words look in every month, each month's found under its name
      await user.type(box, 'transport');
      await waitFor(() => expect(titles(size)).toEqual(['Petronas', 'Bolt', 'Parking', 'Bolt']));
      expect(screen.queryByRole('navigation', { name: 'Month' })).toBeNull();
      expect(
        screen
          .getAllByRole(size === 'desktop' ? 'columnheader' : 'heading')
          .map((h) => h.textContent)
          .filter((t) => /^\w+ 2026$/.test(t ?? '')),
      ).toEqual(['November 2026', 'October 2026', 'September 2026']);
      await user.clear(box);
      await user.type(box, '7.25');
      await waitFor(() => expect(titles(size)).toEqual(['Kedai Ali']));
      await user.clear(box);
      await user.type(box, 'teh');
      await waitFor(() => expect(titles(size)).toEqual(['Kopitiam']));
      if (size === 'phone') {
        expect(listRows()).toEqual(['Kopitiam, teh tarik · Bank, −RM 11.30']);
      }
      expect(window.location.search).toBe('?activity&q=teh');
    },
  );
});

describe('search and filters on a phone', () => {
  test('wait behind the header button, marked while set, and Clear puts everything back', async () => {
    const user = await open(withMonth(), 'phone');
    await waitFor(() => expect(titles('phone')).toEqual(SHOWN));
    // Nothing set: no search, no chips, the button plain
    const button = () => screen.getByRole('button', { name: /^Search and filters/ });
    expect(button().getAttribute('aria-label')).toBe('Search and filters');
    expect(screen.queryByRole('searchbox', { name: 'Search' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Filters' })).toBeNull();

    await user.click(button());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'kopitiam');
    await waitFor(() => expect(titles('phone')).toEqual(['Kopitiam', 'Kopitiam']));
    await pick(user, 'All accounts', 'Bank');
    expect(button().getAttribute('aria-label')).toBe('Search and filters, on');

    // Put away, what's set still shows, with Clear
    await user.click(button());
    expect(screen.queryByRole('searchbox', { name: 'Search' })).toBeNull();
    const filters = within(screen.getByRole('group', { name: 'Filters' }));
    expect(filters.getAllByRole('button').map((b) => b.textContent)).toEqual(['Bank', 'Clear']);

    await user.click(filters.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(window.location.search).toBe('?activity'));
    await waitFor(() => expect(titles('phone')).toEqual(SHOWN));
    expect(button().getAttribute('aria-label')).toBe('Search and filters');
    expect(screen.queryByRole('group', { name: 'Filters' })).toBeNull();
    // Opened again, the search is empty
    await user.click(button());
    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveProperty('value', '');
  });

  test('words in the address open it, typed in the search', async () => {
    await open(withMonth(), 'phone', '/?activity&q=kopitiam');
    await waitFor(() => expect(titles('phone')).toEqual(['Kopitiam', 'Kopitiam']));
    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveProperty('value', 'kopitiam');
    expect(
      screen.getByRole('button', { name: 'Search and filters, on' }).getAttribute('aria-expanded'),
    ).toBe('true');
  });
});

describe('addresses other pages link to', () => {
  test.each(SIZES)('&day= is that day alone (%s)', async (size) => {
    await open(withMonth(), size, '/?activity&day=2026-11-10');
    await waitFor(() => expect(titles(size)).toEqual(['Kedai Ali', 'Kopitiam']));
    expect(chip('Tue, Nov 10').getAttribute('aria-pressed')).toBe('true');
    hasFound(size, '2 found · RM 11.85 spent', ['RM 0.00', 'RM 11.85', '−RM 11.85']);
  });

  test("Tidy up's: Other since a day, selecting, on a phone with no tab bar until Done", async () => {
    const user = await open(
      withMonth(),
      'phone',
      `/?activity&category=${id('Other')}&from=2026-10-01&select`,
    );
    expect(screen.getByRole('heading', { name: '0 selected' })).toBeTruthy();
    await waitFor(() => expect(chip('Other').getAttribute('aria-pressed')).toBe('true'));
    expect(chip('Since Oct 1').getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => hasLine('1 found in Other'));
    expect(screen.getByRole('button', { name: 'Select all 1' })).toBeTruthy();
    expect(
      screen.getByRole('checkbox', { name: 'Furniture shop, Other · Visa · Oct 14, −RM 212.00' }),
    ).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('heading', { name: 'Activity', level: 1 })).toBeTruthy();
    expect(window.location.search).toBe(`?activity&category=${id('Other')}&from=2026-10-01`);
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeTruthy();
  });

  test('on a phone, selecting keeps the days as they were, a tick box on each row', async () => {
    await open(withMonth(), 'phone');
    await waitFor(() => expect(titles('phone')).toEqual(SHOWN));
    const dayHeadings = () =>
      within(results())
        .getAllByRole('heading', { level: 2 })
        .map((h) => h.textContent);
    const before = dayHeadings();
    await startSelecting();
    await screen.findByRole('heading', { name: '0 selected' });
    // The same day headings and one list a day, not one list of every entry
    expect(dayHeadings()).toEqual(before);
    expect(within(results()).getAllByRole('list')).toHaveLength(before.length);
    const today = within(screen.getByRole('list', { name: 'Today' }));
    // Each row reads as it did, its tick box also naming its day for a screen reader
    expect(today.getByText('Food · Cash')).toBeTruthy();
    expect(today.queryByText(/Nov 10/)).toBeNull();
    expect(
      within(results())
        .getAllByRole('checkbox')
        .map((box) => box.getAttribute('aria-label')),
    ).toEqual([
      'Kedai Ali, Food · Cash · Nov 10, −RM 7.25',
      'Kopitiam, Food › Coffee · Bank · Nov 10, −RM 4.60',
      'Kopitiam, Food › Coffee · Bank · Nov 9, −RM 11.30',
      'Restoran Hana, Food · Visa · Nov 6, −RM 63.40',
      'Acme, Salary · Bank · Nov 5, +RM 3,250.00',
      'Petronas, Transport · Cash · Nov 3, −RM 5.50',
    ]);
  });

  test("Tidy up's on a computer: the register, ready to tick", async () => {
    await open(withMonth(), 'desktop', `/?activity&category=${id('Other')}&from=2026-10-01&select`);
    await waitFor(() =>
      expect(registerRows()).toEqual([
        ['Oct 14', 'Furniture shop · desk', 'Other', 'Visa', '−RM 212.00'],
      ]),
    );
    expect(screen.getByRole('button', { name: 'Select all 1' })).toBeTruthy();
    hasLine('1 found · RM 212.00 spent');
  });

  test('a reload keeps the filters from its address, but not selecting', async () => {
    const server = withMonth();
    await open(server, 'desktop', '/?activity&kind=income&dates=all');
    await waitFor(() => expect(titles('desktop')).toEqual(['Acme']));
    await reloadApp(server, `/?activity&kind=income&dates=all`);
    await waitFor(() => expect(titles('desktop')).toEqual(['Acme']));
    expect(chip('Income').getAttribute('aria-pressed')).toBe('true');
    expect(chip('All months').getAttribute('aria-pressed')).toBe('true');
  });

  // A fresh start no longer reopens the last page: it opens where Look and start says (D15,
  // hooks/start-screen.test.tsx)
  test('on a phone, &select opens selecting, and a reload keeps it', async () => {
    const server = withMonth();
    await open(server, 'phone', '/?activity&select');
    expect(screen.getByRole('heading', { name: '0 selected' })).toBeTruthy();
    // A reload keeps its own address, so it is still selecting
    await reloadApp(server, '/?activity&select', { size: 'phone' });
    expect(await screen.findByRole('heading', { name: '0 selected' })).toBeTruthy();
  });

  test.each([
    ['an account that is not there', `account=${'9'.repeat(16)}`, '?activity'],
    ['a category that is not there', `category=${'9'.repeat(16)}`, '?activity'],
    ['a day that is not a day', 'day=2026-02-30', '?activity'],
    ['a from that is not a day', 'from=yesterday', '?activity'],
    ['a kind it does not know', 'kind=bogus', '?activity'],
    [
      'a day with from and to: the day wins',
      'from=2026-10-01&to=2026-10-31&day=2026-11-10',
      '?activity&day=2026-11-10',
    ],
    [
      'all months with a from: the from wins',
      'dates=all&from=2026-11-06',
      '?activity&from=2026-11-06',
    ],
  ])('an address with %s opens on what is left of it', async (_what, query, left) => {
    await open(withMonth(), 'desktop', `/?activity&${query}`);
    await waitFor(() => expect(window.location.search).toBe(left));
    await waitFor(() => expect(titles('desktop').length).toBeGreaterThan(0));
    expect(screen.queryByText(/not found/i)).toBeNull();
  });

  test('an archived category still filters, by its name', async () => {
    const server = withMonth();
    server.categories.find((c) => c.id === id('Other'))!.archived = true;
    await open(server, 'desktop', `/?activity&category=${id('Other')}&dates=all`);
    await waitFor(() => expect(titles('desktop')).toEqual(['Furniture shop']));
    expect(chip('Other').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('nothing to show', () => {
  test.each(SIZES)(
    'with nothing yet, says so, with a way to log one or import (%s)',
    async (size) => {
      const server = fakeServer();
      seedAccount(server, { id: CASH, name: 'Cash' });
      const user = await open(server, size);
      expect(await screen.findByRole('heading', { name: 'No transactions yet' })).toBeTruthy();
      expect(
        screen.getByText(
          size === 'phone'
            ? 'Entries show here, newest first.'
            : 'Entries show here, newest first. Press N to add one.',
        ),
      ).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Log your first one' }));
      expect(await screen.findByRole('form', { name: 'Add a transaction' })).toBeTruthy();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await user.click(screen.getByRole('button', { name: "Import a bank's CSV" }));
      await waitFor(() => expect(window.location.search).toBe('?import'));
    },
  );

  test.each(SIZES)(
    'with only a transfer, says nothing matches, and the kind shows it (%s)',
    async (size) => {
      const server = fakeServer();
      seedAccount(server, { id: CASH, name: 'Cash' });
      seedAccount(server, { id: BANK, name: 'Bank', kind: 'bank', openingCents: 50_000 });
      seed(server, {
        kind: 'transfer',
        accountId: BANK,
        toAccountId: CASH,
        amountCents: 2_000,
        categoryId: null,
        note: 'cash out',
      });
      const user = await open(server, size);
      expect(await screen.findByRole('heading', { name: 'No transactions match' })).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'No transactions yet' })).toBeNull();
      await pick(user, 'Expenses and income', 'All kinds');
      await waitFor(() => expect(titles(size)).toEqual(['cash out']));
    },
  );

  test('with two transfers that cancel out, it says nothing matches, not nothing yet', async () => {
    const server = fakeServer();
    seedAccount(server, { id: CASH, name: 'Cash' });
    seedAccount(server, { id: BANK, name: 'Bank', kind: 'bank', openingCents: 50_000 });
    for (const [from, to] of [
      [BANK, CASH],
      [CASH, BANK],
    ]) {
      seed(server, {
        kind: 'transfer',
        accountId: from,
        toAccountId: to,
        amountCents: 2_000,
        categoryId: null,
      });
    }
    await open(server, 'desktop');
    expect(await screen.findByRole('heading', { name: 'No transactions match' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'No transactions yet' })).toBeNull();
  });

  test('with nothing yet and a filter, says nothing matches until the filters are cleared', async () => {
    const server = fakeServer();
    seedAccount(server, { id: CASH, name: 'Cash' });
    const user = await open(server, 'desktop', '/?activity&kind=income');
    expect(await screen.findByRole('heading', { name: 'No transactions match' })).toBeTruthy();
    hasLine('Nothing this month.');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByRole('heading', { name: 'No transactions yet' })).toBeTruthy();
  });

  test('on the first of a month, with entries only in earlier months, nothing matches yet', async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0, 0));
    const user = await open(withMonth(), 'phone');
    expect(await screen.findByRole('heading', { name: 'No transactions match' })).toBeTruthy();
    // The transfer is in no count: it isn't a kind being shown
    await waitFor(() => hasLine('Nothing this month. 10 in other months.'));
    // The month before is a step away
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    await waitFor(() => expect(titles('phone')).toEqual(SHOWN));
    expect(window.location.search).toBe('?activity&month=2026-11');
  });

  test.each(SIZES)(
    'with nothing found, says what was looked for and how many are in other months (%s)',
    async (size) => {
      const user = await open(withMonth(), size, `/?activity&category=${id('Other')}`);
      expect(await screen.findByRole('heading', { name: 'No transactions match' })).toBeTruthy();
      await waitFor(() => hasLine('Nothing in Other this month. 1 in another month.'));
      if (size === 'desktop') hasLine('0 found');
      else {
        expect(lines('0 found')).toHaveLength(0);
        expect(screen.queryByRole('button', { name: 'Select' })).toBeNull();
      }
      // No entry is open beside nothing
      expect(within(screen.getByRole('main')).queryByRole('complementary')).toBeNull();

      // The month stays; the chips go back to all
      await user.click(screen.getByRole('button', { name: 'Clear filters' }));
      await waitFor(() => expect(titles(size)).toEqual(SHOWN));
      await showFilters(user);
      expect(chip('All categories').getAttribute('aria-pressed')).toBe('false');
    },
  );

  test.each(SIZES)('words found nowhere say so, over every month (%s)', async (size) => {
    await open(withMonth(), size, '/?activity&q=zzz');
    expect(await screen.findByRole('heading', { name: 'No transactions match' })).toBeTruthy();
    await waitFor(() => hasLine('No "zzz".'));
    expect(screen.queryByRole('navigation', { name: 'Month' })).toBeNull();
  });

  test.each(SIZES)(
    'offline with nothing loaded, asks for a connection, then shows (%s)',
    async (size) => {
      const server = withMonth();
      // Opened on Overview, then the connection drops before Activity has found anything
      renderApp(server, '/?overview', { size });
      await screen.findByRole('navigation', { name: 'Main' });
      const back = goOffline(server);
      await goToPlace('Activity');
      expect(await screen.findByRole('heading', { name: 'Connect to search' })).toBeTruthy();
      expect(screen.getByText("Your entries aren't on this device yet.")).toBeTruthy();
      back();
      await waitFor(() => expect(titles(size)).toEqual(SHOWN), { timeout: 8000 });
    },
  );
});

describe('changing one', () => {
  test('on a phone, a tap opens it in a sheet to change; Save keeps it', async () => {
    const server = withMonth();
    const user = await open(server, 'phone');
    await user.click(await screen.findByRole('button', { name: /^Restoran Hana, / }));
    const sheet = within(await screen.findByRole('dialog', { name: 'Restoran Hana' }));
    expect(sheet.getByText('Fri, Nov 6')).toBeTruthy();
    expect(sheet.getByText('−RM 63.40')).toBeTruthy();
    expect(
      within(sheet.getByRole('radiogroup', { name: 'Which way' })).getByRole('radio', {
        name: 'Expense',
      }),
    ).toHaveProperty('checked', true);
    await user.type(sheet.getByLabelText('Note'), 'with Mei');
    await user.click(sheet.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(server.transactions.find((t) => t.payee === 'Restoran Hana')?.note).toBe('with Mei'),
    );
  });

  test('on a phone, Delete takes it out at once, and Undo puts it back', async () => {
    const server = withMonth();
    const user = await open(server, 'phone');
    await user.click(await screen.findByRole('button', { name: /^Restoran Hana, / }));
    const sheet = within(await screen.findByRole('dialog', { name: 'Restoran Hana' }));
    await user.click(sheet.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(titles('phone')).not.toContain('Restoran Hana'));
    expect(overall()).toEqual(['RM 3,250.00', 'RM 28.65', '+RM 3,221.35']);
    expect(await screen.findByText('Deleted RM 63.40, Food')).toBeTruthy();
    await waitFor(() =>
      expect(server.transactions.some((t) => t.payee === 'Restoran Hana')).toBe(false),
    );
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(titles('phone')).toEqual(SHOWN));
    await waitFor(() =>
      expect(server.transactions.some((t) => t.payee === 'Restoran Hana')).toBe(true),
    );
  });

  test('on a computer, a row opens beside the register; Enter saves it there', async () => {
    const server = withMonth();
    const user = await open(server, 'desktop');
    await waitFor(() => expect(titles('desktop')).toEqual(SHOWN));
    await user.click(screen.getByRole('cell', { name: 'Restoran Hana' }));
    const pane = within(await screen.findByRole('complementary', { name: 'Restoran Hana, Nov 6' }));
    // Add's own list, under the field
    await user.click(pane.getByRole('combobox', { name: /^Category/ }));
    await pickCategory('Transport');
    const amount = pane.getByLabelText('Amount');
    await user.clear(amount);
    await user.type(amount, '70{Enter}');
    await waitFor(() =>
      expect(registerRows()[3]).toEqual([
        'Nov 6',
        'Restoran Hana',
        'Transport',
        'Visa',
        '−RM 70.00',
      ]),
    );
    await waitFor(() =>
      expect(server.transactions.find((t) => t.payee === 'Restoran Hana')).toMatchObject({
        categoryId: id('Transport'),
        amountCents: 7_000,
      }),
    );
    // Still open, as saved
    expect(screen.getByRole('complementary', { name: 'Restoran Hana, Nov 6' })).toBeTruthy();
  });

  test('on a computer, the payee, day and amount are typed where the pane shows them', async () => {
    const server = withMonth();
    const user = await open(server, 'desktop');
    await user.click(await screen.findByRole('cell', { name: 'Restoran Hana' }));
    const pane = within(await screen.findByRole('complementary', { name: 'Restoran Hana, Nov 6' }));
    // No field of their own under the figure, as R-Desk-Activity draws it
    for (const label of ['Payee', 'Date', 'Amount']) expect(pane.queryByText(label)).toBeNull();
    expect(pane.getByText('Fri, Nov 6')).toBeTruthy();
    const payee = pane.getByLabelText('Payee');
    expect(payee).toHaveProperty('value', 'Restoran Hana');
    await user.clear(payee);
    await user.type(payee, 'Hana');
    fireEvent.change(pane.getByLabelText('Date'), { target: { value: '2026-11-05' } });
    expect(pane.getByText('Thu, Nov 5')).toBeTruthy();
    const amount = pane.getByLabelText('Amount');
    await user.clear(amount);
    await user.type(amount, '64.10');
    await user.click(pane.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(server.transactions.find((t) => t.payee === 'Hana')).toMatchObject({
        date: '2026-11-05',
        amountCents: 6_410,
      }),
    );
    // A day that can't be one is refused, and nothing is sent
    const sent = server.transactions.find((t) => t.payee === 'Hana');
    const now = within(await screen.findByRole('complementary', { name: /^Hana, / }));
    fireEvent.change(now.getByLabelText('Date'), { target: { value: '1999-12-25' } });
    await user.click(now.getByRole('button', { name: 'Save' }));
    // Said aloud as it's refused
    expect((await now.findByRole('alert')).textContent).toBe(
      'Pick a day from 2000 up to a year from today',
    );
    expect(server.transactions.find((t) => t.payee === 'Hana')).toEqual(sent);
    // An amount that can't be one is refused the same way
    fireEvent.change(now.getByLabelText('Date'), { target: { value: '2026-11-05' } });
    const typed = now.getByLabelText('Amount');
    await user.clear(typed);
    await user.type(typed, 'abc');
    await user.click(now.getByRole('button', { name: 'Save' }));
    const alert = await now.findByRole('alert');
    expect(alert.textContent).not.toBe('');
    expect(typed.getAttribute('aria-invalid')).toBe('true');
    expect(typed.getAttribute('aria-describedby')).toBe(alert.id);
    expect(server.transactions.find((t) => t.payee === 'Hana')).toEqual(sent);
  });

  test('on a computer, Delete in the pane opens the next one, or the one before at the end', async () => {
    const server = withMonth();
    const user = await open(server, 'desktop', ALL_KINDS);
    await waitFor(() => expect(titles('desktop')).toEqual(THIS_MONTH));
    await user.click(screen.getByRole('cell', { name: 'Restoran Hana' }));
    const pane = within(await screen.findByRole('complementary', { name: 'Restoran Hana, Nov 6' }));
    await user.click(pane.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('complementary', { name: 'Acme, Nov 5' })).toBeTruthy();
    expect(titles('desktop')).not.toContain('Restoran Hana');
    await user.click(screen.getByRole('cell', { name: 'Petronas' }));
    await user.click(
      within(await screen.findByRole('complementary', { name: 'Petronas, Nov 3' })).getByRole(
        'button',
        {
          name: 'Delete',
        },
      ),
    );
    expect(await screen.findByRole('complementary', { name: 'top-up, Nov 4' })).toBeTruthy();
  });
});
