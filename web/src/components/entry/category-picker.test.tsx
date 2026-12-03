// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Category, ChangesBody, LedgerChange } from '@shared/api';
import { DEFAULT_CATEGORIES, MAX_CATEGORIES, MAX_SUBCATEGORIES } from '@shared/categories';
import type { FakeServer, Within } from '../../testing/app';
import { addButton, fakeServer, renderApp, setupAppTests } from '../../testing/app';

// A phone's For sheet: two lists side by side under the search. On the left every top-level
// category of the entry's kind, the one shown highlighted, New category at the foot; on the
// right what the highlighted one holds: each subcategory, New subcategory. Tapping a category
// with nothing under it picks it; tapping one with subcategories shows them on the right
// without moving any row, and tapping it again picks it. With nothing under the highlighted
// one there is no right list. Recent picks sit in one short row above. Search
// swaps both lists for one list of what's found, in place. A new category or subcategory is
// named in a full-width field on the right, every refusal said in full, and saved with the
// entry; Back closes that field before the sheet. Tablets keep their list. The figures and
// names are made up.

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
function sub(
  name: string,
  parentId: string | null = TRANSPORT,
  more: Partial<Category> = {},
): Category {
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

/** The top-level categories on the left, in the order they're drawn */
const leftList = (sheet: Within) => within(sheet.getByRole('tablist', { name: 'Categories' }));
const lefts = (sheet: Within) =>
  leftList(sheet)
    .getAllByRole('tab')
    .map((t) => t.textContent);
const left = (sheet: Within, name: string) => leftList(sheet).getByRole('tab', { name });
/** The one highlighted on the left */
const highlighted = (sheet: Within) =>
  leftList(sheet)
    .getAllByRole('tab')
    .filter((t) => t.getAttribute('aria-selected') === 'true')
    .map((t) => t.textContent);

/** The list on the right, named for the category it shows */
const right = (sheet: Within, name: string) => within(sheet.getByRole('tabpanel', { name }));
const rows = (sheet: Within, name: string) =>
  right(sheet, name)
    .getAllByRole('button')
    .map((b) => b.textContent);
/** The rows on the left marked as the category chosen now */
const leftChecked = (sheet: Within) =>
  leftList(sheet)
    .getAllByRole('tab')
    .filter((t) => t.getAttribute('aria-current') === 'true')
    .map((t) => t.textContent);
/** The rows on the right marked as the category chosen now */
const checked = (sheet: Within, name: string) =>
  right(sheet, name)
    .getAllByRole('button')
    .filter((b) => b.getAttribute('aria-current') === 'true')
    .map((b) => b.textContent);

/** A finger dragging up on `el`, as a phone sends it */
function drag(el: HTMLElement) {
  const at = (y: number) => [{ clientX: 100, clientY: y }];
  fireEvent.touchStart(el, { touches: at(300), changedTouches: at(300) });
  fireEvent.touchMove(el, { touches: at(200), changedTouches: at(200) });
  fireEvent.touchEnd(el, { touches: [], changedTouches: at(200) });
}

const EXPENSE_TOPS = [
  'Food',
  'Transport',
  'Groceries',
  'Bills',
  'Shopping',
  'Health',
  'Fun',
  'Other',
];

describe('a phone’s category sheet', () => {
  test('shows the top-level categories on the left and what the chosen one holds on the right', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    expect(lefts(sheet)).toEqual(EXPENSE_TOPS);
    expect(
      leftList(sheet)
        .getAllByRole('tab')
        .every((t) => t.textContent !== ''),
    ).toBe(true);
    // New category at the foot of the left list
    expect(sheet.getByRole('button', { name: 'New category' })).toBeTruthy();
    // Food is what For holds: checked on the left, and with nothing under it, no right list
    expect(leftChecked(sheet)).toEqual(['Food']);
    expect(highlighted(sheet)).toEqual([]);
    expect(sheet.queryByRole('tabpanel')).toBeNull();
    // The search waits for a tap
    expect(document.activeElement).not.toBe(
      sheet.getByRole('searchbox', { name: 'Find or create a category' }),
    );

    await user.click(screen.getByRole('button', { name: 'Entry' }));
    await user.click(form.getByRole('radio', { name: 'Income' }));
    // Income's category is what it's From
    await user.click(form.getByRole('button', { name: /^From Salary/ }));
    const income = within(await screen.findByRole('dialog', { name: 'Category' }));
    expect(lefts(income)).toEqual(['Salary', 'Other income']);
    expect(leftChecked(income)).toEqual(['Salary']);
  });

  test('tapping a category with subcategories shows them, picks nothing and moves no row', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    const before = leftList(sheet).getAllByRole('tab');
    const newCategory = sheet.getByRole('button', { name: 'New category' });

    await user.click(left(sheet, 'Transport'));
    expect(highlighted(sheet)).toEqual(['Transport']);
    expect(rows(sheet, 'Transport')).toEqual(['Parking', 'Petrol', LONG, 'New subcategory']);
    // Nothing picked: the sheet is still open and For still holds Food
    expect(screen.getByRole('dialog', { name: 'Category' })).toBeTruthy();
    expect(checked(sheet, 'Transport')).toEqual([]);
    expect(form.getByRole('button', { name: /^For Food/, hidden: true })).toBeTruthy();
    // The same rows, the same order, the same elements: none moved or was drawn again
    const after = leftList(sheet).getAllByRole('tab');
    expect(after).toHaveLength(before.length);
    after.forEach((t, i) => expect(t).toBe(before[i]));
    expect(sheet.getByRole('button', { name: 'New category' })).toBe(newCategory);

    // Another one shows its list in place
    await user.click(left(sheet, 'Fun'));
    expect(highlighted(sheet)).toEqual(['Fun']);
    expect(rows(sheet, 'Fun')).toEqual(['Cinema', 'New subcategory']);
    expect(screen.getByRole('dialog', { name: 'Category' })).toBeTruthy();
    leftList(sheet)
      .getAllByRole('tab')
      .forEach((t, i) => expect(t).toBe(before[i]));
  });

  test('a second tap picks the category itself, a subcategory row picks it', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    let sheet = await openFor(user, form);
    await user.click(left(sheet, 'Transport'));
    expect(screen.getByRole('dialog', { name: 'Category' })).toBeTruthy();
    await user.click(left(sheet, 'Transport'));
    expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull();
    expect(form.getByRole('button', { name: /^For Transport$/ })).toBeTruthy();

    // It opens on Transport's list, Transport checked on the left; one tap picks it again
    sheet = await openFor(user, form);
    expect(highlighted(sheet)).toEqual(['Transport']);
    expect(leftChecked(sheet)).toEqual(['Transport']);
    expect(checked(sheet, 'Transport')).toEqual([]);
    await user.click(right(sheet, 'Transport').getByRole('button', { name: 'Parking' }));
    expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull();
    expect(form.getByRole('button', { name: 'For Transport › Parking' })).toBeTruthy();
  });

  test('one tap picks a category with nothing under it, no second list shown', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    await user.click(left(sheet, 'Transport'));
    await user.click(left(sheet, 'Groceries'));
    expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull();
    expect(form.getByRole('button', { name: 'For Groceries' })).toBeTruthy();
  });

  test('opens on the chosen subcategory: its category highlighted, the subcategory checked', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    let sheet = await openFor(user, form);
    await user.click(left(sheet, 'Transport'));
    await user.click(sheet.getByRole('button', { name: 'Petrol' }));

    sheet = await openFor(user, form);
    expect(highlighted(sheet)).toEqual(['Transport']);
    expect(checked(sheet, 'Transport')).toEqual(['Petrol']);
    // Panes are no step of their own: Back closes the sheet
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull());
    expect(form.getByRole('button', { name: 'For Transport › Petrol' })).toBeTruthy();
  });

  test('the recent picks are a tap away, in one short row above the lists', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let form = await openAdd(user);
    let sheet = await openFor(user, form);
    // Nothing used yet, so no row
    expect(sheet.queryByRole('group', { name: 'Recent' })).toBeNull();
    await user.click(left(sheet, 'Transport'));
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
    await user.click(left(sheet, 'Fun'));
    await user.click(recent.getByRole('button', { name: 'Transport › Petrol' }));
    expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull();
    expect(form.getByRole('button', { name: 'For Transport › Petrol' })).toBeTruthy();
  });

  test('search swaps both lists for one list in place, and cleared brings them back as left', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    const dialog = screen.getByRole('dialog', { name: 'Category' });
    const look = dialog.className;
    await user.click(left(sheet, 'Fun'));
    const search = sheet.getByRole('searchbox', { name: 'Find or create a category' });
    await user.type(search, 'park');
    expect(sheet.queryByRole('tablist', { name: 'Categories' })).toBeNull();
    expect(sheet.queryByRole('tabpanel')).toBeNull();
    expect(sheet.queryByRole('group', { name: 'Recent' })).toBeNull();
    const found = within(sheet.getByRole('region', { name: 'Found' }));
    expect(found.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Transport › Parking',
      `Transport › ${LONG}`,
    ]);
    expect(screen.getByRole('dialog', { name: 'Category' })).toBe(dialog);
    expect(dialog.className).toBe(look);
    await user.clear(search);
    expect(highlighted(sheet)).toEqual(['Fun']);
    expect(rows(sheet, 'Fun')).toEqual(['Cinema', 'New subcategory']);
    await user.type(search, 'park');
    await user.click(sheet.getByRole('button', { name: /^Transport › Parking/ }));
    expect(form.getByRole('button', { name: 'For Transport › Parking' })).toBeTruthy();
  });

  test('a new subcategory is named on the right, picked once added, and saved with the entry', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const server = withWallet();
    const form = await openAdd(user, 'phone', server);
    const sheet = await openFor(user, form);
    await user.click(left(sheet, 'Transport'));
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    // In the right list, in New subcategory's place, the left list as it was
    const inPane = right(sheet, 'Transport');
    expect(inPane.getByText('New subcategory in Transport')).toBeTruthy();
    expect(inPane.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Parking',
      'Petrol',
      LONG,
      'Cancel',
      'Add',
    ]);
    expect(lefts(sheet)).toEqual(EXPENSE_TOPS);
    const name = inPane.getByRole('textbox', { name: 'Name' });
    expect(name.getAttribute('maxlength')).toBe('40');
    expect(name.getAttribute('enterkeyhint')).toBe('done');
    expect(document.activeElement).toBe(name);
    expect(inPane.getByText('0 of 40')).toBeTruthy();
    expect(inPane.getByRole('button', { name: 'Add' }).getAttribute('aria-disabled')).toBe('true');
    // 40 characters, every one kept
    const forty = 'Toll for the coastal highway, both ways!';
    await user.type(name, forty);
    expect(name).toHaveProperty('value', forty);
    expect(inPane.getByText('40 of 40')).toBeTruthy();

    // Cancel puts New subcategory back, keeping nothing
    await user.click(inPane.getByRole('button', { name: 'Cancel' }));
    expect(sheet.queryByRole('textbox', { name: 'Name' })).toBeNull();
    expect(rows(sheet, 'Transport')).toEqual(['Parking', 'Petrol', LONG, 'New subcategory']);
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    expect(sheet.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', '');
    // Switching category on the left leaves the half-made one behind
    await user.click(left(sheet, 'Fun'));
    expect(sheet.queryByRole('textbox', { name: 'Name' })).toBeNull();
    await user.click(left(sheet, 'Transport'));
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    await user.type(sheet.getByRole('textbox', { name: 'Name' }), `${forty}{Enter}`);

    expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull();
    expect(form.getByRole('button', { name: `For Transport › ${forty}` })).toBeTruthy();
    // Listed at once, before the entry is saved: reopened, it's under Transport, checked
    const again = await openFor(user, form);
    expect(rows(again, 'Transport')).toContain(forty);
    expect(checked(again, 'Transport')).toEqual([forty]);
    await user.click(screen.getByRole('button', { name: 'Entry' }));
    await user.click(form.getByRole('button', { name: '7' }));
    await user.click(form.getByRole('button', { name: 'Save RM 7.00' }));
    await waitFor(() => expect(server.transactions).toHaveLength(1));
    // The category was saved as soon as it was made, the entry naming it after
    const posts = sentPosts();
    expect(posts.map((p) => p.map((c) => c.op))).toEqual([['addCategory'], ['addTransaction']]);
    const madeOne = server.categories.find((c) => c.name === forty);
    expect(madeOne).toMatchObject({ parentId: TRANSPORT, kind: 'expense' });
    expect(server.transactions[0].categoryId).toBe(madeOne!.id);
  });

  test('Back closes a name being typed first, then the sheet, and nothing is made', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    await user.click(left(sheet, 'Transport'));
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    await user.type(sheet.getByRole('textbox', { name: 'Name' }), 'Tolls');
    act(() => window.history.back());
    await waitFor(() => expect(sheet.queryByRole('textbox', { name: 'Name' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Category' })).toBeTruthy();
    expect(highlighted(sheet)).toEqual(['Transport']);
    expect(rows(sheet, 'Transport')).toContain('New subcategory');
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull());
    expect(form.getByRole('button', { name: /^For Food/ })).toBeTruthy();
  });

  test('a new top-level category is named on the right under New category, and Cancel', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const server = withWallet();
    const form = await openAdd(user, 'phone', server);
    const sheet = await openFor(user, form);
    await user.click(left(sheet, 'Transport'));
    const open = sheet.getByRole('button', { name: 'New category' });
    await user.click(open);
    expect(open.getAttribute('aria-expanded')).toBe('true');
    // On the right, in Transport's place; nothing highlighted on the left
    const naming = right(sheet, 'New expense category');
    expect(naming.getByText('New expense category')).toBeTruthy();
    expect(highlighted(sheet)).toEqual([]);
    expect(lefts(sheet)).toEqual(EXPENSE_TOPS);
    const name = naming.getByRole('textbox', { name: 'Name' });
    expect(document.activeElement).toBe(name);
    await user.type(name, 'Pets');
    expect(naming.getByText('4 of 40')).toBeTruthy();
    await user.click(naming.getByRole('button', { name: 'Cancel' }));
    // Back to the category shown before
    expect(sheet.queryByRole('tabpanel', { name: 'New expense category' })).toBeNull();
    expect(highlighted(sheet)).toEqual(['Transport']);
    expect(open.getAttribute('aria-expanded')).toBe('false');

    await user.click(open);
    expect(sheet.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', '');
    // Back closes it first too
    act(() => window.history.back());
    await waitFor(() => expect(sheet.queryByRole('textbox', { name: 'Name' })).toBeNull());
    expect(highlighted(sheet)).toEqual(['Transport']);
    await user.click(open);
    await user.type(sheet.getByRole('textbox', { name: 'Name' }), 'Pets');
    await user.click(sheet.getByRole('button', { name: 'Add' }));
    expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull();
    expect(form.getByRole('button', { name: 'For Pets' })).toBeTruthy();
    await user.click(form.getByRole('button', { name: '3' }));
    await user.click(form.getByRole('button', { name: 'Save RM 3.00' }));
    await waitFor(() => expect(server.transactions).toHaveLength(1));
    expect(sentPosts().map((p) => p.map((c) => c.op))).toEqual([
      ['addCategory'],
      ['addTransaction'],
    ]);
    expect(server.categories.find((c) => c.name === 'Pets')).toMatchObject({ parentId: null });
    // Listed on the left with the rest the next time
    await user.click(await addButton());
    const next = within(await screen.findByRole('form', { name: 'Add a transaction' }));
    expect(lefts(await openFor(user, next))).toContain('Pets');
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

    await user.click(left(sheet, 'Bills'));
    const full = right(sheet, 'Bills').getByRole('button', { name: /^New subcategory/ });
    expect(full.getAttribute('aria-disabled')).toBe('true');
    expect(full.textContent).toBe(
      'New subcategoryBills has 50 subcategories, the most it can have',
    );
    await user.click(full);
    expect(sheet.queryByRole('textbox', { name: 'Name' })).toBeNull();

    await user.click(left(sheet, 'Transport'));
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
    expect(top.textContent).toBe(
      `New categoryYou can have up to ${MAX_CATEGORIES} categories, archived ones included`,
    );
    await user.click(top);
    expect(sheet.queryByRole('textbox', { name: 'Name' })).toBeNull();
    await user.click(left(sheet, 'Transport'));
    expect(sheet.getByRole('button', { name: /^New subcategory/ }).textContent).toBe(
      `New subcategoryYou can have up to ${MAX_CATEGORIES} categories, archived ones included`,
    );
  });

  test('a long name is shown whole wherever it is listed', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const server = withWallet();
    const longTop = 'Children’s school fees and uniforms';
    server.categories.push(sub(longTop, null));
    const form = await openAdd(user, 'phone', server);
    const sheet = await openFor(user, form);
    expect(left(sheet, longTop).textContent).toBe(longTop);
    await user.click(left(sheet, 'Transport'));
    expect(sheet.getByRole('button', { name: LONG }).textContent).toBe(LONG);
    await user.click(sheet.getByRole('button', { name: LONG }));
    expect(form.getByRole('button', { name: `For Transport › ${LONG}` })).toBeTruthy();
  });

  test('the name field puts Add back in place once the keyboard closes', async () => {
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
    await user.click(left(sheet, 'Transport'));
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    const name = sheet.getByRole('textbox', { name: 'Name' });
    expect(document.activeElement).toBe(name);
    resize(Math.round(full * 0.6));
    const addScreen = screen.getByRole('dialog', { name: 'New entry' });
    addScreen.scrollTop = 260;
    resize(full);
    expect(addScreen.scrollTop).toBe(0);
    expect(document.activeElement).toBe(name);
    expect(right(sheet, 'Transport').getByRole('textbox', { name: 'Name' })).toBe(name);
  });

  test('dragging either list puts the keyboard away', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const sheet = await openFor(user, form);
    const search = sheet.getByRole('searchbox', { name: 'Find or create a category' });
    await user.click(left(sheet, 'Transport'));
    await user.click(search);
    expect(document.activeElement).toBe(search);
    drag(left(sheet, 'Fun'));
    expect(document.activeElement).not.toBe(search);
    await user.click(sheet.getByRole('button', { name: 'New subcategory' }));
    const name = sheet.getByRole('textbox', { name: 'Name' });
    expect(document.activeElement).toBe(name);
    drag(right(sheet, 'Transport').getByRole('button', { name: 'Parking' }));
    expect(document.activeElement).not.toBe(name);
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
    expect(sheet.queryByRole('tablist')).toBeNull();
    expect(sheet.queryByRole('tabpanel')).toBeNull();
    // Subcategories are listed by their full name, picked at once
    await user.click(sheet.getByRole('button', { name: 'Transport › Parking' }));
    expect(form.getByRole('button', { name: 'For Transport › Parking' })).toBeTruthy();
  });
});
