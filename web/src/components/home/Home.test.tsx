// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, describe, expect, onTestFinished, test, vi } from 'vitest';
import type { Recurring, Transaction } from '@shared/api';
import { DEFAULT_CATEGORIES, OTHER_EXPENSE_ID } from '@shared/categories';
import type { FakeServer } from '../../testing/app';
import { fakeServer, reloadApp, renderApp, setupAppTests } from '../../testing/app';

// Overview, the month in figures (R-Home, R-Desk-Home; first run R-FirstRun, R-Desk-FirstRun).
// Where the month will land, with the sum under it; spent so far and what came in; where the
// spending went by category against the usual; a day-by-day calendar against the median
// daily spend; and budgets with a today marker. What needs the person (what's due, Tidy up)
// is on Activity, over the month's entries. With no account yet, the first run asks where
// the money is kept.

// Where the person is: Malaysia, eight hours ahead of UTC. The clock reads 00:30 on Tuesday
// 10 November there, still the 9th in UTC, so a day taken from UTC shows on the wrong day.
const TZ_BEFORE = process.env.TZ;
process.env.TZ = 'Asia/Kuala_Lumpur';
afterAll(() => {
  process.env.TZ = TZ_BEFORE;
});

setupAppTests();

const SIZES = ['desktop', 'phone'] as const;
const BANK = 'b'.repeat(16);
const CASH = 'c'.repeat(16);
const id = (name: string) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id;
const [FOOD, TRANSPORT, SALARY, BILLS] = [id('Food'), id('Transport'), id('Salary'), id('Bills')];

/** The app's clock reads 00:30 on 10 November 2026 where the person is, and still ticks */
function tenthJustAfterMidnight() {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 10, 0, 30, 0));
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

const account = (id: string, name: string, kind: 'bank' | 'cash', openingCents: number) => ({
  id,
  name,
  kind,
  currency: 'MYR',
  openingCents,
  position: 0,
  archived: false,
});

let seeded = 0;
function entry(
  server: FakeServer,
  date: string,
  amountCents: number,
  categoryId: string,
  more: Partial<Transaction> = {},
) {
  seeded++;
  server.transactions.push({
    id: seeded.toString(16).padStart(16, '0'),
    kind: 'expense',
    accountId: CASH,
    toAccountId: null,
    amountCents,
    categoryId,
    payee: null,
    note: null,
    date,
    createdAt: seeded,
    ...more,
  });
}

let made = 0;
const repeating = (payee: string, more: Partial<Recurring>): Recurring => ({
  id: (++made).toString(16).padStart(16, 'e'),
  kind: 'expense',
  accountId: BANK,
  toAccountId: null,
  amountCents: 1_000,
  categoryId: BILLS,
  payee,
  schedule: 'monthly',
  day: 1,
  startDate: '2026-10-01',
  nextDue: '2026-11-01',
  archived: false,
  ...more,
});

/**
 * Maybank Savings with RM 5,000 and RM 3,000 of pay in on the 5th; Cash with RM 200 and
 * RM 43 spent from it (RM 4 of it in October). TNB (RM 189.00, the 20th) and Salary
 * (RM 6,800.00, the 25th) still to come this month, Rent next on 1 December and Insurance
 * on 5 December. Budgets on
 * Food (RM 60) and Transport (RM 30).
 */
function aMonthUnderWay() {
  const server = fakeServer();
  server.accounts.push(account(BANK, 'Maybank Savings', 'bank', 500_000), {
    ...account(CASH, 'Cash', 'cash', 20_000),
    position: 1,
  });
  server.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  // Spent on the 1st to the 10th: 10.00, 0, 3.00, 0, 5.00, 0, 0, 0, 12.00, 9.00, so the
  // median daily spend is the mean of 0 and 3.00 (the 5th and 6th of ten), 1.50
  entry(server, '2026-11-01', 1_000, FOOD);
  entry(server, '2026-11-03', 300, TRANSPORT);
  entry(server, '2026-11-05', 500, FOOD);
  entry(server, '2026-11-09', 1_200, OTHER_EXPENSE_ID);
  entry(server, '2026-11-10', 900, FOOD);
  entry(server, '2026-10-20', 400, OTHER_EXPENSE_ID);
  entry(server, '2026-11-05', 300_000, SALARY, {
    kind: 'income',
    accountId: BANK,
    payee: 'Salary',
  });
  server.recurring.push(
    repeating('TNB electricity', { amountCents: 18_900, day: 20, nextDue: '2026-11-20' }),
    repeating('Salary', {
      kind: 'income',
      categoryId: SALARY,
      amountCents: 680_000,
      day: 25,
      nextDue: '2026-11-25',
    }),
    repeating('Rent', { amountCents: 120_000, day: 1, nextDue: '2026-12-01' }),
    // A fourth, after this month: Coming up shows only the first three
    repeating('Insurance', { amountCents: 25_000, day: 5, nextDue: '2026-12-05' }),
  );
  server.budgets.push(
    { categoryId: FOOD, fromMonth: '2026-11', amountCents: 6_000, carryOver: false },
    { categoryId: TRANSPORT, fromMonth: '2026-11', amountCents: 3_000, carryOver: false },
  );
  return server;
}

/** Maybank Savings with RM 5,000.00, and nothing else yet */
function firstDay() {
  const server = fakeServer();
  server.accounts.push(account(BANK, 'Maybank Savings', 'bank', 500_000));
  return server;
}

/** What an element says, each piece of text on its own separated by a space */
function text(el: HTMLElement) {
  const parts: string[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node != null; node = walker.nextNode()) {
    const words = node.textContent?.replace(/\s+/g, ' ').trim();
    if (words) parts.push(words);
  }
  return parts.join(' ');
}

/** Tidy up's banner, once it shows */
const tidyUp = () =>
  screen.queryAllByRole('status').find((s) => /still in Other/.test(s.textContent ?? '')) ?? null;

/** The month-end figure's place: its own section on a phone, the first of three on a computer */
async function monthEnd(size: (typeof SIZES)[number], name = 'Expected at month end') {
  if (size === 'phone') return screen.findByRole('region', { name });
  const glance = await screen.findByRole('region', { name: /at a glance$/ });
  return within(glance).getByRole('link', { name: new RegExp(`^${name}`) });
}

const rows = (region: HTMLElement) =>
  within(within(region).getByRole('list')).getAllByRole('listitem').map(text);

describe('Overview', () => {
  test.each(SIZES)('says where the month will land, and the sum under it (%s)', async (size) => {
    tenthJustAfterMidnight();
    renderApp(aMonthUnderWay(), '/?overview', { size });
    const hero = await monthEnd(size);
    // RM 8,157.00 today, less RM 189.00 of bills, plus RM 6,800.00 of pay
    await waitFor(() => expect(text(hero)).toContain('RM 14,768.00'));
    expect(text(hero)).toContain('RM 8,157.00 today − RM 189.00 bills + RM 6,800.00 pay');
    if (size === 'desktop') expect(hero.getAttribute('href')).toBe('?plan=scheduled');
  });

  test.each(SIZES)("colours the month end's parts as drawn (%s)", async (size) => {
    tenthJustAfterMidnight();
    renderApp(aMonthUnderWay(), '/?overview', { size });
    const hero = within(await monthEnd(size));
    await waitFor(() => expect(hero.getByText(/^− RM 189\.00/)).toBeTruthy());
    if (size === 'phone') {
      // A phone's line: the bills amount in the negative colour, the pay amount in the positive
      expect(hero.getByText('− RM 189.00').className).toMatch(/neg/);
      expect(hero.getByText('+ RM 6,800.00').className).toMatch(/pos/);
    } else {
      // A computer's: the bills in the line's own colour, the whole pay part in the positive
      const bills = hero.getByText('− RM 189.00 bills');
      expect(bills.className).not.toMatch(/neg/);
      expect(bills.querySelector('[class*="neg"]')).toBeNull();
      expect(hero.getByText('+ RM 6,800.00 pay').className).toMatch(/pos/);
    }
  });

  test.each(SIZES)('names the month, with arrows back but not past this one (%s)', async (size) => {
    tenthJustAfterMidnight();
    renderApp(aMonthUnderWay(), '/?overview', { size });
    expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy();
    expect(await screen.findByRole('heading', { level: 2, name: 'November' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next month' }).hasAttribute('disabled')).toBe(true);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Previous month' }));
    await waitFor(() => expect(window.location.search).toBe('?overview&month=2026-10'));
  });

  test.each(SIZES)(
    'shows spent so far with the day of the month, and what came in (%s)',
    async (size) => {
      tenthJustAfterMidnight();
      renderApp(aMonthUnderWay(), '/?overview', { size });
      const spent = await screen.findByRole('link', { name: /^Expenses so far/ });
      await waitFor(() =>
        expect(text(spent)).toBe('Expenses so far RM 39.00 Day 10 of 30 · Food running fast'),
      );
      // Each opens its last 12 months (the owner kept them, 2026-11-17)
      expect(spent.getAttribute('href')).toBe('?plan&category=expenses');
      const income = screen.getByRole('link', { name: /^Income/ });
      expect(text(income)).toBe('Income RM 3,000.00 Salary due Nov 25');
      expect(income.getAttribute('href')).toBe('?plan&category=income');
    },
  );

  test.each(SIZES)(
    "Activity asks to sort what's still in Other, ticking them there (%s)",
    async (size) => {
      tenthJustAfterMidnight();
      renderApp(aMonthUnderWay(), '/', { size });
      await screen.findByRole('heading', { level: 1, name: 'Activity' });
      await waitFor(() => expect(tidyUp()).not.toBeNull());
      const tidy = tidyUp()!;
      // The 9 November entry and the one from 20 October
      expect(text(tidy)).toBe('2 entries since Oct 1, still in Other Sort them');
      expect(within(tidy).getByRole('link', { name: 'Sort them' }).getAttribute('href')).toBe(
        `?activity&category=${OTHER_EXPENSE_ID}&from=2026-10-01&select`,
      );
    },
  );

  test.each(SIZES)(
    'lays out each day against the median daily spend, opening each in Activity (%s)',
    async (size) => {
      tenthJustAfterMidnight();
      renderApp(aMonthUnderWay(), '/?overview', { size });
      const days = await screen.findByRole('region', { name: 'Day by day' });
      await waitFor(() => expect(text(days)).toContain('Median daily spend RM 1.50'));
      const grid = within(days).getByRole('grid', {
        name: 'November 2026, each day against the median daily spend so far',
      });
      // Weeks start on Monday, the setting's default; 1 November is a Sunday
      expect(within(grid).getAllByRole('columnheader').map(text)).toEqual([
        'M',
        'T',
        'W',
        'T',
        'F',
        'S',
        'S',
      ]);
      const firstWeek = within(grid).getAllByRole('row')[1];
      const cells = within(firstWeek).getAllByRole('gridcell');
      expect(cells).toHaveLength(7);
      expect(cells.slice(0, 6).every((c) => c.textContent === '')).toBe(true);
      expect(within(cells[6]).getByRole('link').getAttribute('aria-label')).toBe(
        'November 1, spent RM 10.00, more than the median daily spend',
      );

      const day = (name: string) => within(grid).getByRole('link', { name });
      expect(within(grid).getAllByRole('link')).toHaveLength(30);
      const today = day('November 10, spent RM 9.00, more than the median daily spend');
      expect(today.getAttribute('href')).toBe('?activity&day=2026-11-10');
      expect(today.getAttribute('aria-current')).toBe('date');
      expect(day('November 2, spent RM 0.00, less than the median daily spend')).toBeTruthy();
      expect(day('November 3, spent RM 3.00, more than the median daily spend')).toBeTruthy();
      expect(day('November 9, spent RM 12.00, more than the median daily spend')).toBeTruthy();
      expect(day('November 11').getAttribute('aria-current')).toBeNull();
      expect(day('November 20, TNB electricity due')).toBeTruthy();
      expect(day('November 25, Salary due')).toBeTruthy();
      expect(within(grid).getAllByRole('link', { current: 'date' })).toHaveLength(1);

      const legend = ['more', 'less', 'bill or pay due'];
      for (const words of legend) expect(within(days).getByText(words)).toBeTruthy();
      // Until days are picked, it says how: a hold on a touch screen, a drag on a computer
      expect(
        within(days).getByText(
          size === 'desktop' ? 'Drag to pick days' : 'Hold and drag to pick days',
        ),
      ).toBeTruthy();

      await userEvent.setup().click(today);
      await screen.findByRole('heading', { level: 1, name: 'Activity' });
      expect(window.location.search).toBe('?activity&day=2026-11-10');
    },
  );

  test.each(SIZES)(
    'shows each budget against the month, with Plan a tap away (%s)',
    async (size) => {
      tenthJustAfterMidnight();
      renderApp(aMonthUnderWay(), '/?overview', { size });
      const budgets = await screen.findByRole('region', { name: 'Budgets' });
      expect(within(budgets).getByRole('link', { name: 'All of Plan' }).getAttribute('href')).toBe(
        '?plan',
      );
      // Food: RM 24.00 of RM 60.00 on day 10 of 30 is ahead of the month
      await waitFor(() =>
        expect(rows(budgets)).toEqual(
          size === 'phone'
            ? [
                'Food RM 36.00 left RM 24.00 of RM 60.00 · faster than the month',
                'Transport RM 27.00 left RM 3.00 of RM 30.00 · on track',
              ]
            : [
                'Food 36.00 left of RM 60.00 · faster than the month',
                'Transport 27.00 left of RM 30.00 · on track',
              ],
        ),
      );
      expect(
        within(budgets).getByRole('meter', {
          name: 'Food: 40% of budget spent, 33% of the month gone',
        }),
      ).toBeTruthy();
      // Faster than the month: a warning sign before the words on a phone, the words alone
      // on a computer, as drawn
      const faster = within(budgets).getByText(/faster than the month$/);
      expect(faster.querySelector('svg') != null).toBe(size === 'phone');
      expect(
        within(budgets)
          .getByText(/on track$/)
          .querySelector('svg'),
      ).toBeNull();
    },
  );

  test.each(SIZES)(
    "leaves what's coming up to the calendar's dots and Scheduled (%s)",
    async (size) => {
      tenthJustAfterMidnight();
      renderApp(aMonthUnderWay(), '/?overview', { size });
      const days = await screen.findByRole('region', { name: 'Day by day' });
      await waitFor(() =>
        expect(
          within(days).getByRole('link', { name: 'November 20, TNB electricity due' }),
        ).toBeTruthy(),
      );
      expect(await screen.findByRole('region', { name: 'Budgets' })).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Coming up' })).toBeNull();
      expect(screen.queryByRole('link', { name: 'All scheduled' })).toBeNull();
      // What needs the person is on Activity, not here
      expect(screen.queryByRole('region', { name: 'Due now' })).toBeNull();
      expect(tidyUp()).toBeNull();
    },
  );

  test.each(SIZES)('leaves the lists to Activity and Accounts (%s)', async (size) => {
    tenthJustAfterMidnight();
    renderApp(aMonthUnderWay(), '/?overview', { size });
    await screen.findByRole('region', { name: 'Day by day' });
    expect(screen.queryByRole('heading', { name: 'Accounts' })).toBeNull();
    // Overview has no Getting started
    expect(screen.queryByRole('region', { name: 'Getting started' })).toBeNull();
  });

  test('on a computer, Overview has no search of its own: Activity is a place away', async () => {
    tenthJustAfterMidnight();
    renderApp(aMonthUnderWay(), '/?overview', { size: 'desktop' });
    await screen.findByRole('region', { name: /at a glance$/ });
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('region', { name: /^(Recent activity|Latest in)/ })).toBeNull();
  });

  test.each(SIZES)('starts the weeks on Sunday when the setting says so (%s)', async (size) => {
    tenthJustAfterMidnight();
    const server = aMonthUnderWay();
    server.me.settings.weekStart = 'sunday';
    renderApp(server, '/?overview', { size });
    const grid = await screen.findByRole('grid', {
      name: 'November 2026, each day against the median daily spend so far',
    });
    expect(within(grid).getAllByRole('columnheader').map(text)).toEqual([
      'S',
      'M',
      'T',
      'W',
      'T',
      'F',
      'S',
    ]);
    const firstWeek = within(within(grid).getAllByRole('row')[1]).getAllByRole('gridcell');
    expect(within(firstWeek[0]).getByRole('link').getAttribute('aria-label')).toBe(
      'November 1, spent RM 10.00, more than the median daily spend',
    );
  });

  test.each(SIZES)(
    'leaves a transfer coming up out of the bills and the pay (%s)',
    async (size) => {
      tenthJustAfterMidnight();
      const server = firstDay();
      server.accounts.push({ ...account(CASH, 'Cash', 'cash', 20_000), position: 1 });
      server.recurring.push(
        repeating('Top-up', {
          kind: 'transfer',
          toAccountId: CASH,
          categoryId: null,
          amountCents: 30_000,
          day: 28,
          nextDue: '2026-11-28',
        }),
      );
      renderApp(server, '/?overview', { size });
      // Moving money between the person's own accounts is neither a bill nor pay
      const hero = await monthEnd(size);
      await waitFor(() => expect(text(hero)).toContain('RM 5,200.00 today'));
      expect(text(hero)).not.toContain('bills');
      expect(text(hero)).not.toContain('pay');
    },
  );

  test.each(SIZES)(
    "an earlier month shows what was left, and its days without what's due (%s)",
    async (size) => {
      tenthJustAfterMidnight();
      const server = aMonthUnderWay();
      entry(server, '2026-10-05', 10_000, SALARY, { kind: 'income', accountId: BANK });
      renderApp(server, '/?month=2026-10', { size });
      const left = await monthEnd(size, 'Left in October');
      // RM 100.00 came in, RM 4.00 went out
      await waitFor(() => expect(text(left)).toContain('RM 96.00'));
      expect(text(left)).not.toContain('−');
      expect(screen.queryByText('Expected at month end')).toBeNull();
      expect(tidyUp()).toBeNull();
      const grid = await screen.findByRole('grid', {
        name: 'October 2026, each day against the median daily spend so far',
      });
      expect(within(grid).getAllByRole('link')).toHaveLength(31);
      expect(
        within(grid).getByRole('link', {
          name: 'October 20, spent RM 4.00, more than the median daily spend',
        }),
      ).toBeTruthy();
      expect(within(grid).queryAllByRole('link', { name: /due$/ })).toEqual([]);
      expect(within(grid).queryAllByRole('link', { current: 'date' })).toEqual([]);
      await userEvent.setup().click(screen.getByRole('button', { name: 'Next month' }));
      await waitFor(() => expect(window.location.search).toBe('?overview'));
    },
  );
});

describe('where it went', () => {
  const legend = (region: HTMLElement) =>
    within(within(region).getByRole('list', { name: 'Categories, largest first' }))
      .getAllByRole('listitem')
      .map(text);
  const row = (region: HTMLElement, name: RegExp) =>
    within(within(region).getByRole('list', { name: 'Categories, largest first' })).getByRole(
      'button',
      { name },
    );

  test.each(SIZES)(
    'splits the month by category, largest first, with each share and the usual (%s)',
    async (size) => {
      tenthJustAfterMidnight();
      renderApp(aMonthUnderWay(), '/?overview', { size });
      const went = await screen.findByRole('region', { name: 'Where it went' });
      // Food 24.00, Other 12.00 and Transport 3.00 of RM 39.00: 61.5% rounds to 62%, 30.8%
      // to 31% and 7.7% to 8%. The usual is the 11 months before: nothing but Other's
      // RM 4.00 in October, an average of 36 cents
      await waitFor(() =>
        expect(legend(went)).toEqual([
          '62% Food RM 24.00 over usual RM 24.00',
          '31% Other RM 11.64 over usual RM 12.00',
          '8% Transport RM 3.00 over usual RM 3.00',
        ]),
      );
      expect(
        within(went).getByRole('img', {
          name: 'Spending by category: Food RM 24.00, 62%; Other RM 12.00, 31%; Transport RM 3.00, 8%',
        }),
      ).toBeTruthy();
      expect(
        within(went).getByRole('tab', { name: 'Expenses RM 39.00', selected: true }),
      ).toBeTruthy();
      // The bigger slices are named beside the ring, to one decimal
      const callouts = [...went.querySelectorAll('svg g text')].map((t) => t.textContent);
      expect(callouts).toEqual(['Food', '61.5%', 'Other', '30.8%', 'Transport', '7.7%']);
    },
  );

  test.each(SIZES)(
    'the charts come first, then the figures and budgets under them (%s)',
    async (size) => {
      tenthJustAfterMidnight();
      renderApp(aMonthUnderWay(), '/?overview', { size });
      const went = await screen.findByRole('region', { name: 'Where it went' });
      const days = await screen.findByRole('region', { name: 'Day by day' });
      const end = await screen.findByText('Expected at month end');
      const budgets = await screen.findByRole('heading', { name: 'Budgets' });
      const before = (a: Node, b: Node) =>
        Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(before(went, days)).toBe(true);
      expect(before(days, end)).toBe(true);
      expect(before(end, budgets)).toBe(true);
    },
  );

  test('the largest five are listed, the rest a tap away, and one picked is always shown', async () => {
    tenthJustAfterMidnight();
    const server = aMonthUnderWay();
    // Seven categories spent in: Food 24.00, Other 12.00, Transport 3.00 and four more
    const more = ['Groceries', 'Bills', 'Shopping', 'Health'];
    more.forEach((name, i) => entry(server, '2026-11-02', 2_000 - i * 400, id(name)));
    renderApp(server, '/?overview', { size: 'phone' });
    const went = await screen.findByRole('region', { name: 'Where it went' });
    const names = () =>
      within(within(went).getByRole('list', { name: 'Categories, largest first' }))
        .getAllByRole('button')
        .map((b) => b.querySelector('[class*="name"]')?.firstChild?.textContent);
    await waitFor(() => expect(names()).toHaveLength(5));
    expect(names()).toEqual(['Food', 'Groceries', 'Bills', 'Other', 'Shopping']);
    await userEvent
      .setup()
      .click(within(went).getByRole('button', { name: 'Show all 7 categories' }));
    expect(names()).toEqual([
      'Food',
      'Groceries',
      'Bills',
      'Other',
      'Shopping',
      'Health',
      'Transport',
    ]);
    expect(within(went).queryByRole('button', { name: /^Show all/ })).toBeNull();
  });

  test.each(SIZES)(
    'a tap picks a category: it says what it came to, and opens its 12 months on Plan (%s)',
    async (size) => {
      tenthJustAfterMidnight();
      renderApp(aMonthUnderWay(), '/?overview', { size });
      const user = userEvent.setup();
      const went = await screen.findByRole('region', { name: 'Where it went' });
      await waitFor(() => expect(legend(went)).toHaveLength(3));
      expect(within(went).getByText('Tap a slice or a category to see it')).toBeTruthy();

      await user.click(row(went, /^62% Food/));
      expect(row(went, /^62% Food/).getAttribute('aria-pressed')).toBe('true');
      expect(row(went, /^31% Other/).getAttribute('aria-pressed')).toBe('false');
      // The ring's middle and the line under it say what Food came to
      expect(text(within(went).getByRole('img'))).toContain('Food RM 24.00');
      expect(text(went)).toContain('Food RM 24.00 · 62% · RM 24.00 over usual See 12 months');

      // Tapped again, it lets go
      await user.click(row(went, /^62% Food/));
      expect(row(went, /^62% Food/).getAttribute('aria-pressed')).toBe('false');
      expect(within(went).queryByRole('link', { name: 'See 12 months' })).toBeNull();

      // Picked again, its 12 months open on Plan over Overview, so Back returns
      await user.click(row(went, /^8% Transport/));
      const more = within(went).getByRole('link', { name: 'See 12 months' });
      expect(more.getAttribute('href')).toBe(`?plan&category=${TRANSPORT}`);
      await user.click(more);
      await waitFor(() => expect(window.location.search).toBe(`?plan&category=${TRANSPORT}`));
      window.history.back();
      await waitFor(() => expect(window.location.search).toBe('?overview'));
    },
  );

  test('tapping anywhere else on the card, or Esc, lets a pick go', async () => {
    tenthJustAfterMidnight();
    renderApp(aMonthUnderWay(), '/?overview', { size: 'phone' });
    const user = userEvent.setup();
    const went = await screen.findByRole('region', { name: 'Where it went' });
    await waitFor(() => expect(legend(went)).toHaveLength(3));
    await user.click(row(went, /^31% Other/));
    await user.click(within(went).getByRole('heading', { name: 'Where it went' }));
    expect(row(went, /^31% Other/).getAttribute('aria-pressed')).toBe('false');
    await user.click(row(went, /^31% Other/));
    await user.keyboard('{Escape}');
    expect(row(went, /^31% Other/).getAttribute('aria-pressed')).toBe('false');
  });

  test('on a computer, Up and Down move the pick along the list', async () => {
    tenthJustAfterMidnight();
    renderApp(aMonthUnderWay(), '/?overview', { size: 'desktop' });
    const user = userEvent.setup();
    const went = await screen.findByRole('region', { name: 'Where it went' });
    await waitFor(() => expect(legend(went)).toHaveLength(3));
    await user.click(row(went, /^62% Food/));
    await user.keyboard('{ArrowDown}');
    expect(row(went, /^31% Other/).getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(row(went, /^31% Other/));
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(row(went, /^8% Transport/).getAttribute('aria-pressed')).toBe('true');
    await user.keyboard('{ArrowUp}');
    expect(row(went, /^31% Other/).getAttribute('aria-pressed')).toBe('true');
  });

  test.each(SIZES)('Income shows where the money came from (%s)', async (size) => {
    tenthJustAfterMidnight();
    renderApp(aMonthUnderWay(), '/?overview', { size });
    const user = userEvent.setup();
    const went = await screen.findByRole('region', { name: 'Where it went' });
    await waitFor(() => expect(legend(went)).toHaveLength(3));
    await user.click(row(went, /^62% Food/));
    await user.click(within(went).getByRole('tab', { name: 'Income RM 3,000.00' }));
    expect(
      within(went).getByRole('tab', { name: 'Income RM 3,000.00', selected: true }),
    ).toBeTruthy();
    // A pick is let go with the switch, and Salary had no usual before
    expect(legend(went)).toEqual(['100% Salary RM 3,000.00 over usual RM 3,000.00']);
    expect(
      within(went).getByRole('img', { name: 'Income by category: Salary RM 3,000.00, 100%' }),
    ).toBeTruthy();
    expect(within(went).queryByRole('link', { name: 'See 12 months' })).toBeNull();
    await user.click(row(went, /^100% Salary/));
    expect(within(went).getByRole('link', { name: 'See 12 months' }).getAttribute('href')).toBe(
      `?plan&category=${SALARY}`,
    );
  });

  test.each(SIZES)('an earlier month opens its own month on Plan (%s)', async (size) => {
    tenthJustAfterMidnight();
    renderApp(aMonthUnderWay(), '/?overview&month=2026-10', { size });
    const went = await screen.findByRole('region', { name: 'Where it went' });
    await waitFor(() => expect(legend(went)).toEqual(['100% Other RM 4.00 over usual RM 4.00']));
    await userEvent.setup().click(row(went, /^100% Other/));
    expect(within(went).getByRole('link', { name: 'See 12 months' }).getAttribute('href')).toBe(
      `?plan&category=${OTHER_EXPENSE_ID}&month=2026-10`,
    );
  });

  test.each(SIZES)(
    'says so when nothing was spent, the calendar and budgets still there (%s)',
    async (size) => {
      tenthJustAfterMidnight();
      renderApp(firstDay(), '/?overview', { size });
      const went = await screen.findByRole('region', { name: 'Where it went' });
      expect(within(went).getByText('Nothing spent yet this month.')).toBeTruthy();
      expect(within(went).queryByRole('img')).toBeNull();
      await userEvent.setup().click(within(went).getByRole('tab', { name: /^Income/ }));
      expect(within(went).getByText('Nothing received yet this month.')).toBeTruthy();
      expect(await screen.findByRole('region', { name: 'Day by day' })).toBeTruthy();
      expect(await screen.findByRole('region', { name: 'Budgets' })).toBeTruthy();
    },
  );
});

describe('picking days on the calendar', () => {
  const finger = { pointerType: 'touch', pointerId: 7, clientX: 40, clientY: 40 };
  const mouse = { pointerType: 'mouse', pointerId: 1, button: 0, clientX: 40, clientY: 40 };
  const hold = () => new Promise((r) => setTimeout(r, 550));
  const dayLink = (days: HTMLElement, n: number) =>
    within(days).getByRole('link', { name: new RegExp(`^November ${n},`) });
  /** The calendar, once its days are drawn */
  async function calendar(size: 'phone' | 'desktop') {
    tenthJustAfterMidnight();
    renderApp(aMonthUnderWay(), '/?overview', { size });
    const days = await screen.findByRole('region', { name: 'Day by day' });
    await waitFor(() => expect(text(days)).toContain('Median daily spend RM 1.50'));
    return days;
  }
  const barNames = (range: HTMLElement) =>
    within(range)
      .getAllByRole('button', { name: /^\w{3}, Nov \d+,/ })
      .map((b) => b.getAttribute('aria-label') ?? '');
  const picked = (days: HTMLElement) =>
    within(days)
      .getAllByRole('gridcell', { selected: true })
      .map((c) => Number(c.textContent?.match(/^\d+/)?.[0]));

  test('on a phone, hold a day and drag: the days picked say what they came to', async () => {
    const days = await calendar('phone');
    expect(within(days).getByText('Hold and drag to pick days')).toBeTruthy();
    fireEvent.pointerDown(dayLink(days, 3), finger);
    await hold();
    // The hold itself picks the day it's on, before any drag
    expect(picked(days)).toEqual([3]);
    fireEvent.pointerMove(dayLink(days, 4), { ...finger, clientX: 90 });
    fireEvent.pointerMove(dayLink(days, 5), { ...finger, clientX: 140 });
    fireEvent.pointerUp(dayLink(days, 5), { ...finger, clientX: 140 });
    expect(picked(days)).toEqual([3, 4, 5]);
    // The first and last are the band's filled ends, and the hint gives way to the figures
    expect(
      [...days.querySelectorAll('[role="gridcell"][data-edge]')].map((c) =>
        Number(c.textContent?.match(/^\d+/)?.[0]),
      ),
    ).toEqual([3, 5]);
    expect(within(days).queryByText('Hold and drag to pick days')).toBeNull();
    // 3.00 + 0 + 5.00 over three days: 2.67 a day, rounded half up; the 3rd and 5th went
    // over the median of 1.50; the 5th was the biggest
    const range = within(days).getByRole('region', { name: 'Days picked' });
    expect(within(range).getByText('Nov 3 – 5 · 3 days')).toBeTruthy();
    expect(text(range)).toContain('RM 8.00 spent · RM 2.67 a day');
    // A bar a day, named for what it came to against the median, the biggest marked
    expect(barNames(range)).toEqual([
      'Tue, Nov 3, RM 3.00, over the median',
      'Wed, Nov 4, nothing spent',
      'Thu, Nov 5, RM 5.00, over the median',
    ]);
    expect(
      within(range).getByRole('img', {
        name:
          'Nov 3 – Nov 5, 3 days, spent RM 8.00, RM 2.67 a day, 2 days over the median, ' +
          'biggest Nov 5, RM 5.00.',
      }),
    ).toBeTruthy();
    expect(text(range)).toContain('median RM 1.50');
    expect([...range.querySelectorAll('svg text')].some((t) => t.textContent === 'RM 5.00')).toBe(
      true,
    );
    expect(
      within(range).getByRole('link', { name: 'See these entries' }).getAttribute('href'),
    ).toBe('?activity&from=2026-11-03&to=2026-11-05');
    // Said once picked, for a screen reader
    expect(
      within(days).getByText(
        'Nov 3 – Nov 5, 3 days, spent RM 8.00, RM 2.67 a day, 2 days over the median, ' +
          'biggest Nov 5, RM 5.00.',
      ),
    ).toBeTruthy();
    // The click the lifted finger brings opens nothing and keeps them
    fireEvent.click(dayLink(days, 5));
    expect(picked(days)).toEqual([3, 4, 5]);
    expect(window.location.search).toBe('?overview');
    // A tap after lets them go, opening nothing
    await hold();
    fireEvent.click(dayLink(days, 9));
    expect(within(days).queryByRole('region', { name: 'Days picked' })).toBeNull();
    expect(window.location.search).toBe('?overview');
  });

  test('on a phone, a tap without holding still opens the day on Activity', async () => {
    const days = await calendar('phone');
    fireEvent.pointerDown(dayLink(days, 3), finger);
    fireEvent.pointerUp(dayLink(days, 3), finger);
    await userEvent.setup().click(dayLink(days, 3));
    await waitFor(() => expect(window.location.search).toBe('?activity&day=2026-11-03'));
  });

  test('a finger that moves before holding scrolls, and picks nothing', async () => {
    const days = await calendar('phone');
    fireEvent.pointerDown(dayLink(days, 3), finger);
    fireEvent.pointerMove(dayLink(days, 3), { ...finger, clientY: 90 });
    await hold();
    fireEvent.pointerUp(dayLink(days, 3), { ...finger, clientY: 90 });
    expect(within(days).queryByRole('region', { name: 'Days picked' })).toBeNull();
  });

  test('on a computer, a drag picks days, stopping at today; the click after opens nothing', async () => {
    const days = await calendar('desktop');
    fireEvent.pointerDown(dayLink(days, 1), mouse);
    fireEvent.pointerMove(dayLink(days, 9), { ...mouse, clientX: 300 });
    fireEvent.pointerMove(dayLink(days, 20), { ...mouse, clientX: 400 });
    fireEvent.pointerUp(dayLink(days, 20), { ...mouse, clientX: 400 });
    fireEvent.click(dayLink(days, 1));
    expect(window.location.search).toBe('?overview');
    // The 20th is still to come, so the pick stops at the 10th
    expect(picked(days)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const range = within(days).getByRole('region', { name: 'Days picked' });
    // 39.00 over ten days is 3.90 a day; the 1st, 3rd, 5th, 9th and 10th went over 1.50
    expect(within(range).getByText('Nov 1 – 10 · 10 days')).toBeTruthy();
    expect(text(range)).toContain('RM 39.00 spent · RM 3.90 a day');
    expect(barNames(range).filter((n) => n.endsWith('over the median'))).toHaveLength(5);
    expect(barNames(range)).toHaveLength(10);
    // Esc lets them go
    await userEvent.setup().keyboard('{Escape}');
    expect(within(days).queryByRole('region', { name: 'Days picked' })).toBeNull();
  });

  test('on a computer, Shift-click picks from one day to another', async () => {
    const days = await calendar('desktop');
    fireEvent.click(dayLink(days, 9), { shiftKey: true });
    fireEvent.click(dayLink(days, 7), { shiftKey: true });
    expect(window.location.search).toBe('?overview');
    expect(picked(days)).toEqual([7, 8, 9]);
    const range = within(days).getByRole('region', { name: 'Days picked' });
    expect(within(range).getByText('Nov 7 – 9 · 3 days')).toBeTruthy();
    expect(text(range)).toContain('RM 12.00 spent · RM 4.00 a day');
    await userEvent.setup().click(within(days).getByRole('button', { name: 'Clear' }));
    expect(within(days).queryAllByRole('gridcell', { selected: true })).toEqual([]);
  });

  test('a tap on a bar says its day; a second tap opens it on Activity, and Back returns', async () => {
    const days = await calendar('phone');
    fireEvent.pointerDown(dayLink(days, 3), finger);
    await hold();
    fireEvent.pointerMove(dayLink(days, 5), { ...finger, clientX: 140 });
    fireEvent.pointerUp(dayLink(days, 5), { ...finger, clientX: 140 });
    await hold();
    const range = within(days).getByRole('region', { name: 'Days picked' });
    const user = userEvent.setup();
    const fifth = within(range).getByRole('button', {
      name: 'Thu, Nov 5, RM 5.00, over the median',
    });
    await user.click(fifth);
    expect(fifth.getAttribute('aria-pressed')).toBe('true');
    expect(within(range).getByText('Thu, Nov 5, RM 5.00, over the median')).toBeTruthy();
    expect(within(range).getByRole('link', { name: 'See day' }).getAttribute('href')).toBe(
      '?activity&day=2026-11-05',
    );
    expect(window.location.search).toBe('?overview');
    await user.click(fifth);
    await waitFor(() => expect(window.location.search).toBe('?activity&day=2026-11-05'));
    window.history.back();
    await waitFor(() => expect(window.location.search).toBe('?overview'));
    const again = await screen.findByRole('region', { name: 'Day by day' });
    expect(await within(again).findByRole('region', { name: 'Days picked' })).toBeTruthy();
    expect(picked(again)).toEqual([3, 4, 5]);
  });

  test('See these entries opens them on Activity, and Back finds them still picked', async () => {
    const days = await calendar('phone');
    fireEvent.pointerDown(dayLink(days, 9), finger);
    await hold();
    fireEvent.pointerMove(dayLink(days, 10), { ...finger, clientX: 90 });
    fireEvent.pointerUp(dayLink(days, 10), { ...finger, clientX: 90 });
    await userEvent.setup().click(within(days).getByRole('link', { name: 'See these entries' }));
    await waitFor(() =>
      expect(window.location.search).toBe('?activity&from=2026-11-09&to=2026-11-10'),
    );
    window.history.back();
    await waitFor(() => expect(window.location.search).toBe('?overview'));
    const again = await screen.findByRole('region', { name: 'Day by day' });
    expect(await within(again).findByRole('region', { name: 'Days picked' })).toBeTruthy();
    expect(picked(again)).toEqual([9, 10]);
  });
});

describe('Day by day against the median daily spend', () => {
  test.each(SIZES)('a day at the median is neither more nor less (%s)', async (size) => {
    tenthJustAfterMidnight();
    const server = firstDay();
    server.accounts.push({ ...account(CASH, 'Cash', 'cash', 20_000), position: 1 });
    // RM 5.00 on the 1st to the 6th, RM 9.00 on the 7th, nothing since: the median is RM 5.00
    for (let d = 1; d <= 6; d++) entry(server, `2026-11-0${d}`, 500, FOOD);
    entry(server, '2026-11-07', 900, FOOD);
    renderApp(server, '/?overview', { size });
    const days = await screen.findByRole('region', { name: 'Day by day' });
    await waitFor(() => expect(text(days)).toContain('Median daily spend RM 5.00'));
    const day = (name: string) => within(days).getByRole('link', { name });
    const at = day('November 1, spent RM 5.00, at the median daily spend');
    // A neutral tile: no arrow either way
    expect(at.querySelector('svg')).toBeNull();
    expect(
      day('November 7, spent RM 9.00, more than the median daily spend').querySelector('svg'),
    ).not.toBeNull();
    expect(day('November 8, spent RM 0.00, less than the median daily spend')).toBeTruthy();
  });

  test('with a median of nothing, a day with nothing spent is at it, not less', async () => {
    tenthJustAfterMidnight();
    const server = firstDay();
    server.accounts.push({ ...account(CASH, 'Cash', 'cash', 20_000), position: 1 });
    entry(server, '2026-11-03', 500, FOOD);
    renderApp(server, '/?overview', { size: 'desktop' });
    const days = await screen.findByRole('region', { name: 'Day by day' });
    await waitFor(() => expect(text(days)).toContain('Median daily spend RM 0.00'));
    const zero = within(days).getByRole('link', {
      name: 'November 2, spent RM 0.00, at the median daily spend',
    });
    expect(zero.querySelector('svg')).toBeNull();
    expect(
      within(days).getByRole('link', {
        name: 'November 3, spent RM 5.00, more than the median daily spend',
      }),
    ).toBeTruthy();
  });
});

describe('what Overview and Activity keep whatever loads first', () => {
  test('keeps the way to Me when the accounts fail to load (phone)', async () => {
    tenthJustAfterMidnight();
    const server = firstDay();
    server.pathsDown.add('/api/accounts');
    renderApp(server, '/?overview', { size: 'phone' });
    expect(await screen.findByText("Couldn't load your accounts.")).toBeTruthy();
    // (The theme moved to Look and start, reached from here)
    const places = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(places).getByRole('link', { name: 'Me' })).toBeTruthy();
  });

  test.each(SIZES)("Activity asks about what's due now, this month only (%s)", async (size) => {
    tenthJustAfterMidnight();
    const server = firstDay();
    server.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
    // It asks first (D19): only such items are asked about
    server.recurring.push(
      repeating('Rent', { amountCents: 5_000, day: 10, nextDue: '2026-11-10', askFirst: true }),
    );
    renderApp(server, '/', { size });
    const due = await screen.findByText('Due: Rent RM 50.00 from Maybank Savings');
    const row = within(screen.getByRole('group', { name: due.textContent ?? '' }));
    await userEvent.setup().click(row.getByRole('button', { name: 'Log it' }));
    await waitFor(() => expect(server.transactions).toHaveLength(1));
    expect(server.transactions[0]).toMatchObject({
      payee: 'Rent',
      amountCents: 5_000,
      date: '2026-11-10',
    });
    await waitFor(() => expect(screen.queryByText(/^Due: Rent/)).toBeNull());

    // An earlier month on Activity, and Overview, never ask
    server.recurring[0].nextDue = '2026-11-10';
    await reloadApp(server, '/?activity&month=2026-10', { size });
    await screen.findByRole('navigation', { name: 'Month' });
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByText(/^Due: /)).toBeNull();
    await reloadApp(server, '/?overview', { size });
    await screen.findByText('Expected at month end');
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByText(/^Due: /)).toBeNull();
  });
});

describe('the first run', () => {
  test.each(SIZES)(
    'asks where the money is kept, before there is an account (%s)',
    async (size) => {
      tenthJustAfterMidnight();
      renderApp(fakeServer(), '/?overview', { size });
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Where do you keep your money?' }),
      ).toBeTruthy();
      for (const words of [
        'Mahnee',
        "Add each one with today's balance. No bank login.",
        'Works offline',
      ]) {
        expect(screen.getByText(words)).toBeTruthy();
      }
      // The kinds explain the choice: the categories are told of on Categories, and the
      // CSV hint beside Import
      expect(screen.queryByText(/categories/i)).toBeNull();
      expect(screen.queryByText(/CSV/)).toBeNull();
      expect(
        screen.getAllByRole('button', { name: /^(Bank|E-wallet|Card|Cash)/ }).map(text),
      ).toEqual([
        'Bank Savings or current',
        "E-wallet Touch 'n Go, GrabPay, ShopeePay",
        "Card You enter what's owed",
        'Cash In your wallet',
      ]);
      // No tab bar or sidebar yet, and none of Home
      expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
      expect(screen.queryByText('Expected at month end')).toBeNull();
    },
  );

  test.each(SIZES)('adds the account of the kind picked, then shows Home (%s)', async (size) => {
    tenthJustAfterMidnight();
    renderApp(fakeServer(), '/?overview', { size });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Card/ }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Add account' }));
    expect(dialog.getByRole<HTMLInputElement>('radio', { name: 'Card' }).checked).toBe(true);
    // What the opening balance is, and that older entries imported later can adjust it
    expect(
      dialog.getByText(
        "What's owed on the first day you'll track. Importing older transactions later? We'll offer to adjust it.",
      ),
    ).toBeTruthy();
    await user.click(dialog.getByRole('radio', { name: 'Bank' }));
    expect(
      dialog.getByText(
        "Your balance on the first day you'll track. Importing older transactions later? We'll offer to adjust it.",
      ),
    ).toBeTruthy();
    await user.click(dialog.getByRole('radio', { name: 'Card' }));
    await user.type(dialog.getByRole('textbox', { name: 'Name' }), 'Visa');
    await user.type(dialog.getByRole('textbox', { name: 'Amount owed' }), '120');
    await user.click(dialog.getByRole('button', { name: 'Add account' }));
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Where do you keep your money?' })).toBeNull();
    const hero = await monthEnd(size);
    await waitFor(() => expect(text(hero)).toContain('−RM 120.00'));
  });
});
