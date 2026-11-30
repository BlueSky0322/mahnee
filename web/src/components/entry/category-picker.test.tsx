// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Category, ChangesBody, LedgerChange } from '@shared/api';
import { DEFAULT_CATEGORIES, MAX_CATEGORIES, MAX_SUBCATEGORIES } from '@shared/categories';
import type { FakeServer, Within } from '../../testing/app';
import { addButton, fakeServer, renderApp, setupAppTests } from '../../testing/app';

// A phone's For sheet: every top-level category of the entry's kind as tiles, recent
// subcategories in a short row above them. A category with subcategories opens them in
// place, in a panel under its row of tiles (the parent itself, each subcategory, New
// subcategory), the other tiles staying where they are; Back closes the panel before the
// sheet. Search narrows what's shown in place. A new category or subcategory is named in a
// full-width field in the panel, every refusal said in full, and saved with the entry.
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

/** RM 70 in a Wallet; Transport holds Parking, Petrol and a long-named one, Fun a Cinema */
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
    sub('Cinema', idOf('Fun')),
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

/** The tiles and anything opened among them, in the order they're drawn */
const grid = (sheet: Within) => sheet.getByRole('group', { name: 'All categories' });

const tiles = (sheet: Within) =>
  [...grid(sheet).children]
    .filter((el) => el.tagName === 'BUTTON')
    .map((b) => b.getAttribute('aria-label') ?? b.textContent);

/** What a category's open panel offers: the parent itself, its subcategories, New subcategory */
const panel = (sheet: Within, name: string) => within(sheet.getByRole('group', { name }));
const chips = (sheet: Within, name: string) =>
  panel(sheet, name)
    .getAllByRole('button')
    .map((b) => b.textContent);

/** Where the panel sits among the tiles: the tile drawn just before it */
const drawnAfter = (sheet: Within, name: string) => {
  const opened = sheet.getByRole('group', { name });
  const before = opened.previousElementSibling;
  return before?.getAttribute('aria-label') ?? before?.textContent;
};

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
      'Fun, 1 subcategory',
      'Other',
      'New category',
    ]);
    // The one chosen is marked, and nothing is open
    expect(sheet.getByRole('button', { name: 'Food' }).getAttribute('aria-current')).toBe('true');
    expect(sheet.getByRole('button', { name: /^Transport, / }).getAttribute('aria-expanded')).toBe(
      'false',
    );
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

  test('a category opens its subcategories in place, under its row, the other tiles kept', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    const transport = sheet.getByRole('button', { name: 'Transport, 3 subcategories' });
    await user.click(transport);
    expect(transport.getAttribute('aria-expanded')).toBe('true');
    expect(chips(sheet, 'Transport')).toEqual([
      'Transport',
      'Parking',
      'Petrol',
      LONG,
      'New subcategory',
    ]);
    // Still the one sheet, every tile where it was, the panel under Transport's row
    expect(screen.getByRole('dialog', { name: 'Category' })).toBeTruthy();
    expect(tiles(sheet)).toHaveLength(9);
    expect(drawnAfter(sheet, 'Transport')).toBe('Groceries');
    expect(sheet.queryByRole('heading', { name: 'Transport' })).toBeNull();

    // Another category moves it; the same one again closes it
    const fun = sheet.getByRole('button', { name: 'Fun, 1 subcategory' });
    await user.click(fun);
    expect(sheet.queryByRole('group', { name: 'Transport' })).toBeNull();
    expect(transport.getAttribute('aria-expanded')).toBe('false');
    expect(chips(sheet, 'Fun')).toEqual(['Fun', 'Cinema', 'New subcategory']);
    expect(drawnAfter(sheet, 'Fun')).toBe('New category');
    await user.click(fun);
    expect(sheet.queryByRole('group', { name: 'Fun' })).toBeNull();
    expect(fun.getAttribute('aria-expanded')).toBe('false');
    expect(tiles(sheet)).toHaveLength(9);
  });

  test('Back closes an open panel first, then the sheet', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    act(() => window.history.back());
    await waitFor(() => expect(sheet.queryByRole('group', { name: 'Transport' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Category' })).toBeTruthy();
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull());
    expect(screen.getByRole('form', { name: 'Add a transaction' })).toBeTruthy();
  });

  test('picks the parent itself, a subcategory, or one with none at once', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    let sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    await user.click(panel(sheet, 'Transport').getByRole('button', { name: 'Use Transport' }));
    expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull();
    expect(form.getByRole('button', { name: /^For Transport$/ })).toBeTruthy();

    sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    await user.click(sheet.getByRole('button', { name: 'Parking' }));
    expect(form.getByRole('button', { name: 'For Transport › Parking' })).toBeTruthy();

    sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Food' }));
    expect(form.getByRole('button', { name: 'For Food' })).toBeTruthy();
  });

  test('opens with the chosen subcategory’s category open, the subcategory marked', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    let sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    await user.click(sheet.getByRole('button', { name: 'Petrol' }));

    sheet = await openFor(user, form);
    const transport = sheet.getByRole('button', { name: 'Transport, 3 subcategories' });
    expect(transport.getAttribute('aria-expanded')).toBe('true');
    expect(transport.getAttribute('aria-current')).toBe('true');
    const petrol = panel(sheet, 'Transport').getByRole('button', { name: 'Petrol' });
    expect(petrol.getAttribute('aria-current')).toBe('true');
    expect(
      panel(sheet, 'Transport')
        .getByRole('button', { name: 'Use Transport' })
        .getAttribute('aria-current'),
    ).toBeNull();
    // Opened that way, Back still closes the panel before the sheet
    act(() => window.history.back());
    await waitFor(() => expect(sheet.queryByRole('group', { name: 'Transport' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Category' })).toBeTruthy();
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
    sheet = await openFor(user, form);
    const recent = within(sheet.getByRole('group', { name: 'Recent' }));
    expect(recent.getAllByRole('button').map((b) => b.textContent)).toEqual(['Transport › Petrol']);
    // Petrol's category opens with the sheet; closing it leaves the recent row
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    expect(sheet.queryByRole('group', { name: 'Transport' })).toBeNull();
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

  test('a new subcategory is named in the panel, picked once added, and saved with the entry', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const server = withWallet();
    const form = await openAdd(user, 'phone', server);
    const sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    // In the panel, under the subcategories, the tiles still there
    const inPanel = panel(sheet, 'Transport');
    expect(inPanel.getByText('New subcategory in Transport')).toBeTruthy();
    expect(inPanel.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Transport',
      'Parking',
      'Petrol',
      LONG,
      'Cancel',
      'Add',
    ]);
    expect(tiles(sheet)).toHaveLength(9);
    const name = inPanel.getByRole('textbox', { name: 'Name' });
    expect(name.getAttribute('maxlength')).toBe('40');
    expect(name.getAttribute('enterkeyhint')).toBe('done');
    expect(document.activeElement).toBe(name);
    expect(inPanel.getByRole('button', { name: 'Add' }).getAttribute('aria-disabled')).toBe('true');
    // 40 characters, every one kept
    const forty = 'Toll for the coastal highway, both ways!';
    await user.type(name, forty);
    expect(name).toHaveProperty('value', forty);
    expect(inPanel.getByText('40 of 40')).toBeTruthy();

    // Cancel goes back to the chips, keeping nothing
    await user.click(inPanel.getByRole('button', { name: 'Cancel' }));
    expect(sheet.queryByRole('textbox', { name: 'Name' })).toBeNull();
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    expect(sheet.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', '');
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

  test('Back with a name half typed closes the panel, and nothing is made', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    await user.type(sheet.getByRole('textbox', { name: 'Name' }), 'Tolls');
    act(() => window.history.back());
    await waitFor(() => expect(sheet.queryByRole('group', { name: 'Transport' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Category' })).toBeTruthy();
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    expect(sheet.queryByRole('textbox', { name: 'Name' })).toBeNull();
    // Under the sheet, For still says what it did
    expect(form.getByRole('button', { name: /^For Food/, hidden: true })).toBeTruthy();
  });

  test('a new top-level category is named in a panel under New category, and Cancel', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'New category' }));
    const naming = panel(sheet, 'New expense category');
    expect(naming.getByText('New expense category')).toBeTruthy();
    expect(drawnAfter(sheet, 'New expense category')).toBe('New category');
    await user.type(naming.getByRole('textbox', { name: 'Name' }), 'Pets');
    await user.click(naming.getByRole('button', { name: 'Cancel' }));
    expect(sheet.queryByRole('group', { name: 'New expense category' })).toBeNull();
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
    for (let i = 0; i < MAX_SUBCATEGORIES; i++) {
      server.categories.push(sub(`Bill ${i}`, idOf('Bills')));
    }
    const form = await openAdd(user, 'phone', server);
    const sheet = await openFor(user, form);

    await user.click(sheet.getByRole('button', { name: 'Bills, 50 subcategories' }));
    const full = panel(sheet, 'Bills').getByRole('button', { name: /^New subcategory/ });
    expect(full.getAttribute('aria-disabled')).toBe('true');
    expect(full.textContent).toContain('Bills has 50 subcategories, the most it can have');
    await user.click(full);
    expect(sheet.queryByRole('textbox', { name: 'Name' })).toBeNull();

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
    await user.click(top);
    expect(sheet.queryByRole('textbox', { name: 'Name' })).toBeNull();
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

  test('the name field in a panel puts Add back in place once the keyboard closes', async () => {
    const full = window.innerHeight;
    const viewport = Object.assign(new EventTarget(), { height: full, offsetTop: 0, scale: 1 });
    vi.stubGlobal('visualViewport', viewport);
    vi.stubGlobal('scrollTo', vi.fn());
    const resize = (height: number) =>
      act(() => {
        viewport.height = height;
        vi.stubGlobal('innerHeight', height);
        viewport.dispatchEvent(new Event('resize'));
        window.dispatchEvent(new Event('resize'));
      });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    await user.click(sheet.getByRole('button', { name: 'Transport, 3 subcategories' }));
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    const name = sheet.getByRole('textbox', { name: 'Name' });
    expect(document.activeElement).toBe(name);
    resize(Math.round(full * 0.6));
    const addScreen = screen.getByRole('dialog', { name: 'New entry' });
    addScreen.scrollTop = 260;
    resize(full);
    expect(addScreen.scrollTop).toBe(0);
    expect(document.activeElement).toBe(name);
    expect(panel(sheet, 'Transport').getByRole('textbox', { name: 'Name' })).toBe(name);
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
