// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Category, ChangesBody, LedgerChange } from '@shared/api';
import { DEFAULT_CATEGORIES, MAX_CATEGORIES, MAX_SUBCATEGORIES } from '@shared/categories';
import type { FakeServer, Within } from '../../testing/app';
import { addButton, fakeServer, renderApp, setupAppTests } from '../../testing/app';

// A phone's For sheet: every top-level category of the entry's kind as tiles, recent
// subcategories in a short row above them; a category with subcategories opens inside the
// sheet (Use it, its subcategories, New subcategory), and Back goes up a level before it
// closes the sheet. Search narrows what's shown in place. A new category or subcategory is
// named in a full-width field, with every refusal said in full, and is saved with the entry.
// Tablets keep their list. The figures and names are made up.

setupAppTests();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 7, 19, 10, 0));
});
afterEach(() => vi.useRealTimers());

const WALLET = 'a'.repeat(16);
const idOf = (name: string) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id;
const TRANSPORT = idOf('Transport');
const LONG = 'Season parking at the office tower, B2';

let made = 0;
function sub(name: string, parentId = TRANSPORT, more: Partial<Category> = {}): Category {
  made++;
  return {
    id: made.toString(16).padStart(16, 'c'),
    name,
    kind: 'expense',
    parentId,
    position: made,
    archived: false,
    ...more,
  };
}

/** RM 70 in a Wallet; Transport holds Parking, Petrol and a long-named one */
function withWallet(): FakeServer {
  const server = fakeServer();
  server.accounts.push({
    id: WALLET,
    name: 'Wallet',
    kind: 'cash',
    currency: 'MYR',
    openingCents: 7_000,
    position: 0,
    archived: false,
  });
  server.categories = [
    ...DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    sub('Parking'),
    sub('Petrol'),
    sub(LONG),
  ];
  return server;
}

type User = ReturnType<typeof userEvent.setup>;

const sentPosts = (): LedgerChange[][] =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([path, init]) => path === '/api/changes' && init?.method === 'POST')
    .map(([, init]) => (JSON.parse(init!.body as string) as ChangesBody).changes);

async function openAdd(user: User, size: 'phone' | 'tablet' = 'phone', server = withWallet()) {
  renderApp(server, '/?accounts', { size });
  await user.click(await addButton());
  return within(await screen.findByRole('form', { name: 'Add a transaction' }));
}

/** Opens For's sheet from Add */
async function openFor(user: User, form: Within) {
  await user.click(form.getByRole('button', { name: /^For / }));
  return within(await screen.findByRole('dialog', { name: 'Category' }));
}

const tiles = (sheet: Within) =>
  within(sheet.getByRole('group', { name: 'All categories' }))
    .getAllByRole('button')
    .map((b) => b.getAttribute('aria-label') ?? b.textContent);

describe('a phone’s category sheet', () => {
  test('shows every top-level category of the kind at once, with how many each holds', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    expect(tiles(sheet)).toEqual([
      'Food',
      'Transport, 3 subcategories',
      'Groceries',
      'Bills',
      'Shopping',
      'Health',
      'Fun',
      'Other',
      'New category',
    ]);
    // The one chosen is marked
    expect(sheet.getByRole('button', { name: 'Food' }).getAttribute('aria-current')).toBe('true');
    // The search waits for a tap
    expect(document.activeElement).not.toBe(
      sheet.getByRole('searchbox', { name: 'Find or create a category' }),
    );

    await user.click(screen.getByRole('button', { name: 'Entry' }));
    await user.click(form.getByRole('radio', { name: 'Income' }));
    // Income's category is what it's From
    await user.click(form.getByRole('button', { name: /^From Salary/ }));
    const income = within(await screen.findByRole('dialog', { name: 'Category' }));
    expect(tiles(income)).toEqual(['Salary', 'Other income', 'New category']);
  });

  test('a category with subcategories opens in the sheet; Back goes up a level, then closes', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    expect(sheet.getByRole('heading', { name: 'Transport' })).toBeTruthy();
    const level = within(sheet.getByRole('group', { name: 'Transport' }));
    expect(level.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Use Transport',
      'Parking',
      'Petrol',
      LONG,
      'New subcategory',
    ]);

    act(() => window.history.back());
    await waitFor(() => expect(sheet.queryByRole('group', { name: 'Transport' })).toBeNull());
    expect(sheet.getByRole('group', { name: 'All categories' })).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Category' })).toBeTruthy();

    // The chevron goes up too
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    await user.click(sheet.getByRole('button', { name: 'Categories' }));
    expect(sheet.getByRole('group', { name: 'All categories' })).toBeTruthy();

    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull());
    expect(screen.getByRole('form', { name: 'Add a transaction' })).toBeTruthy();
  });

  test('picks a parent with Use, a subcategory by tapping it, and one with none at once', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    let sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    await user.click(sheet.getByRole('button', { name: 'Use Transport' }));
    expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull();
    expect(form.getByRole('button', { name: /^For Transport$/ })).toBeTruthy();

    sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    await user.click(sheet.getByRole('button', { name: 'Parking' }));
    expect(form.getByRole('button', { name: 'For Transport › Parking' })).toBeTruthy();

    sheet = await openFor(user, form);
    // Picked, it's marked where it is
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    expect(sheet.getByRole('button', { name: 'Parking' }).getAttribute('aria-current')).toBe(
      'true',
    );
    await user.click(sheet.getByRole('button', { name: 'Categories' }));
    await user.click(sheet.getByRole('button', { name: 'Fun' }));
    expect(form.getByRole('button', { name: 'For Fun' })).toBeTruthy();
  });

  test('a subcategory used lately is a tap away, in a short row over the tiles', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let form = await openAdd(user);
    let sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    await user.click(sheet.getByRole('button', { name: 'Petrol' }));
    await user.click(form.getByRole('button', { name: '1' }));
    await user.click(form.getByRole('button', { name: 'Save RM 1.00' }));
    await waitFor(() =>
      expect(screen.queryByRole('form', { name: 'Add a transaction' })).toBeNull(),
    );
    await user.click(await addButton());
    form = within(await screen.findByRole('form', { name: 'Add a transaction' }));
    await user.click(form.getByRole('radio', { name: 'Expense' }));
    sheet = await openFor(user, form);
    const recent = within(sheet.getByRole('group', { name: 'Recent' }));
    expect(recent.getAllByRole('button').map((b) => b.textContent)).toEqual(['Transport › Petrol']);
    await user.click(recent.getByRole('button', { name: 'Transport › Petrol' }));
    expect(form.getByRole('button', { name: 'For Transport › Petrol' })).toBeTruthy();
  });

  test('search narrows in place, the sheet as it was, and cleared goes back to browsing', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    const dialog = screen.getByRole('dialog', { name: 'Category' });
    const look = dialog.className;
    const search = sheet.getByRole('searchbox', { name: 'Find or create a category' });
    await user.type(search, 'park');
    expect(sheet.queryByRole('group', { name: 'All categories' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Category' })).toBe(dialog);
    expect(dialog.className).toBe(look);
    await user.clear(search);
    expect(sheet.getByRole('group', { name: 'All categories' })).toBeTruthy();
    await user.type(search, 'park');
    await user.click(sheet.getByRole('button', { name: /^Transport › Parking/ }));
    expect(form.getByRole('button', { name: 'For Transport › Parking' })).toBeTruthy();
  });

  test('a new subcategory: named in full, picked once added, and saved with the entry in one go', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const server = withWallet();
    const form = await openAdd(user, 'phone', server);
    const sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    expect(sheet.getByText('New subcategory in Transport')).toBeTruthy();
    const name = sheet.getByRole('textbox', { name: 'Name' });
    expect(name.getAttribute('maxlength')).toBe('40');
    expect(name.getAttribute('enterkeyhint')).toBe('done');
    expect(document.activeElement).toBe(name);
    const add = sheet.getByRole('button', { name: 'Add' });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    // 40 characters, every one kept
    const forty = 'Toll for the coastal highway, both ways!';
    await user.type(name, forty);
    expect(name).toHaveProperty('value', forty);
    expect(sheet.getByText('40 of 40')).toBeTruthy();

    // Back from the form goes back to the level, keeping nothing
    act(() => window.history.back());
    await waitFor(() => expect(sheet.queryByRole('textbox', { name: 'Name' })).toBeNull());
    expect(sheet.getByRole('group', { name: 'Transport' })).toBeTruthy();
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    await user.type(sheet.getByRole('textbox', { name: 'Name' }), `${forty}{Enter}`);

    expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull();
    expect(form.getByRole('button', { name: `For Transport › ${forty}` })).toBeTruthy();
    await user.click(form.getByRole('button', { name: '7' }));
    await user.click(form.getByRole('button', { name: 'Save RM 7.00' }));
    await waitFor(() => expect(server.transactions).toHaveLength(1));
    const posts = sentPosts();
    expect(posts).toHaveLength(1);
    expect(posts[0].map((c) => c.op)).toEqual(['addCategory', 'addTransaction']);
    const madeOne = server.categories.find((c) => c.name === forty);
    expect(madeOne).toMatchObject({ parentId: TRANSPORT, kind: 'expense' });
    expect(server.transactions[0].categoryId).toBe(madeOne!.id);
  });

  test('a new top-level category from the tiles, and Cancel', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'New category' }));
    expect(sheet.getByText('New expense category')).toBeTruthy();
    await user.type(sheet.getByRole('textbox', { name: 'Name' }), 'Pets');
    await user.click(sheet.getByRole('button', { name: 'Cancel' }));
    expect(sheet.getByRole('group', { name: 'All categories' })).toBeTruthy();
    await user.click(sheet.getByRole('button', { name: 'New category' }));
    expect(sheet.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', '');
    await user.type(sheet.getByRole('textbox', { name: 'Name' }), 'Pets');
    await user.click(sheet.getByRole('button', { name: 'Add' }));
    expect(form.getByRole('button', { name: 'For Pets' })).toBeTruthy();
  });

  test('says in full why a name or a place can’t be had, and adds nothing', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const server = withWallet();
    server.categories.push(sub('Ferry', TRANSPORT, { archived: true }));
    // Bills is full
    for (let i = 0; i < MAX_SUBCATEGORIES; i++)
      server.categories.push(sub(`Bill ${i}`, idOf('Bills')));
    const form = await openAdd(user, 'phone', server);
    const sheet = await openFor(user, form);

    await user.click(sheet.getByRole('button', { name: 'Bills, 50 subcategories' }));
    const full = sheet.getByRole('button', { name: /^New subcategory/ });
    expect(full.getAttribute('aria-disabled')).toBe('true');
    expect(full.textContent).toContain('Bills has 50 subcategories, the most it can have');
    await user.click(full);
    expect(sheet.queryByRole('textbox', { name: 'Name' })).toBeNull();
    await user.click(sheet.getByRole('button', { name: 'Categories' }));

    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    const name = sheet.getByRole('textbox', { name: 'Name' });
    await user.type(name, 'ferry');
    expect(sheet.getByRole('alert').textContent).toBe(
      'Ferry is archived. Bring it back in Categories to use it.',
    );
    expect(sheet.getByRole('button', { name: 'Add' }).getAttribute('aria-disabled')).toBe('true');
    await user.type(name, '{Enter}');
    expect(screen.getByRole('dialog', { name: 'Category' })).toBeTruthy();
    await user.clear(name);
    await user.type(name, 'petrol');
    expect(sheet.getByRole('alert').textContent).toBe('Transport › Petrol is already a category');
    await user.click(sheet.getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('dialog', { name: 'Category' })).toBeTruthy();
    expect(server.categories.filter((c) => c.name.toLowerCase() === 'petrol')).toHaveLength(1);
  });

  test('at the most categories there can be, New category and New subcategory say so', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const server = withWallet();
    while (server.categories.length < MAX_CATEGORIES) {
      server.categories.push(sub(`Spare ${server.categories.length}`, idOf('Other')));
    }
    const form = await openAdd(user, 'phone', server);
    const sheet = await openFor(user, form);
    const top = sheet.getByRole('button', { name: /^New category/ });
    expect(top.getAttribute('aria-disabled')).toBe('true');
    expect(top.textContent).toContain(
      `You can have up to ${MAX_CATEGORIES} categories, archived ones included`,
    );
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    expect(sheet.getByRole('button', { name: /^New subcategory/ }).textContent).toContain(
      `You can have up to ${MAX_CATEGORIES} categories`,
    );
  });

  test('a long name is shown whole wherever it is listed', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    expect(sheet.getByRole('button', { name: LONG }).textContent).toBe(LONG);
    await user.click(sheet.getByRole('button', { name: LONG }));
    expect(form.getByRole('button', { name: `For Transport › ${LONG}` })).toBeTruthy();
  });

  test('the payee’s category is still offered for a name typed in the search', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const server = withWallet();
    server.transactions.push({
      id: 'd'.repeat(16),
      kind: 'expense',
      accountId: WALLET,
      toAccountId: null,
      amountCents: 900,
      categoryId: idOf('Groceries'),
      payee: 'Kedai Runcit',
      note: null,
      date: '2026-08-02',
      createdAt: 1,
    });
    const form = await openAdd(user, 'phone', server);
    await user.click(form.getByRole('button', { name: 'Payee Optional' }));
    await user.click(await screen.findByRole('button', { name: 'Kedai Runcit' }));
    const sheet = await openFor(user, form);
    await user.type(sheet.getByRole('searchbox', { name: 'Find or create a category' }), 'Snacks');
    const under = await sheet.findByRole('option', { name: /^Under Groceries/ });
    expect(within(under).getByText('Kedai Runcit was in Groceries')).toBeTruthy();
  });
});

describe('a tablet’s category sheet, as before', () => {
  test('lists Recent then All categories, with the search ready to type', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user, 'tablet');
    const sheet = await openFor(user, form);
    expect(document.activeElement).toBe(
      sheet.getByRole('searchbox', { name: 'Find or create a category' }),
    );
    expect(sheet.getByText('Recent')).toBeTruthy();
    expect(sheet.getByText('All categories')).toBeTruthy();
    expect(sheet.queryByRole('group', { name: 'All categories' })).toBeNull();
    expect(sheet.queryByRole('button', { name: /subcategories/ })).toBeNull();
    // Subcategories are listed by their full name, picked at once
    await user.click(sheet.getByRole('button', { name: 'Transport › Parking' }));
    expect(form.getByRole('button', { name: 'For Transport › Parking' })).toBeTruthy();
  });
});
