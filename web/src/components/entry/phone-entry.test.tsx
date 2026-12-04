// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import type { ChangesBody, LedgerChange, Transaction } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import type { FakeServer, Within } from '../../testing/app';
import { addButton, fakeServer, pickCategory, renderApp, setupAppTests } from '../../testing/app';

// A phone's New entry: the note is typed in the card under From and For, and the day,
// Repeat and the payee are a row of their own under the recent categories, each opening a
// sheet that Back closes first, each saying what it holds. A short phone shows the same
// rows without the recent categories, so the keypad and Save show with them. Tablets and
// computers keep their own row of Today, Repeat and Payee (desk-entry.test.tsx). The figures
// and names are made up.

setupAppTests();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 7, 19, 10, 52));
});
afterEach(() => vi.useRealTimers());

const WALLET = 'a'.repeat(16);
const categoryId = (name: string) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id;

let seeded = 0;
function spent(payee: string, date: string, category = 'Groceries'): Transaction {
  seeded++;
  return {
    id: seeded.toString(16).padStart(16, 'd'),
    kind: 'expense',
    accountId: WALLET,
    toAccountId: null,
    amountCents: 1_300,
    categoryId: categoryId(category),
    payee,
    note: null,
    date,
    createdAt: seeded,
  };
}

/** RM 70 in a Wallet, with two payees used before, Kedai Runcit the latest */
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
  server.transactions.push(spent('Kopi Corner', '2026-08-02'), spent('Kedai Runcit', '2026-08-10'));
  return server;
}

const sentChanges = (): LedgerChange[] =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([path, init]) => path === '/api/changes' && init?.method === 'POST')
    .flatMap(([, init]) => (JSON.parse(init!.body as string) as ChangesBody).changes);

const added = () =>
  sentChanges().find(
    (c): c is Extract<LedgerChange, { op: 'addTransaction' }> => c.op === 'addTransaction',
  );

type User = ReturnType<typeof userEvent.setup>;

async function openAdd(user: User) {
  await user.click(await addButton());
  return within(await screen.findByRole('form', { name: 'Add a transaction' }));
}

async function tap(user: User, form: Within, keys: string) {
  const keypad = within(form.getByRole('group', { name: 'Keypad' }));
  for (const k of keys) {
    await user.click(keypad.getByRole('button', { name: k === '.' ? 'Decimal point' : k }));
  }
}

const sheet = (name: string) => screen.getByRole('dialog', { name });

describe('a phone’s New entry', () => {
  test('the note is typed in the card, under From and For, and saved', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const card = form.getByRole('button', { name: /^From Wallet/ }).parentElement!;
    const note = within(card).getByRole('textbox', { name: 'Note' });
    expect(note.getAttribute('placeholder')).toBe('Optional');
    // Large enough type that a phone doesn't zoom in, and a keyboard that says Done
    expect(note.getAttribute('enterkeyhint')).toBe('done');
    // No Note button any more, and the payee isn't typed in the card
    expect(form.queryByRole('button', { name: 'Note' })).toBeNull();
    expect(within(card).queryByRole('textbox', { name: 'Payee' })).toBeNull();
    await user.type(note, 'to the airport');
    await tap(user, form, '18');
    await user.click(form.getByRole('button', { name: 'Save RM 18.00' }));
    await waitFor(() => expect(added()).toBeDefined());
    expect(added()!.transaction).toMatchObject({
      amountCents: 1_800,
      note: 'to the airport',
      payee: null,
    });
  });

  test('Date, Repeat and Payee are rows that say what they hold', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    expect(form.getByRole('button', { name: 'Date Today' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Repeat Never' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Payee Optional' })).toBeTruthy();
    // The old loose buttons are gone
    expect(form.queryByRole('button', { name: 'Today' })).toBeNull();
    expect(form.queryByRole('button', { name: 'Repeat' })).toBeNull();
    // The recent categories still show on a phone tall enough
    expect(form.getByRole('radiogroup', { name: 'Recent categories' })).toBeTruthy();
  });

  test('Payee opens a sheet with the payees used before; one picked shows in its row', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: 'Payee Optional' }));
    const payees = within(sheet('Payee'));
    const field = payees.getByRole('textbox', { name: 'Payee' });
    // With payees to pick from, the keyboard waits for a tap on the field
    expect(document.activeElement).not.toBe(field);
    expect(field.getAttribute('enterkeyhint')).toBe('done');
    // The latest first, and narrowed as it's typed
    const used = () =>
      within(payees.getByRole('group', { name: 'Used before' }))
        .getAllByRole('button')
        .map((b) => b.textContent);
    await waitFor(() => expect(used()).toEqual(['Kedai Runcit', 'Kopi Corner']));
    await user.type(field, 'kopi');
    expect(used()).toEqual(['Kopi Corner']);
    await user.click(payees.getByRole('button', { name: 'Kopi Corner' }));
    expect(screen.queryByRole('dialog', { name: 'Payee' })).toBeNull();
    expect(form.getByRole('button', { name: 'Payee Kopi Corner' })).toBeTruthy();

    await tap(user, form, '6');
    await user.click(form.getByRole('button', { name: 'Save RM 6.00' }));
    await waitFor(() => expect(added()).toBeDefined());
    expect(added()!.transaction).toMatchObject({ amountCents: 600, payee: 'Kopi Corner' });
  });

  test('a payee no one has used is typed, and Done takes it back to the entry', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: 'Payee Optional' }));
    await user.type(
      within(sheet('Payee')).getByRole('textbox', { name: 'Payee' }),
      'Pasar Tani{Enter}',
    );
    expect(screen.queryByRole('dialog', { name: 'Payee' })).toBeNull();
    expect(form.getByRole('button', { name: 'Payee Pasar Tani' })).toBeTruthy();
    // Nothing was saved by Enter: there's no amount yet
    expect(added()).toBeUndefined();
  });

  test('with Suggest as you type off, the sheet lists nothing and reads nothing', async () => {
    const server = withWallet();
    server.me.settings.suggestAsYouType = false;
    renderApp(server, '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: 'Payee Optional' }));
    expect(within(sheet('Payee')).queryByRole('group', { name: 'Used before' })).toBeNull();
    // Nothing to pick from, so the field is ready to type in
    expect(document.activeElement).toBe(
      within(sheet('Payee')).getByRole('textbox', { name: 'Payee' }),
    );
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([input]) =>
          (input instanceof Request ? input.url : input.toString()).includes(
            '/api/payee-categories',
          ),
        ),
    ).toHaveLength(0);
  });

  test('a payee set after the category still offers its category for a new one', async () => {
    const server = withWallet();
    renderApp(server, '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    // For first, then the payee, then back to For to make a new category
    await user.click(form.getByRole('button', { name: /^For / }));
    await pickCategory('Transport');
    await user.click(form.getByRole('button', { name: 'Payee Optional' }));
    await user.click(await within(sheet('Payee')).findByRole('button', { name: 'Kedai Runcit' }));
    await user.click(form.getByRole('button', { name: /^For Transport/ }));
    await user.type(await screen.findByLabelText('Find or create a category'), 'Snacks');
    const under = await screen.findByRole('option', { name: /^Under Groceries/ });
    expect(within(under).getByText('Kedai Runcit was in Groceries')).toBeTruthy();
  });

  test('Date opens the day and time, and the row says what was picked', async () => {
    const server = withWallet();
    server.me.settings.askForTime = true;
    renderApp(server, '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: 'Date Today, 10:52 AM' }));
    const days = within(sheet('Date'));
    const day = days.getByLabelText('Date');
    expect(day.getAttribute('type')).toBe('date');
    expect(days.getByLabelText('Time').getAttribute('type')).toBe('time');
    await user.clear(day);
    await user.type(day, '2026-08-17');
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Date' })).toBeNull());
    const row = form.getByRole('button', { name: /^Date / });
    expect(row.getAttribute('aria-label')).toMatch(/^Date Mon, 17 Aug|^Date Mon, Aug 17/);

    await tap(user, form, '5');
    await user.click(form.getByRole('button', { name: 'Save RM 5.00' }));
    await waitFor(() => expect(added()).toBeDefined());
    expect(added()!.transaction).toMatchObject({
      amountCents: 500,
      date: '2026-08-17',
      time: '10:52',
    });
  });

  test('a day that can’t be saved is said in the sheet and on the row', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: 'Date Today' }));
    const day = within(sheet('Date')).getByLabelText('Date');
    await user.clear(day);
    await user.type(day, '1999-12-31');
    expect(day.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(day.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Pick a day from 2000 up to a year from today',
    );
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Date' })).toBeNull());
    expect(form.getByRole('button', { name: 'Date Pick a day' })).toBeTruthy();
    await tap(user, form, '5');
    expect(
      form.getByRole('button', { name: 'Pick a day from 2000 up to a year from today' }),
    ).toBeTruthy();
  });

  test('Repeat opens its choices; one picked shows in its row and sets it repeating', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: 'Repeat Never' }));
    const choices = within(within(sheet('Repeat')).getByRole('radiogroup', { name: 'Repeat' }));
    expect(choices.getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'Never',
      'Monthly',
      'Weekly',
    ]);
    expect(choices.getByRole('radio', { name: 'Never' }).getAttribute('aria-checked')).toBe('true');
    await user.click(choices.getByRole('radio', { name: 'Monthly' }));
    expect(screen.queryByRole('dialog', { name: 'Repeat' })).toBeNull();
    expect(form.getByRole('button', { name: 'Repeat Monthly' })).toBeTruthy();
    await tap(user, form, '9');
    await user.click(form.getByRole('button', { name: 'Save RM 9.00' }));
    await waitFor(() => expect(added()).toBeDefined());
    expect(sentChanges().find((c) => c.op === 'addRecurring')).toMatchObject({
      recurring: { schedule: 'monthly', startDate: '2026-08-19', amountCents: 900 },
    });
  });

  test.each(['Payee Optional', 'Date Today', 'Repeat Never'])(
    'Back closes the %s sheet first, then Add, keeping the draft',
    async (row) => {
      renderApp(withWallet(), '/?accounts', { size: 'phone' });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const form = await openAdd(user);
      await tap(user, form, '4');
      await user.click(form.getByRole('button', { name: row }));
      const name = row.split(' ')[0];
      expect(screen.getByRole('dialog', { name })).toBeTruthy();
      act(() => window.history.back());
      await waitFor(() => expect(screen.queryByRole('dialog', { name })).toBeNull());
      expect(screen.getByRole('form', { name: 'Add a transaction' })).toBeTruthy();
      act(() => window.history.back());
      await waitFor(() =>
        expect(screen.queryByRole('form', { name: 'Add a transaction' })).toBeNull(),
      );
      const again = await openAdd(user);
      expect(again.getByRole('status', { name: 'Amount, RM 4.00' })).toBeTruthy();
    },
  );

  test('the draft keeps the note, payee, day and Repeat through Close', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let form = await openAdd(user);
    await tap(user, form, '12.5');
    await user.type(form.getByRole('textbox', { name: 'Note' }), 'birthday');
    await user.click(form.getByRole('button', { name: 'Payee Optional' }));
    await user.type(within(sheet('Payee')).getByRole('textbox', { name: 'Payee' }), 'Kedai{Enter}');
    await user.click(form.getByRole('button', { name: 'Date Today' }));
    const day = within(sheet('Date')).getByLabelText('Date');
    await user.clear(day);
    await user.type(day, '2026-08-18');
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Date' })).toBeNull());
    await user.click(form.getByRole('button', { name: 'Repeat Never' }));
    await user.click(screen.getByRole('radio', { name: 'Weekly' }));
    await user.click(form.getByRole('button', { name: 'Keep draft and close' }));
    await waitFor(() =>
      expect(screen.queryByRole('form', { name: 'Add a transaction' })).toBeNull(),
    );

    form = await openAdd(user);
    expect(form.getByRole('status', { name: 'Amount, RM 12.50' })).toBeTruthy();
    expect(form.getByRole('textbox', { name: 'Note' })).toHaveProperty('value', 'birthday');
    expect(form.getByRole('button', { name: 'Payee Kedai' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Date Yesterday' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Repeat Weekly' })).toBeTruthy();
    await user.click(form.getByRole('button', { name: 'Save RM 12.50' }));
    await waitFor(() => expect(added()).toBeDefined());
    expect(added()!.transaction).toMatchObject({
      amountCents: 1_250,
      payee: 'Kedai',
      note: 'birthday',
      date: '2026-08-18',
    });
    expect(sentChanges().some((c) => c.op === 'addRecurring')).toBe(true);
  });

  test('a saved entry gives a short tap where the phone can', async () => {
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    onTestFinished(() => void Reflect.deleteProperty(navigator, 'vibrate'));
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: 'Type an amount' }));
    expect(vibrate).not.toHaveBeenCalled();
    await tap(user, form, '3');
    await user.click(form.getByRole('button', { name: 'Save RM 3.00' }));
    await waitFor(() => expect(added()).toBeDefined());
    expect(vibrate).toHaveBeenCalledWith(10);
  });
});

describe('a short phone’s New entry', () => {
  test('shows every row with the keypad and Save, and leaves the categories to For', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'short-phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    expect(form.getByRole('status', { name: 'Amount, RM 0.00' })).toBeTruthy();
    expect(form.getByRole('button', { name: /^From Wallet/ })).toBeTruthy();
    expect(form.getByRole('button', { name: /^For / })).toBeTruthy();
    expect(form.getByRole('textbox', { name: 'Note' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Date Today' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Repeat Never' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Payee Optional' })).toBeTruthy();
    expect(form.getByRole('group', { name: 'Keypad' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Type an amount' })).toBeTruthy();
    // Nothing folded under Details any more; the recent ones are in For's list
    expect(form.queryByRole('button', { name: /^Details/ })).toBeNull();
    expect(form.queryByRole('radiogroup', { name: 'Recent categories' })).toBeNull();
    // For's sheet lists the top-level categories, with the recent picks over them once there
    // are any; with nothing under the one chosen, there's no list of subcategories beside it
    await user.click(form.getByRole('button', { name: /^For / }));
    const categories = within(await screen.findByRole('dialog', { name: 'Category' }));
    expect(categories.getByRole('tablist', { name: 'Categories' })).toBeTruthy();
    expect(categories.queryByRole('tabpanel')).toBeNull();
  });
});

describe('tablets and computers keep their own New entry', () => {
  test.each(['tablet', 'desktop'] as const)(
    'the note is typed in the card, with Today, Repeat and Payee beside each other (%s)',
    async (size) => {
      renderApp(withWallet(), '/?accounts', { size });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const form = await openAdd(user);
      const note = form.getByRole('textbox', { name: 'Note' });
      expect(note.closest('label')?.parentElement).toBe(
        form.getByRole('button', { name: /^From Wallet/ }).parentElement,
      );
      expect(form.getByRole('button', { name: 'Today' })).toBeTruthy();
      expect(form.getByRole('button', { name: 'Repeat' })).toBeTruthy();
      expect(form.getByRole('button', { name: 'Payee' }).getAttribute('aria-expanded')).toBe(
        'false',
      );
      expect(form.queryByRole('button', { name: 'Note' })).toBeNull();
      expect(form.queryByRole('button', { name: /^Date / })).toBeNull();
      expect(form.queryByRole('button', { name: 'Payee Optional' })).toBeNull();
      expect(form.getByRole('radiogroup', { name: 'Recent categories' })).toBeTruthy();
      await user.click(form.getByRole('button', { name: 'Repeat' }));
      expect(screen.queryByRole('dialog', { name: 'Repeat' })).toBeNull();
      expect(form.getByRole('radio', { name: "Doesn't repeat" })).toBeTruthy();
    },
  );
});

/**
 * The phone's on-screen keyboard, as Android Chrome shows it with the page resized for it
 * (interactive-widget=resizes-content): the window and the visual viewport shrink, and grow
 * back as it closes
 */
function withKeyboard() {
  const full = window.innerHeight;
  const viewport = Object.assign(new EventTarget(), { height: full, offsetTop: 0, scale: 1 });
  vi.stubGlobal('visualViewport', viewport);
  const resize = (height: number) =>
    act(() => {
      viewport.height = height;
      vi.stubGlobal('innerHeight', height);
      viewport.dispatchEvent(new Event('resize'));
      window.dispatchEvent(new Event('resize'));
    });
  return { open: () => resize(Math.round(full * 0.6)), close: () => resize(full) };
}

/** A finger dragging up on `el`, as a phone sends it */
function drag(el: HTMLElement) {
  const at = (y: number) => [{ clientX: 100, clientY: y }];
  fireEvent.touchStart(el, { touches: at(300), changedTouches: at(300) });
  fireEvent.touchMove(el, { touches: at(200), changedTouches: at(200) });
  fireEvent.touchEnd(el, { touches: [], changedTouches: at(200) });
}

/** Add's own screen, which scrolls under its sheets */
const addScreen = () => screen.getByRole('dialog', { name: 'New entry' });

describe('the keyboard over a phone’s sheets', () => {
  test('the category sheet waits for a tap on its search, and dragging the list puts the keyboard away', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: /^For / }));
    const categories = await screen.findByRole('dialog', { name: 'Category' });
    const search = within(categories).getByRole('searchbox', {
      name: 'Find or create a category',
    });
    // Opening it, or scrolling its list, never focuses the search (so no keyboard)
    expect(document.activeElement).not.toBe(search);
    fireEvent.scroll(categories, { target: { scrollTop: 400 } });
    drag(categories);
    expect(document.activeElement?.tagName).not.toBe('INPUT');
    // A tap on it does; dragging the list then puts the keyboard away
    await user.click(search);
    expect(document.activeElement).toBe(search);
    drag(categories);
    expect(document.activeElement).not.toBe(search);
    expect(screen.getByRole('dialog', { name: 'Category' })).toBe(categories);
  });

  test('the keyboard closing puts Add back as it was under the category sheet', async () => {
    const keyboard = withKeyboard();
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: /^For / }));
    const categories = await screen.findByRole('dialog', { name: 'Category' });
    const search = within(categories).getByRole('searchbox', {
      name: 'Find or create a category',
    });
    await user.click(search);
    keyboard.open();
    // While the keyboard is up the browser scrolls the page and Add's screen
    addScreen().scrollTop = 180;
    vi.stubGlobal('scrollY', 120);
    keyboard.close();
    expect(addScreen().scrollTop).toBe(0);
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
    // Still typing in the search, on the same sheet
    expect(document.activeElement).toBe(search);
    expect(screen.getByRole('dialog', { name: 'Category' })).toBe(categories);
  });

  test('the keyboard put away by leaving the Payee field puts Add back too', async () => {
    withKeyboard();
    vi.stubGlobal('scrollTo', vi.fn());
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: 'Payee Optional' }));
    const field = within(sheet('Payee')).getByRole('textbox', { name: 'Payee' });
    await user.click(field);
    addScreen().scrollTop = 240;
    act(() => field.blur());
    await waitFor(() => expect(addScreen().scrollTop).toBe(0));
  });

  test('the note typed in the card gets Add back in place once the keyboard closes', async () => {
    const keyboard = withKeyboard();
    vi.stubGlobal('scrollTo', vi.fn());
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('textbox', { name: 'Note' }));
    keyboard.open();
    addScreen().scrollTop = 300;
    keyboard.close();
    expect(addScreen().scrollTop).toBe(0);
  });
});
