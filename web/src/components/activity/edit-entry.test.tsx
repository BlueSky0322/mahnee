// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Transaction } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import type { FakeServer } from '../../testing/app';
import { fakeServer, renderApp, setupAppTests } from '../../testing/app';

// Changing an entry picks its category the way Add does: on a phone, Add's own lists in a
// sheet over the entry (the categories on the left, what the one tapped holds on the right),
// which Back closes first; on a computer, Add's search with its list under the field. Repeat
// makes a scheduled item from the entry, the entry counting as the first; an entry Scheduled
// added says so instead. Every figure and name here is this file's own.

setupAppTests();

beforeEach(() => {
  // Tuesday 10 November 2026, mid-morning, in the device's own time
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 10, 10, 0, 0));
  return () => vi.useRealTimers();
});

const CASH = 'a'.repeat(16);
const COFFEE = 'e'.repeat(16);
const HANA = '1'.padStart(16, '0');
const BILL = '2'.padStart(16, '0');
const ITEM = 'f'.repeat(16);
const id = (name: string) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id;

function entry(t: Partial<Transaction> & Pick<Transaction, 'id'>): Transaction {
  return {
    kind: 'expense',
    accountId: CASH,
    toAccountId: null,
    amountCents: 6_340,
    categoryId: id('Food'),
    payee: null,
    note: null,
    date: '2026-11-06',
    createdAt: 1,
    ...t,
  };
}

/** Cash; Coffee under Food; "Restoran Hana" on Nov 6 in Food, and a bill Scheduled added */
function withEntries(): FakeServer {
  const server = fakeServer();
  server.accounts.push({
    id: CASH,
    name: 'Cash',
    kind: 'cash',
    currency: 'MYR',
    openingCents: 100_000,
    position: 0,
    archived: false,
  });
  server.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  server.categories.push({
    id: COFFEE,
    name: 'Coffee',
    kind: 'expense',
    parentId: id('Food'),
    position: 0,
    archived: false,
  });
  server.recurring.push({
    id: ITEM,
    kind: 'expense',
    accountId: CASH,
    toAccountId: null,
    amountCents: 18_900,
    categoryId: id('Bills'),
    payee: 'TNB',
    schedule: 'monthly',
    day: 2,
    startDate: '2026-10-02',
    nextDue: '2026-12-02',
    archived: false,
  });
  server.transactions.push(
    entry({ id: HANA, payee: 'Restoran Hana' }),
    entry({
      id: BILL,
      amountCents: 18_900,
      categoryId: id('Bills'),
      payee: 'TNB',
      date: '2026-11-02',
      createdAt: 0,
      scheduled: { recurringId: ITEM, due: '2026-11-02', toCheck: false },
    }),
  );
  return server;
}

type User = ReturnType<typeof userEvent.setup>;

async function openEntry(server: FakeServer, size: 'phone' | 'desktop', payee: string) {
  renderApp(server, '/?activity', { size });
  await screen.findByRole('region', { name: 'Results' });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  if (size === 'phone') {
    await user.click(await screen.findByRole('button', { name: new RegExp(`^${payee}, `) }));
    return { user, form: within(await screen.findByRole('dialog', { name: payee })) };
  }
  await user.click(await screen.findByRole('cell', { name: payee }));
  return {
    user,
    form: within(await screen.findByRole('complementary', { name: new RegExp(`^${payee}, `) })),
  };
}

const categoryOf = (server: FakeServer, entryId: string) =>
  server.transactions.find((t) => t.id === entryId)?.categoryId;

/** Add's category sheet over a phone's entry */
async function phoneLists(user: User, form: ReturnType<typeof within>) {
  await user.click(form.getByRole('combobox', { name: /^Category/ }));
  return within(await screen.findByRole('dialog', { name: 'Category' }));
}

describe('a phone’s category, as Add picks it', () => {
  test('one tap picks a category with nothing under it, and Save keeps it', async () => {
    const server = withEntries();
    const { user, form } = await openEntry(server, 'phone', 'Restoran Hana');
    const lists = await phoneLists(user, form);
    expect(lists.getByRole('tablist', { name: 'Categories' })).toBeTruthy();
    await user.click(lists.getByRole('tab', { name: 'Groceries' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull());
    expect(form.getByRole('combobox', { name: /^Category/ }).textContent).toContain('Groceries');
    await user.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(categoryOf(server, HANA)).toBe(id('Groceries')));
  });

  test('a subcategory from the right, or its category with a second tap', async () => {
    const server = withEntries();
    const { user, form } = await openEntry(server, 'phone', 'Restoran Hana');
    // Food holds Coffee, and is the one chosen, so it opens showing it
    let lists = await phoneLists(user, form);
    await user.click(
      within(lists.getByRole('tabpanel', { name: 'Food' })).getByRole('button', {
        name: 'Coffee',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull());
    expect(form.getByRole('combobox', { name: /^Category/ }).textContent).toContain(
      'Food › Coffee',
    );
    lists = await phoneLists(user, form);
    await user.click(lists.getByRole('tab', { name: 'Food' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull());
    expect(form.getByRole('combobox', { name: /^Category/ }).textContent).toContain('Food');
    expect(form.getByRole('combobox', { name: /^Category/ }).textContent).not.toContain('Coffee');
  });

  test('Back closes the lists only, keeping the entry open and as it was', async () => {
    const server = withEntries();
    const { user, form } = await openEntry(server, 'phone', 'Restoran Hana');
    await phoneLists(user, form);
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Restoran Hana' })).toBeTruthy();
    expect(form.getByRole('combobox', { name: /^Category/ }).textContent).toContain('Food');
  });

  test('a category made in the lists is saved at once and chosen', async () => {
    const server = withEntries();
    const { user, form } = await openEntry(server, 'phone', 'Restoran Hana');
    const lists = await phoneLists(user, form);
    await user.click(lists.getByRole('button', { name: 'New category' }));
    await user.type(lists.getByRole('textbox', { name: 'Name' }), 'Hawker{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull());
    expect(form.getByRole('combobox', { name: /^Category/ }).textContent).toContain('Hawker');
    // Listed before the entry is saved
    await waitFor(() => expect(server.categories.some((c) => c.name === 'Hawker')).toBe(true));
    await user.click(form.getByRole('button', { name: 'Save' }));
    const made = server.categories.find((c) => c.name === 'Hawker')!;
    await waitFor(() => expect(categoryOf(server, HANA)).toBe(made.id));
  });
});

describe('a computer’s category, as Add picks it', () => {
  test('typed into its search, Enter takes the one marked', async () => {
    const server = withEntries();
    const { user, form } = await openEntry(server, 'desktop', 'Restoran Hana');
    await user.click(form.getByRole('combobox', { name: /^Category/ }));
    await user.keyboard('cof');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(form.getByRole('combobox', { name: /^Category/ }).textContent).toContain(
        'Food › Coffee',
      ),
    );
    await user.click(form.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(categoryOf(server, HANA)).toBe(COFFEE));
  });
});

describe('Repeat from an entry', () => {
  test.each(['phone', 'desktop'] as const)(
    'makes one scheduled item, the entry its first, and adds no entry (%s)',
    async (size) => {
      const server = withEntries();
      const { user, form } = await openEntry(server, size, 'Restoran Hana');
      await user.click(form.getByRole('combobox', { name: /^Repeat/ }));
      await user.click(await screen.findByRole('option', { name: 'Monthly' }));
      await user.click(form.getByRole('button', { name: /^Save/ }));
      await waitFor(() => expect(server.recurring).toHaveLength(2));
      expect(server.recurring.find((r) => r.id !== ITEM)).toMatchObject({
        kind: 'expense',
        accountId: CASH,
        categoryId: id('Food'),
        payee: 'Restoran Hana',
        amountCents: 6_340,
        schedule: 'monthly',
        day: 6,
        startDate: '2026-11-06',
        // The next after today (Nov 10), Nov 6 itself being this entry
        nextDue: '2026-12-06',
      });
      expect(server.transactions).toHaveLength(2);
    },
  );

  test('an entry Scheduled added says so, with no Repeat of its own', async () => {
    const server = withEntries();
    const { form } = await openEntry(server, 'phone', 'TNB');
    expect(form.queryByRole('combobox', { name: /^Repeat/ })).toBeNull();
    expect(form.getByText(/Added by a scheduled item/)).toBeTruthy();
    expect(form.getByRole('button', { name: 'See it in Scheduled' })).toBeTruthy();
  });
});
