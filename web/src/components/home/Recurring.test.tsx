// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { get } from 'idb-keyval';
import { afterAll, describe, expect, onTestFinished, test, vi } from 'vitest';
import type { Recurring, Transaction } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import type { FakeServer } from '../../testing/app';
import {
  addEntry,
  fakeServer,
  goToPlace,
  holdNext,
  pickRepeat,
  reloadApp,
  renderApp,
  setupAppTests,
  typePayee,
} from '../../testing/app';
import { outboxKey } from '../../offline/outbox';
import { pick } from '../../testing/pick';

// Bills and income that repeat. Each due one that asks first (D19: these were set up before
// Scheduled added entries on their day) is on Home, "Due: Rent RM 1,200.00 from Maybank",
// with Log it and Skip; nothing is recorded for it until it's confirmed. One total, "Expected
// at month end", is today's balances of every listed account (a card's owed amount counting
// against them), less the bills still due this month, plus the income still due (after
// today, to the month's last day). Home shows it with the balances ("RM 2,500.00 today");
// each item is changed or stopped on Plan › Scheduled (Scheduled.test.tsx has the rest of
// it). Set up from a transaction's sheet.

// Where the person is: Malaysia, eight hours ahead of UTC, so a day starts there before it
// does in UTC. Set for this file only (each test file runs in its own process).
const TZ_BEFORE = process.env.TZ;
process.env.TZ = 'Asia/Kuala_Lumpur';
afterAll(() => {
  process.env.TZ = TZ_BEFORE;
});

setupAppTests();

const SIZES = ['desktop', 'phone'] as const;
const RYAN = 'ryan@example.com';
const BANK = 'b'.repeat(16);
const CARD = 'c'.repeat(16);
const OLD = 'd'.repeat(16);
const BILLS = DEFAULT_CATEGORIES.find((c) => c.name === 'Bills')!.id;
const SALARY = DEFAULT_CATEGORIES.find((c) => c.name === 'Salary')!.id;
/** Friday 6 November 2026, mid-morning where the person is */
const TODAY = '2026-11-06';

/** The app's clock reads `at` (local time where the person is), and still ticks */
function clockAt(at: Date) {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(at);
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

/** The app's clock reads Friday 6 November 2026, mid-morning, and still ticks */
const onTheSixth = () => clockAt(new Date(2026, 10, 6, 10, 0, 0));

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

let made = 0;
const repeating = (payee: string | null, more: Partial<Recurring> = {}): Recurring => ({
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
  // Set up before Scheduled added entries on their day: overdue ones ask first (D19)
  askFirst: true,
  ...more,
});

const RENT = () => repeating('Rent', { amountCents: 120_000, nextDue: '2026-11-01' });
const PHONE = () => repeating('Phone', { amountCents: 8_000, day: 6, nextDue: TODAY });
const NETFLIX = () =>
  repeating('Netflix', { accountId: CARD, amountCents: 5_500, day: 20, nextDue: '2026-11-20' });
const SALARY_IN = (nextDue = '2026-11-25') =>
  repeating('Salary', {
    kind: 'income',
    categoryId: SALARY,
    amountCents: 500_000,
    day: 25,
    nextDue,
  });
/** Mondays; after today that's the 9th, 16th, 23rd and 30th */
const GYM = (nextDue = '2026-11-09') =>
  repeating('Gym', { schedule: 'weekly', day: 1, startDate: '2026-10-19', nextDue });
const CARD_PAYMENT = (nextDue = '2026-11-28') =>
  repeating('Card payment', {
    kind: 'transfer',
    toAccountId: CARD,
    categoryId: null,
    amountCents: 30_000,
    day: 28,
    nextDue,
  });

/**
 * Maybank with RM 3,000, a Visa card owing RM 500, and an archived account holding RM 900,
 * with these repeating
 */
function withAccounts(recurring: Recurring[], bankCents = 300_000) {
  const server = fakeServer();
  const account = (id: string, name: string, kind: 'bank' | 'card', openingCents: number) => ({
    id,
    name,
    kind,
    currency: 'MYR',
    openingCents,
    position: server.accounts.length,
    archived: false,
  });
  server.accounts.push(
    account(BANK, 'Maybank', 'bank', bankCents),
    account(CARD, 'Visa', 'card', -50_000),
    { ...account(OLD, 'Old', 'bank', 90_000), archived: true },
  );
  server.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  server.recurring = recurring;
  return server;
}

/** Everything the run's first screen has: due, still due this month, and left out */
const everything = () => [
  RENT(),
  PHONE(),
  NETFLIX(),
  SALARY_IN(),
  GYM(),
  CARD_PAYMENT(),
  repeating('Old gym', { amountCents: 99_900, day: 10, nextDue: '2026-11-10', archived: true }),
  repeating('Insurance', { amountCents: 20_000, day: 5, nextDue: '2026-12-05' }),
];

/** Home's month end: its own section on a phone, the first of three on a computer */
const homeMonthEnd = () =>
  screen.queryByRole('region', { name: 'Expected at month end' }) ??
  screen.queryByRole('link', { name: /^Expected at month end/ });

/**
 * The total, as Scheduled's button is named ("Expected at month end: RM 7,405.00"), or Home's
 * figure said the same way; null while neither shows
 */
const expected = () => {
  const button = screen.queryByRole('button', { name: /^Expected at month end/ });
  if (button != null) return button.getAttribute('aria-label') ?? button.textContent;
  const figure = /^Expected at month end\s*(−?RM [\d,.]+)/.exec(
    homeMonthEnd()?.textContent ?? '',
  )?.[1];
  return figure == null ? null : total(figure);
};

/** The name of the total's button for `money` */
const total = (money: string) => `Expected at month end: ${money}`;

/**
 * The balances under Home's month end ("RM 2,500.00 today": Maybank's, less what's owed on
 * Visa, the archived account left out), or null while they aren't shown
 */
const balances = () => /(−?RM [\d,.]+) today/.exec(homeMonthEnd()?.textContent ?? '')?.[1] ?? null;

/** A due item's row, by what it says */
const dueRow = async (text: string) => {
  await screen.findByText(text);
  return within(screen.getByRole('group', { name: text }));
};

/** Activity, where what's due is asked about, asks about none of it */
async function notDueOnActivity() {
  await goToPlace('Activity');
  await screen.findByRole('region', { name: 'Results' });
  await pause(100);
  expect(screen.queryByText(/^Due: /)).toBeNull();
}

/** Opens an item on Plan › Scheduled, by its group and name, and answers its sheet */
async function openOnScheduled(
  user: ReturnType<typeof userEvent.setup>,
  group: 'Expenses' | 'Income',
  name: string,
) {
  await goToPlace('Plan');
  await user.click(
    within(await screen.findByRole('navigation', { name: 'Plan' })).getByRole('link', {
      name: 'Scheduled',
    }),
  );
  const region = await screen.findByRole('region', { name: group });
  await user.click(within(region).getByRole('button', { name: new RegExp(`^${name}`) }));
  return within(await screen.findByRole('dialog', { name }));
}

/** What's still waiting on this device for Ryan, as kept there */
const keptForRyan = async () =>
  (await get<{ email: string; value: unknown[] }>(outboxKey(RYAN)))?.value ?? [];

const pause = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

const nextDueOn = (server: FakeServer, payee: string) =>
  server.recurring.find((r) => r.payee === payee)?.nextDue;

/**
 * An entry on an account's page, by its row's name (title, subtitle, amount): the row on a
 * phone; on a computer, its payee in the register, on a row that reads the same
 */
async function entryOnPage(name: string, size: string) {
  if (size !== 'desktop') return screen.findByRole('button', { name });
  const [title, subtitle, amount] = name.split(', ');
  const button = await screen.findByRole('button', { name: title });
  expect(button.closest('tr')?.textContent).toContain(`${title}${subtitle}${amount}`);
  return button;
}

describe('repeating bills and income on Home', () => {
  test.each(SIZES)(
    'shows what is due at the top of Activity, recording nothing until it is confirmed (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts(everything());
      renderApp(server, '/', { size });

      const rent = await screen.findByText(/Due: Rent/);
      expect(rent.textContent).toBe('Due: Rent RM 1,200.00 from Maybank');
      expect(await screen.findByText('Due: Phone RM 80.00 from Maybank')).toBeTruthy();
      // Not due yet, stopped, or next month: not asked about
      for (const later of [
        /Due: Netflix/,
        /Due: Salary/,
        /Due: Gym/,
        /Due: Old gym/,
        /Due: Insurance/,
      ]) {
        expect(screen.queryByText(later)).toBeNull();
      }
      // Over the month's entries
      const results = await screen.findByRole('region', { name: 'Results' });
      expect(rent.compareDocumentPosition(results) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const row = await dueRow('Due: Rent RM 1,200.00 from Maybank');
      expect(row.getByRole('button', { name: 'Log it' })).toBeTruthy();
      expect(row.getByRole('button', { name: 'Skip' })).toBeTruthy();

      // Nothing moved: no transaction saved, the balance as it was
      await pause(100);
      expect(server.transactions).toEqual([]);
      await goToPlace('Overview');
      await waitFor(() => expect(balances()).toBe('RM 2,500.00'));
    },
  );

  test.each(SIZES)(
    'names income, transfers and an item with no payee in words (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([
        SALARY_IN('2026-11-01'),
        CARD_PAYMENT('2026-11-02'),
        repeating(null, { amountCents: 10_000, day: 3, nextDue: '2026-11-03' }),
      ]);
      renderApp(server, '/', { size });
      expect(await screen.findByText('Due: Salary RM 5,000.00 into Maybank')).toBeTruthy();
      expect(screen.getByText('Due: Card payment RM 300.00 from Maybank to Visa')).toBeTruthy();
      expect(screen.getByText('Due: Bills RM 100.00 from Maybank')).toBeTruthy();
    },
  );

  test.each(SIZES)(
    'shows one total expected at month end, and what makes it up, on Home (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts(everything());
      // Home's hero since Scheduled was rebuilt (D8; the list behind Scheduled's old total
      // went with it, each occurrence still due is in forecast.test's month-end cases)
      renderApp(server, '/?overview', { size });
      // RM 3,000 less RM 500 owed on Visa (Old is archived), less Rent RM 1,200 and Phone RM 80
      // (due now, still to pay), Netflix RM 55 and Gym 4 x RM 10, plus Salary RM 5,000. The card
      // payment is a transfer.
      await waitFor(() => expect(expected()).toBe(total('RM 6,125.00')));
      expect(screen.queryByText(/below zero/)).toBeNull();
      // What makes it up: RM 2,500.00 today, bills 1,200 + 80 + 55 + 4 x 10, pay 5,000
      const line = homeMonthEnd()?.textContent ?? '';
      expect(line).toContain('RM 2,500.00 today');
      expect(line).toContain('RM 1,375.00 bills');
      expect(line).toContain('RM 5,000.00 pay');
    },
  );

  test.each(SIZES)('says in words when it would go below zero (%s)', async (size) => {
    onTheSixth();
    const server = withAccounts(
      [repeating('Rent', { amountCents: 120_000, day: 20, nextDue: '2026-11-20' })],
      60_000,
    );
    // Home's hero says it with a minus (Scheduled's old "below zero" words went with it, D8)
    renderApp(server, '/?overview', { size });
    // RM 600 less RM 500 owed, less RM 1,200
    await waitFor(() => expect(expected()).toBe(total('−RM 1,100.00')));
    expect(homeMonthEnd()?.textContent).toContain('−RM 1,100.00');
  });

  test.each(SIZES)('is not shown while nothing repeats (%s)', async (size) => {
    onTheSixth();
    renderApp(withAccounts([]), '/?plan=scheduled', { size });
    await screen.findByText('Nothing scheduled');
    await pause(100);
    expect(screen.queryByText(/Expected at month end/)).toBeNull();
  });

  test.each(SIZES)(
    'Log it records it on the day it was due and moves the balance and the next due date; Undo puts both back (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([RENT(), NETFLIX()]);
      renderApp(server, '/?overview', { size });
      const user = userEvent.setup();
      // RM 3,000 less RM 500 owed, less Netflix RM 55 and Rent RM 1,200 (due now, still to pay).
      // Logged, Rent moves from what's still due into the balance: the total holds steady.
      await waitFor(() => expect(expected()).toBe(total('RM 1,245.00')));

      // Asked on Activity, the balance and the total on Overview
      await goToPlace('Activity');
      const row = await dueRow('Due: Rent RM 1,200.00 from Maybank');
      await user.click(row.getByRole('button', { name: 'Log it' }));
      await waitFor(() => expect(server.transactions).toHaveLength(1));
      expect(server.transactions[0]).toMatchObject({
        kind: 'expense',
        accountId: BANK,
        toAccountId: null,
        amountCents: 120_000,
        categoryId: BILLS,
        payee: 'Rent',
        date: '2026-11-01',
      } satisfies Partial<Transaction>);
      await waitFor(() => expect(nextDueOn(server, 'Rent')).toBe('2026-12-01'));
      expect(screen.queryByText(/Due: Rent/)).toBeNull();
      await goToPlace('Overview');
      await waitFor(() => expect(balances()).toBe('RM 1,300.00'));
      expect(expected()).toBe(total('RM 1,245.00'));

      await user.click(await screen.findByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(balances()).toBe('RM 2,500.00'));
      await waitFor(() => expect(server.transactions).toEqual([]));
      await waitFor(() => expect(nextDueOn(server, 'Rent')).toBe('2026-11-01'));
      expect(expected()).toBe(total('RM 1,245.00'));
      await goToPlace('Activity');
      expect(await screen.findByText('Due: Rent RM 1,200.00 from Maybank')).toBeTruthy();
    },
  );

  test.each(SIZES)(
    'Skip moves the next due date and records nothing; Undo makes it due again (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([PHONE(), NETFLIX()]);
      renderApp(server, '/?overview', { size });
      const user = userEvent.setup();
      // RM 3,000 less RM 500 owed, less Netflix RM 55 and Phone RM 80 (due now)
      await waitFor(() => expect(expected()).toBe(total('RM 2,365.00')));

      await goToPlace('Activity');
      const row = await dueRow('Due: Phone RM 80.00 from Maybank');
      await user.click(row.getByRole('button', { name: 'Skip' }));
      await waitFor(() => expect(nextDueOn(server, 'Phone')).toBe('2026-12-06'));
      expect(screen.queryByText(/Due: Phone/)).toBeNull();
      expect(server.transactions).toEqual([]);
      await goToPlace('Overview');
      await waitFor(() => expect(balances()).toBe('RM 2,500.00'));
      // It won't be paid this month: the total goes up by it
      await waitFor(() => expect(expected()).toBe(total('RM 2,445.00')));

      await user.click(await screen.findByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(nextDueOn(server, 'Phone')).toBe(TODAY));
      await waitFor(() => expect(expected()).toBe(total('RM 2,365.00')));
      await goToPlace('Activity');
      expect(await screen.findByText('Due: Phone RM 80.00 from Maybank')).toBeTruthy();
    },
  );

  test.each(SIZES)(
    'a weekly item overdue for two weeks is asked about once for each (%s)',
    async (size) => {
      onTheSixth();
      // Due Monday 26 Oct and Monday 2 Nov; the next, Monday 9 Nov, isn't due yet
      const server = withAccounts([GYM('2026-10-26')]);
      renderApp(server, '/', { size });
      const user = userEvent.setup();
      let row = await dueRow('Due: Gym RM 10.00 from Maybank');
      await user.click(row.getByRole('button', { name: 'Log it' }));
      await waitFor(() => expect(nextDueOn(server, 'Gym')).toBe('2026-11-02'));
      row = await dueRow('Due: Gym RM 10.00 from Maybank');
      await user.click(row.getByRole('button', { name: 'Log it' }));
      await waitFor(() => expect(nextDueOn(server, 'Gym')).toBe('2026-11-09'));
      await waitFor(() => expect(screen.queryByText(/Due: Gym/)).toBeNull());
      expect(server.transactions.map((t) => t.date).sort()).toEqual(['2026-10-26', '2026-11-02']);
    },
  );

  test.each(SIZES)(
    'a log saved whose answer was lost is counted once in the balance and the total, across a reload (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([RENT(), NETFLIX()]);
      renderApp(server, '/?overview', { size });
      const user = userEvent.setup();
      await waitFor(() => expect(expected()).toBe(total('RM 1,245.00')));

      server.loseNext.changes = true;
      await goToPlace('Activity');
      const row = await dueRow('Due: Rent RM 1,200.00 from Maybank');
      await user.click(row.getByRole('button', { name: 'Log it' }));
      await waitFor(() => expect(server.transactions).toHaveLength(1));
      expect(server.loseNext.changes).toBe(false);
      expect(await keptForRyan()).toHaveLength(1);

      // Reopened while it's sent again (held up): the fresh balances hold it already
      const resend = holdNext(server, 'POST', '/api/changes');
      await reloadApp(server, '/?overview', { size });
      const seen = { balance: new Set<string>(), total: new Set<string>() };
      const note = () => {
        const [b, t] = [balances(), expected()];
        if (b != null) seen.balance.add(b);
        if (t != null) seen.total.add(t);
      };
      const observer = new MutationObserver(note);
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      try {
        await waitFor(() => expect(balances()).not.toBeNull());
        await waitFor(() => expect(expected()).not.toBeNull());
        await pause(50);
        expect(balances()).toBe('RM 1,300.00');
        expect(expected()).toBe(total('RM 1,245.00'));

        resend.release();
        await waitFor(async () => expect(await keptForRyan()).toEqual([]), { timeout: 8000 });
        await pause(50);
        note();
        expect(server.transactions).toHaveLength(1);
        expect(nextDueOn(server, 'Rent')).toBe('2026-12-01');
        // Since the reload, only ever counted once, and never asked about again
        expect([...seen.balance]).toEqual(['RM 1,300.00']);
        expect([...seen.total]).toEqual([total('RM 1,245.00')]);
        await goToPlace('Activity');
        await screen.findByRole('region', { name: 'Results' });
        await pause(100);
        expect(screen.queryByText(/Due: Rent/)).toBeNull();
      } finally {
        resend.release();
        observer.disconnect();
      }
    },
  );

  test("on a phone, Back closes the Repeat picker over a transaction's sheet, then the sheet", async () => {
    onTheSixth();
    const server = withAccounts([]);
    server.transactions.push({
      id: 'a'.repeat(16),
      kind: 'expense',
      accountId: BANK,
      toAccountId: null,
      amountCents: 120_000,
      categoryId: BILLS,
      payee: 'Rent',
      note: null,
      date: '2026-11-01',
      createdAt: 1,
    });
    renderApp(server, `/?account=${BANK}`, { size: 'phone' });
    const user = userEvent.setup();
    await user.click(await entryOnPage('Rent, Bills, −RM 1,200.00', 'phone'));
    const sheet = within(await screen.findByRole('dialog', { name: 'Edit transaction' }));
    if (sheet.getByRole('button', { name: 'More' }).getAttribute('aria-expanded') !== 'true') {
      await user.click(sheet.getByRole('button', { name: 'More' }));
    }
    await user.click(sheet.getByLabelText('Repeat'));
    await screen.findByRole('dialog', { name: 'Repeat' });
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Repeat' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Edit transaction' })).toBeTruthy();
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Edit transaction' })).toBeNull(),
    );
    expect(server.recurring).toEqual([]);
  });

  test.each(SIZES)(
    "sets one up from a transaction's sheet, monthly on its day, next due the month after (%s)",
    async (size) => {
      onTheSixth();
      const server = withAccounts([]);
      server.transactions.push({
        id: 'a'.repeat(16),
        kind: 'expense',
        accountId: BANK,
        toAccountId: null,
        amountCents: 120_000,
        categoryId: BILLS,
        payee: 'Rent',
        note: null,
        date: '2026-11-01',
        createdAt: 1,
      });
      renderApp(server, `/?account=${BANK}`, { size });
      const user = userEvent.setup();
      await user.click(await entryOnPage('Rent, Bills, −RM 1,200.00', size));
      const sheet = within(await screen.findByRole('dialog', { name: 'Edit transaction' }));
      if (sheet.getByRole('button', { name: 'More' }).getAttribute('aria-expanded') !== 'true') {
        await user.click(sheet.getByRole('button', { name: 'More' }));
      }
      await pick(user, sheet.getByLabelText('Repeat'), 'Monthly');
      await user.click(sheet.getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(server.recurring).toEqual([
          expect.objectContaining({
            kind: 'expense',
            accountId: BANK,
            toAccountId: null,
            amountCents: 120_000,
            categoryId: BILLS,
            payee: 'Rent',
            schedule: 'monthly',
            day: 1,
            startDate: '2026-11-01',
            nextDue: '2026-12-01',
            archived: false,
          }),
        ]),
      );
      // The transaction itself stays one
      expect(server.transactions).toHaveLength(1);
      await reloadApp(server, '/?overview', { size });
      // RM 3,000 less RM 1,200 less RM 500 owed; the next Rent is in December
      await waitFor(() => expect(expected()).toBe(total('RM 1,300.00')));
      await notDueOnActivity();
    },
  );

  test.each(SIZES)('sets one up weekly on the day of the week it was on (%s)', async (size) => {
    onTheSixth();
    const server = withAccounts([]);
    // Wednesday 4 November
    server.transactions.push({
      id: 'a'.repeat(16),
      kind: 'expense',
      accountId: BANK,
      toAccountId: null,
      amountCents: 1_000,
      categoryId: BILLS,
      payee: 'Gym',
      note: null,
      date: '2026-11-04',
      createdAt: 1,
    });
    renderApp(server, `/?account=${BANK}`, { size });
    const user = userEvent.setup();
    await user.click(await entryOnPage('Gym, Bills, −RM 10.00', size));
    const sheet = within(await screen.findByRole('dialog', { name: 'Edit transaction' }));
    if (sheet.getByRole('button', { name: 'More' }).getAttribute('aria-expanded') !== 'true') {
      await user.click(sheet.getByRole('button', { name: 'More' }));
    }
    await pick(user, sheet.getByLabelText('Repeat'), 'Weekly');
    await user.click(sheet.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(server.recurring).toEqual([
        expect.objectContaining({
          schedule: 'weekly',
          day: 3,
          startDate: '2026-11-04',
          nextDue: '2026-11-11',
        }),
      ]),
    );
    await reloadApp(server, '/?overview', { size });
    // RM 2,990 less RM 500 owed, less the 11th, 18th and 25th
    await waitFor(() => expect(expected()).toBe(total('RM 2,460.00')));
  });

  test.each(SIZES)(
    'changes or stops one on Scheduled, with Undo, and the total follows (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([NETFLIX(), SALARY_IN()]);
      renderApp(server, '/?overview', { size });
      const user = userEvent.setup();
      // RM 2,500 less RM 55 plus RM 5,000
      await waitFor(() => expect(expected()).toBe(total('RM 7,445.00')));
      let sheet = await openOnScheduled(user, 'Expenses', 'Netflix');
      await user.click(sheet.getByRole('button', { name: 'Stop scheduling Netflix' }));
      await waitFor(() =>
        expect(server.recurring.find((r) => r.payee === 'Netflix')?.archived).toBe(true),
      );
      await goToPlace('Overview');
      await waitFor(() => expect(expected()).toBe(total('RM 7,500.00')));
      await user.click(await screen.findByRole('button', { name: 'Undo' }));
      await waitFor(() =>
        expect(server.recurring.find((r) => r.payee === 'Netflix')?.archived).toBe(false),
      );
      await waitFor(() => expect(expected()).toBe(total('RM 7,445.00')));

      // Income is titled by its category on Scheduled
      sheet = await openOnScheduled(user, 'Income', 'Salary');
      const amount = sheet.getByRole('textbox', { name: 'Amount' });
      await user.clear(amount);
      await user.type(amount, '5500');
      await user.click(sheet.getByRole('button', { name: 'Save' }));
      await waitFor(() =>
        expect(server.recurring.find((r) => r.payee === 'Salary')?.amountCents).toBe(550_000),
      );
      await goToPlace('Overview');
      await waitFor(() => expect(expected()).toBe(total('RM 7,945.00')));
    },
  );
});

describe('repeating items: edges, refusals and the order of answers', () => {
  test.each(SIZES)('a total of exactly RM 0.00 is not said to be below zero (%s)', async (size) => {
    onTheSixth();
    // RM 1,000 less RM 500 owed, less a RM 500 bill on the 20th
    const server = withAccounts(
      [repeating('Rent', { amountCents: 50_000, day: 20, nextDue: '2026-11-20' })],
      100_000,
    );
    renderApp(server, '/?overview', { size });
    await waitFor(() => expect(expected()).toBe(total('RM 0.00')));
    expect(screen.queryByText(/below zero/)).toBeNull();
  });

  test.each(SIZES)(
    "uses the person's own day: at 00:30 on the 7th in Kuala Lumpur, the 7th's item is due (%s)",
    async (size) => {
      // Still the 6th in UTC (16:30)
      clockAt(new Date(2026, 10, 7, 0, 30, 0));
      const server = withAccounts([
        repeating('Phone', { amountCents: 8_000, day: 7, nextDue: '2026-11-07' }),
      ]);
      renderApp(server, '/?overview', { size });
      const user = userEvent.setup();
      // RM 2,500 less the RM 80 still to pay
      await waitFor(() => expect(expected()).toBe(total('RM 2,420.00')));
      await goToPlace('Activity');
      const row = await dueRow('Due: Phone RM 80.00 from Maybank');
      await user.click(row.getByRole('button', { name: 'Log it' }));
      await waitFor(() => expect(server.transactions).toHaveLength(1));
      expect(server.transactions[0].date).toBe('2026-11-07');
      await waitFor(() => expect(nextDueOn(server, 'Phone')).toBe('2026-12-07'));
      await goToPlace('Overview');
      await waitFor(() => expect(expected()).toBe(total('RM 2,420.00')));
    },
  );

  test.each(SIZES)(
    "at 23:30 on 30 November, the month ends tonight: the 30th counts, the 1st doesn't (%s)",
    async (size) => {
      clockAt(new Date(2026, 10, 30, 23, 30, 0));
      const server = withAccounts([
        repeating('Loan', { amountCents: 20_000, day: 30, nextDue: '2026-11-30' }),
        repeating('Insurance', { amountCents: 20_000, day: 1, nextDue: '2026-12-01' }),
      ]);
      renderApp(server, '/', { size });
      expect(await screen.findByText('Due: Loan RM 200.00 from Maybank')).toBeTruthy();
      expect(screen.queryByText(/Due: Insurance/)).toBeNull();
      await goToPlace('Overview');
      await waitFor(() => expect(expected()).toBe(total('RM 2,300.00')));
    },
  );

  test.each(SIZES)(
    'stopping the only scheduled item leaves nothing scheduled, and Undo brings it back (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([NETFLIX()]);
      renderApp(server, '/?overview', { size });
      const user = userEvent.setup();
      await waitFor(() => expect(expected()).toBe(total('RM 2,445.00')));
      const sheet = await openOnScheduled(user, 'Expenses', 'Netflix');
      await user.click(sheet.getByRole('button', { name: 'Stop scheduling Netflix' }));
      // Scheduled says nothing is (its old total went away; D8 rebuilt it)
      expect(await screen.findByRole('heading', { name: 'Nothing scheduled' })).toBeTruthy();
      await waitFor(() => expect(server.recurring[0].archived).toBe(true));
      await user.click(await screen.findByRole('button', { name: 'Undo' }));
      expect(await screen.findByRole('region', { name: 'Expenses' })).toBeTruthy();
      await waitFor(() => expect(server.recurring[0].archived).toBe(false));
      await goToPlace('Overview');
      await waitFor(() => expect(expected()).toBe(total('RM 2,445.00')));
    },
  );

  test.each(SIZES)(
    'Log it refused because another device skipped it first: put back, said why, nothing saved (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([RENT(), NETFLIX()]);
      renderApp(server, '/?overview', { size });
      const user = userEvent.setup();
      await waitFor(() => expect(balances()).toBe('RM 2,500.00'));
      await goToPlace('Activity');
      const row = await dueRow('Due: Rent RM 1,200.00 from Maybank');
      // Skipped on another device; this one still shows it due
      server.recurring.find((r) => r.payee === 'Rent')!.nextDue = '2026-12-01';
      await user.click(row.getByRole('button', { name: 'Log it' }));
      expect(await screen.findByText('That was logged or skipped already')).toBeTruthy();
      await pause(100);
      expect(server.transactions).toEqual([]);
      expect(nextDueOn(server, 'Rent')).toBe('2026-12-01');
      // What the server has: nothing paid, and Rent no longer due
      await waitFor(() => expect(screen.queryByText(/Due: Rent/)).toBeNull());
      await goToPlace('Overview');
      await waitFor(() => expect(balances()).toBe('RM 2,500.00'));
      // RM 2,500 less Netflix RM 55; Rent was skipped
      await waitFor(() => expect(expected()).toBe(total('RM 2,445.00')));
    },
  );

  test.each(SIZES)('two quick taps on Log it record it once (%s)', async (size) => {
    onTheSixth();
    const server = withAccounts([RENT()]);
    renderApp(server, '/', { size });
    const user = userEvent.setup();
    const row = await dueRow('Due: Rent RM 1,200.00 from Maybank');
    await user.dblClick(row.getByRole('button', { name: 'Log it' }));
    await waitFor(() => expect(nextDueOn(server, 'Rent')).toBe('2026-12-01'));
    await pause(200);
    expect(server.transactions).toHaveLength(1);
    await goToPlace('Overview');
    await waitFor(() => expect(balances()).toBe('RM 1,300.00'));
  });

  test.each(SIZES)(
    'Log it offline shows at once and is saved once back online (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([RENT(), NETFLIX()]);
      renderApp(server, '/?overview', { size });
      const user = userEvent.setup();
      await waitFor(() => expect(expected()).toBe(total('RM 1,245.00')));
      await goToPlace('Activity');
      const row = await dueRow('Due: Rent RM 1,200.00 from Maybank');
      const backOnline = goOffline(server);
      await user.click(row.getByRole('button', { name: 'Log it' }));
      expect(screen.queryByText(/Due: Rent/)).toBeNull();
      await goToPlace('Overview');
      await waitFor(() => expect(balances()).toBe('RM 1,300.00'));
      expect(expected()).toBe(total('RM 1,245.00'));
      await pause(100);
      expect(server.transactions).toEqual([]);
      backOnline();
      await waitFor(() => expect(server.transactions).toHaveLength(1), { timeout: 8000 });
      await waitFor(async () => expect(await keptForRyan()).toEqual([]), { timeout: 8000 });
      expect(nextDueOn(server, 'Rent')).toBe('2026-12-01');
      expect(balances()).toBe('RM 1,300.00');
    },
  );

  /**
   * Opens Rent (RM 1,200 on Maybank, on `date`) on Maybank's page and sets it repeating
   * `schedule` from its sheet, as the person would
   */
  async function repeatRentFrom(
    server: FakeServer,
    date: string,
    schedule: 'Monthly' | 'Weekly',
    size: (typeof SIZES)[number],
  ) {
    server.transactions.push({
      id: 'a'.repeat(16),
      kind: 'expense',
      accountId: BANK,
      toAccountId: null,
      amountCents: 120_000,
      categoryId: BILLS,
      payee: 'Rent',
      note: null,
      date,
      createdAt: 1,
    });
    renderApp(server, `/?account=${BANK}`, { size });
    const user = userEvent.setup();
    await user.click(await entryOnPage('Rent, Bills, −RM 1,200.00', size));
    const sheet = within(await screen.findByRole('dialog', { name: 'Edit transaction' }));
    if (sheet.getByRole('button', { name: 'More' }).getAttribute('aria-expanded') !== 'true') {
      await user.click(sheet.getByRole('button', { name: 'More' }));
    }
    await pick(user, sheet.getByLabelText('Repeat'), schedule);
    await user.click(sheet.getByRole('button', { name: 'Save' }));
    return user;
  }

  test.each(SIZES)(
    'set up from an old transaction, it starts from the next one after today: nothing missed is due (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([]);
      await repeatRentFrom(server, '2026-08-15', 'Monthly', size);
      await waitFor(() =>
        expect(server.recurring).toEqual([
          expect.objectContaining({
            schedule: 'monthly',
            day: 15,
            startDate: '2026-08-15',
            nextDue: '2026-11-15',
          }),
        ]),
      );
      await reloadApp(server, '/?overview', { size });
      // RM 3,000 less the RM 1,200 paid in August, less RM 500 owed, less Rent on the 15th
      await waitFor(() => expect(expected()).toBe(total('RM 100.00')));
      await notDueOnActivity();
      // Nothing was recorded for the months since
      expect(server.transactions.map((t) => t.date)).toEqual(['2026-08-15']);
    },
  );

  test.each(SIZES)(
    'shows the first due date after today at once, before the server has it (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([]);
      const held = holdNext(server, 'POST', '/api/changes');
      onTestFinished(() => held.release());
      await repeatRentFrom(server, '2026-08-15', 'Monthly', size);
      // Home shows the total with what's due
      await goToPlace('Overview');
      // RM 3,000 less the RM 1,200 paid in August, less RM 500 owed, less Rent on the 15th
      await waitFor(() => expect(expected()).toBe(total('RM 100.00')));
      await notDueOnActivity();
      held.release();
      await waitFor(() => expect(nextDueOn(server, 'Rent')).toBe('2026-11-15'));
      await pause(100);
      expect(screen.queryByText(/Due: Rent/)).toBeNull();
    },
  );

  test.each(SIZES)(
    'set up weekly from an old transaction, it starts from the next of its weekday after today (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([]);
      // Wednesday 7 October; the next Wednesday after Friday the 6th is the 11th
      await repeatRentFrom(server, '2026-10-07', 'Weekly', size);
      await waitFor(() =>
        expect(server.recurring).toEqual([
          expect.objectContaining({
            schedule: 'weekly',
            day: 3,
            startDate: '2026-10-07',
            nextDue: '2026-11-11',
          }),
        ]),
      );
      await reloadApp(server, '/?overview', { size });
      await waitFor(() => expect(expected()).not.toBeNull());
      await notDueOnActivity();
    },
  );

  test.each(SIZES)(
    'set up from an old transaction on the day of the month it is today, it starts next month (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([]);
      // The 6th, as today is: today's isn't due, the first is 6 December
      await repeatRentFrom(server, '2026-10-06', 'Monthly', size);
      await waitFor(() =>
        expect(server.recurring).toEqual([
          expect.objectContaining({
            schedule: 'monthly',
            day: 6,
            startDate: '2026-10-06',
            nextDue: '2026-12-06',
          }),
        ]),
      );
      await reloadApp(server, '/?overview', { size });
      // RM 3,000 less the RM 1,200 paid in October, less RM 500 owed: nothing more this month
      await waitFor(() => expect(expected()).toBe(total('RM 1,300.00')));
      await notDueOnActivity();
    },
  );

  test.each(SIZES)(
    'one set up before still asks about each occurrence it missed (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([
        repeating('Rent', {
          amountCents: 120_000,
          day: 15,
          startDate: '2026-08-15',
          nextDue: '2026-09-15',
        }),
      ]);
      renderApp(server, '/', { size });
      const user = userEvent.setup();
      let row = await dueRow('Due: Rent RM 1,200.00 from Maybank');
      await user.click(row.getByRole('button', { name: 'Log it' }));
      await waitFor(() => expect(nextDueOn(server, 'Rent')).toBe('2026-10-15'));
      row = await dueRow('Due: Rent RM 1,200.00 from Maybank');
      await user.click(row.getByRole('button', { name: 'Skip' }));
      await waitFor(() => expect(nextDueOn(server, 'Rent')).toBe('2026-11-15'));
      // 15 November isn't due yet
      await waitFor(() => expect(screen.queryByText(/Due: Rent/)).toBeNull());
      expect(server.transactions.map((t) => t.date)).toEqual(['2026-09-15']);
    },
  );

  /** The person is in `zone` for this test; set before its clock is built */
  function inZone(zone: string) {
    const before = process.env.TZ;
    process.env.TZ = zone;
    onTestFinished(() => {
      process.env.TZ = before;
    });
  }

  test.each(SIZES)(
    "counts after the person's own day, not UTC's: past midnight in Kuala Lumpur (%s)",
    async (size) => {
      inZone('Asia/Kuala_Lumpur');
      // Saturday 7 November, 1 a.m. there; still the 6th in UTC
      clockAt(new Date(2026, 10, 7, 1, 0, 0));
      const server = withAccounts([]);
      await repeatRentFrom(server, '2026-10-07', 'Monthly', size);
      // After the 7th: 7 December (after UTC's 6th it would be 7 November)
      await waitFor(() =>
        expect(server.recurring).toEqual([
          expect.objectContaining({ day: 7, startDate: '2026-10-07', nextDue: '2026-12-07' }),
        ]),
      );
    },
  );

  test.each(SIZES)(
    "counts after the person's own day, not UTC's: an evening in Los Angeles (%s)",
    async (size) => {
      inZone('America/Los_Angeles');
      // Friday 6 November, 8 p.m. there; already the 7th in UTC
      clockAt(new Date(2026, 10, 6, 20, 0, 0));
      const server = withAccounts([]);
      await repeatRentFrom(server, '2026-10-07', 'Monthly', size);
      // After the 6th: 7 November (after UTC's 7th it would be 7 December)
      await waitFor(() =>
        expect(server.recurring).toEqual([
          expect.objectContaining({ day: 7, startDate: '2026-10-07', nextDue: '2026-11-07' }),
        ]),
      );
    },
  );

  test.each(SIZES)(
    'set up offline, it keeps the first due date it had when set up, saved once back (%s)',
    async (size) => {
      onTheSixth();
      const server = withAccounts([]);
      server.transactions.push({
        id: 'a'.repeat(16),
        kind: 'expense',
        accountId: BANK,
        toAccountId: null,
        amountCents: 120_000,
        categoryId: BILLS,
        payee: 'Rent',
        note: null,
        date: '2026-08-15',
        createdAt: 1,
      });
      renderApp(server, `/?account=${BANK}`, { size });
      const user = userEvent.setup();
      await user.click(await entryOnPage('Rent, Bills, −RM 1,200.00', size));
      const sheet = within(await screen.findByRole('dialog', { name: 'Edit transaction' }));
      if (sheet.getByRole('button', { name: 'More' }).getAttribute('aria-expanded') !== 'true') {
        await user.click(sheet.getByRole('button', { name: 'More' }));
      }
      const backOnline = goOffline(server);
      await pick(user, sheet.getByLabelText('Repeat'), 'Monthly');
      await user.click(sheet.getByRole('button', { name: 'Save' }));
      await pause(100);
      expect(server.recurring).toEqual([]);
      // Back online on the 20th: the 15th it was set up with has passed, and is due
      vi.setSystemTime(new Date(2026, 10, 20, 10, 0, 0));
      backOnline();
      await waitFor(() => expect(nextDueOn(server, 'Rent')).toBe('2026-11-15'), { timeout: 8000 });
      expect(server.recurring).toEqual([
        expect.objectContaining({ day: 15, startDate: '2026-08-15', nextDue: '2026-11-15' }),
      ]);
    },
  );

  test.each(SIZES)('sets one up while adding a transaction too (%s)', async (size) => {
    onTheSixth();
    const server = withAccounts([]);
    renderApp(server, '/?overview', { size });
    const user = userEvent.setup();
    await addEntry('80', async (form) => {
      await user.click(form.getByRole('button', { name: /^From / }));
      await user.click(await screen.findByRole('radio', { name: /^Maybank/ }));
      await typePayee(form, 'Phone');
      await pickRepeat(form, 'Monthly');
    });
    await waitFor(() => expect(server.transactions).toHaveLength(1));
    expect(server.transactions[0]).toMatchObject({
      amountCents: 8_000,
      date: TODAY,
      payee: 'Phone',
    });
    await waitFor(() =>
      expect(server.recurring).toEqual([
        expect.objectContaining({
          kind: 'expense',
          accountId: BANK,
          amountCents: 8_000,
          payee: 'Phone',
          schedule: 'monthly',
          day: 6,
          startDate: TODAY,
          nextDue: '2026-12-06',
        }),
      ]),
    );
  });
});
