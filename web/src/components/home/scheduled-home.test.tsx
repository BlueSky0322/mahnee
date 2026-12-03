// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterAll, describe, expect, onTestFinished, test, vi } from 'vitest';
import type { Recurring, Transaction } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import type { FakeServer } from '../../testing/app';
import { fakeServer, renderApp, setupAppTests } from '../../testing/app';

// Scheduled and Overview (digest 3.1, 4.6; owner decisions D8 and D19). Entries are added on
// their day by the server; what needs the person is on Activity, over the month's entries.
// Overview lists none of what Scheduled added. Log it and Skip are only for items that ask
// first (overdue when the change shipped, or when they were saved); every other item is
// left for the server to add. Every figure and name here is this file's own.

// Where the person is: Malaysia, eight hours ahead of UTC. The clock reads 00:30 on Tuesday
// 10 November there, still the 9th in UTC.
const TZ_BEFORE = process.env.TZ;
process.env.TZ = 'Asia/Kuala_Lumpur';
afterAll(() => {
  process.env.TZ = TZ_BEFORE;
});

setupAppTests();

const SIZES = ['desktop', 'phone'] as const;
/** Coming up is on a computer's Home only */
const BANK = 'b'.repeat(16);
const id = (name: string) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id;
const [BILLS, FUN] = [id('Bills'), id('Fun')];

function tenthJustAfterMidnight() {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 10, 0, 30, 0));
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

let made = 0;
const scheduled = (payee: string, more: Partial<Recurring>): Recurring => ({
  id: (++made).toString(16).padStart(16, '9'),
  kind: 'expense',
  accountId: BANK,
  toAccountId: null,
  amountCents: 1_000,
  categoryId: BILLS,
  payee,
  schedule: 'monthly',
  day: 1,
  startDate: '2026-10-01',
  nextDue: '2026-12-01',
  archived: false,
  amountVaries: false,
  askFirst: false,
  ...more,
});

const RENT = scheduled('Rent', { amountCents: 135_000, day: 1, nextDue: '2026-12-01' });
const STREAMING = scheduled('Streaming', {
  categoryId: FUN,
  amountCents: 3_990,
  day: 3,
  nextDue: '2026-12-03',
});
const WATER = scheduled('Water', {
  amountCents: 3_015,
  day: 5,
  nextDue: '2026-12-05',
  amountVaries: true,
});
const POWER = scheduled('Power', {
  amountCents: 21_040,
  day: 20,
  nextDue: '2026-11-20',
  amountVaries: true,
});

let seeded = 0;
function added(server: FakeServer, r: Recurring, date: string, toCheck = false) {
  seeded++;
  const t: Transaction = {
    id: seeded.toString(16).padStart(16, '0'),
    kind: r.kind,
    accountId: r.accountId,
    toAccountId: r.toAccountId,
    amountCents: r.amountCents,
    categoryId: r.categoryId,
    payee: r.payee,
    note: null,
    date,
    createdAt: seeded,
    scheduled: { recurringId: r.id, due: date, toCheck },
  };
  server.transactions.push(t);
  return t;
}

/**
 * Maybank with RM 5,000; Rent (Nov 1), Streaming (Nov 3) and Water (Nov 5, its amount to
 * check) added from Scheduled this month; Power, whose amount changes, next on Nov 20
 */
function withScheduled(recurring: Recurring[] = [RENT, STREAMING, WATER, POWER]) {
  const server = fakeServer();
  server.accounts.push({
    id: BANK,
    name: 'Maybank',
    kind: 'bank',
    currency: 'MYR',
    openingCents: 500_000,
    position: 0,
    archived: false,
  });
  server.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  server.recurring = recurring.map((r) => ({ ...r }));
  if (recurring.includes(RENT)) added(server, RENT, '2026-11-01');
  if (recurring.includes(STREAMING)) added(server, STREAMING, '2026-11-03');
  if (recurring.includes(WATER)) added(server, WATER, '2026-11-05', true);
  return server;
}

describe('what Scheduled added', () => {
  test.each(SIZES)(
    'Overview lists none of it: the entries to check are in Activity (%s)',
    async (size) => {
      tenthJustAfterMidnight();
      renderApp(withScheduled(), '/?overview', { size });
      expect(
        await screen.findByRole('region', { name: 'Day by day' }, { timeout: 3000 }),
      ).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Coming up' })).toBeNull();
      expect(screen.queryByText(/amount to check/)).toBeNull();
      expect(screen.queryByText(/Added this month/)).toBeNull();
    },
  );
});

describe('Log it and Skip are for the items that ask first (D19)', () => {
  test.each(SIZES)(
    'an overdue item that asks first is asked about; one that does not is left to Scheduled (%s)',
    async (size) => {
      tenthJustAfterMidnight();
      const server = withScheduled([
        scheduled('Insurance', {
          amountCents: 9_900,
          day: 1,
          nextDue: '2026-11-01',
          askFirst: true,
        }),
        // Due last night and not added yet: the server adds it, nothing to ask
        scheduled('Phone', { amountCents: 6_000, day: 9, nextDue: '2026-11-09' }),
      ]);
      renderApp(server, '/', { size });
      const due = await screen.findByRole('group', {
        name: 'Due: Insurance RM 99.00 from Maybank',
      });
      expect(within(due).getByRole('button', { name: 'Log it' })).toBeTruthy();
      expect(within(due).getByRole('button', { name: 'Skip' })).toBeTruthy();
      expect(screen.queryByText(/^Due: Phone/)).toBeNull();
    },
  );
});
