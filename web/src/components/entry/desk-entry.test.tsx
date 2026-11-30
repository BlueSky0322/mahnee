// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ChangesBody, LedgerChange, Transaction } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import { MAX_NOTE, MAX_PAYEE } from '@shared/ledger';
import type { FakeServer, Within } from '../../testing/app';
import { addButton, fakeServer, pickCategory, renderApp, setupAppTests } from '../../testing/app';

// New entry on tablets and computers, in the phone's order: the note is typed in the card
// under From and For, and the payee is the last of Today, Repeat and Payee under the recent
// categories, opening a picker with a search and the payees used before. A phone keeps its
// own row of three. The figures and names are made up.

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
type Size = 'desktop' | 'tablet';
const SIZES: Size[] = ['desktop', 'tablet'];

async function openAdd(user: User) {
  await user.click(await addButton());
  return within(await screen.findByRole('form', { name: 'Add a transaction' }));
}

/** Types the amount: into a computer's field, or on a tablet's keypad */
async function typeAmount(user: User, form: Within, digits: string) {
  const keypad = form.queryByRole('group', { name: 'Keypad' });
  if (keypad == null) {
    await user.type(form.getByRole('textbox', { name: 'Amount' }), digits);
    return;
  }
  for (const k of digits) await user.click(within(keypad).getByRole('button', { name: k }));
}

const picker = () => within(screen.getByRole('dialog', { name: 'Payee' }));
const pickerGone = () => expect(screen.queryByRole('dialog', { name: 'Payee' })).toBeNull();

/** The buttons under the recent categories, as their text reads */
const optionTexts = (form: Within) =>
  Array.from(
    form.getByRole('button', { name: /^Repeat/ }).parentElement!.querySelectorAll('button'),
    (b) => b.textContent,
  );

describe.each(SIZES)('New entry on a %s', (size) => {
  test('the note is typed in the card, under From and For, and the payee is not', async () => {
    renderApp(withWallet(), '/?accounts', { size });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const card = form.getByRole('button', { name: /^From Wallet/ }).parentElement!;
    const rows = Array.from(card.children);
    const note = within(card).getByRole('textbox', { name: 'Note' });
    // From, For, then the note as the card's third row
    expect(rows.indexOf(note.closest('label')!)).toBe(2);
    expect(rows).toHaveLength(3);
    expect(note.getAttribute('placeholder')).toBe('Optional');
    expect(note.getAttribute('maxlength')).toBe(String(MAX_NOTE));
    expect(within(card).queryByRole('textbox', { name: 'Payee' })).toBeNull();
    expect(form.queryByRole('combobox', { name: 'Payee' })).toBeNull();
    // Under the chips: Today, Repeat and Payee, and no Note button
    expect(form.getByRole('radiogroup', { name: 'Recent categories' })).toBeTruthy();
    expect(optionTexts(form)).toEqual(['Today', 'Repeat', 'Payee']);
    expect(form.queryByRole('button', { name: 'Note' })).toBeNull();
    // Not the phone's row of three
    expect(form.queryByRole('button', { name: /^Date / })).toBeNull();
    expect(form.queryByRole('button', { name: 'Payee Optional' })).toBeNull();
  });

  test('Payee opens the picker with the payees used before; one picked shows on it, and Save sends it with the note', async () => {
    renderApp(withWallet(), '/?accounts', { size });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const button = form.getByRole('button', { name: 'Payee' });
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await user.click(button);
    const payees = picker();
    expect(payees.getByRole('textbox', { name: 'Payee' }).getAttribute('maxlength')).toBe(
      String(MAX_PAYEE),
    );
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const used = await payees.findByRole('group', { name: 'Used before' });
    expect(
      within(used)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Kedai Runcit', 'Kopi Corner']);
    await user.click(within(used).getByRole('button', { name: 'Kopi Corner' }));
    pickerGone();
    const chosen = form.getByRole('button', { name: 'Payee Kopi Corner' });
    expect(chosen.textContent).toBe('Kopi Corner');
    expect(optionTexts(form)).toEqual(['Today', 'Repeat', 'Kopi Corner']);

    await user.type(form.getByRole('textbox', { name: 'Note' }), 'two kopi');
    await typeAmount(user, form, '6');
    await user.click(form.getByRole('button', { name: /^Save RM 6\.00/ }));
    await waitFor(() => expect(added()).toBeDefined());
    expect(added()!.transaction).toMatchObject({
      amountCents: 600,
      payee: 'Kopi Corner',
      note: 'two kopi',
    });
  });

  test('typing narrows the payees used before, and Enter takes what is typed', async () => {
    renderApp(withWallet(), '/?accounts', { size });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: 'Payee' }));
    const field = picker().getByRole('textbox', { name: 'Payee' });
    await user.click(field);
    await user.type(field, 'kedai');
    const used = await picker().findByRole('group', { name: 'Used before' });
    expect(
      within(used)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Kedai Runcit']);
    await user.type(field, ' Baru{Enter}');
    pickerGone();
    // Enter takes the payee, it doesn't save the entry
    expect(screen.getByRole('form', { name: 'Add a transaction' })).toBeTruthy();
    expect(added()).toBeUndefined();
    expect(form.getByRole('button', { name: 'Payee kedai Baru' })).toBeTruthy();
  });

  test('a payee picked after the category still offers its category for a new one', async () => {
    renderApp(withWallet(), '/?accounts', { size });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: /^For / }));
    await pickCategory('Transport');
    await user.click(form.getByRole('button', { name: 'Payee' }));
    await user.click(await picker().findByRole('button', { name: 'Kedai Runcit' }));
    await user.click(form.getByRole('button', { name: /^For Transport/ }));
    await user.type(await screen.findByLabelText('Find or create a category'), 'Snacks');
    const under = await screen.findByRole('option', { name: /^Under Groceries/ });
    expect(within(under).getByText('Kedai Runcit was in Groceries')).toBeTruthy();
  });

  test('Esc closes the picker first, keeping what was typed, then Add', async () => {
    renderApp(withWallet(), '/?accounts', { size });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: 'Payee' }));
    const field = picker().getByRole('textbox', { name: 'Payee' });
    await user.click(field);
    await user.type(field, 'Pasar');
    await user.keyboard('{Escape}');
    pickerGone();
    expect(screen.getByRole('form', { name: 'Add a transaction' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Payee Pasar' })).toBeTruthy();
    // Focus goes back to Payee, so the next Esc closes Add, keeping the draft
    await waitFor(() =>
      expect(document.activeElement).toBe(form.getByRole('button', { name: 'Payee Pasar' })),
    );
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('form', { name: 'Add a transaction' })).toBeNull(),
    );
    const again = await openAdd(user);
    expect(again.getByRole('button', { name: 'Payee Pasar' })).toBeTruthy();
  });

  test('the draft keeps the note and the payee', async () => {
    renderApp(withWallet(), '/?accounts', { size });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let form = await openAdd(user);
    await user.type(form.getByRole('textbox', { name: 'Note' }), 'for the week');
    await user.click(form.getByRole('button', { name: 'Payee' }));
    await user.click(await picker().findByRole('button', { name: 'Kedai Runcit' }));
    await user.click(form.getByRole('button', { name: 'Keep draft and close' }));
    await waitFor(() =>
      expect(screen.queryByRole('form', { name: 'Add a transaction' })).toBeNull(),
    );
    form = await openAdd(user);
    expect(form.getByRole('textbox', { name: 'Note' })).toHaveProperty('value', 'for the week');
    expect(form.getByRole('button', { name: 'Payee Kedai Runcit' })).toBeTruthy();
    expect(form.getByText('Draft kept from last time')).toBeTruthy();
  });
});

describe('New entry on a computer', () => {
  test('opening Payee puts the cursor in its search at once', async () => {
    renderApp(withWallet(), '/?accounts');
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.click(form.getByRole('button', { name: 'Payee' }));
    await picker().findByRole('group', { name: 'Used before' });
    await waitFor(() =>
      expect(document.activeElement).toBe(picker().getByRole('textbox', { name: 'Payee' })),
    );
    // Typed and taken with Enter, straight from the keyboard
    await user.keyboard('Tealive{Enter}');
    pickerGone();
    expect(form.getByRole('button', { name: 'Payee Tealive' })).toBeTruthy();
  });

  test('Tab goes amount, From, For, Note, the chips, Today, Repeat, Payee, then Save', async () => {
    renderApp(withWallet(), '/?accounts');
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const amount = form.getByRole('textbox', { name: 'Amount' });
    await waitFor(() => expect(document.activeElement).toBe(amount));
    await user.keyboard('12');
    const chips = within(form.getByRole('radiogroup', { name: 'Recent categories' })).getAllByRole(
      'radio',
    );
    const stops: (Element | null)[] = [];
    for (let i = 0; i < 9 + chips.length; i++) {
      await user.tab();
      stops.push(document.activeElement);
    }
    expect(stops).toEqual([
      form.getByRole('button', { name: /^From Wallet/ }),
      form.getByRole('button', { name: /^For / }),
      form.getByRole('textbox', { name: 'Note' }),
      ...chips,
      form.getByRole('button', { name: 'Today' }),
      form.getByRole('button', { name: 'Repeat' }),
      form.getByRole('button', { name: 'Payee' }),
      form.getByRole('button', { name: /^Keep draft(?! and close)/ }),
      form.getByRole('button', { name: /^Save RM 12\.00/ }),
      // Round the dialog to its first stop
      form.getByRole('button', { name: 'Keep draft and close' }),
    ]);
  });

  test('Enter in the note saves what can be saved', async () => {
    renderApp(withWallet(), '/?accounts');
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await user.keyboard('9');
    await user.type(form.getByRole('textbox', { name: 'Note' }), 'lunch{Enter}');
    await waitFor(() => expect(added()).toBeDefined());
    expect(added()!.transaction).toMatchObject({ amountCents: 900, note: 'lunch', payee: null });
  });
});

describe('a phone keeps its own New entry', () => {
  test('the note in the card, and Date, Repeat and Payee as a row of three', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const card = form.getByRole('button', { name: /^From Wallet/ }).parentElement!;
    expect(within(card).getByRole('textbox', { name: 'Note' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Date Today' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Repeat Never' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Payee Optional' })).toBeTruthy();
    // None of the tablet's and computer's buttons
    expect(form.queryByRole('button', { name: 'Today' })).toBeNull();
    expect(form.queryByRole('button', { name: 'Repeat' })).toBeNull();
    expect(form.queryByRole('button', { name: 'Payee' })).toBeNull();
    // Its Payee sheet waits for a tap on the field while there are payees to pick from
    await user.click(form.getByRole('button', { name: 'Payee Optional' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Payee' }));
    await sheet.findByRole('group', { name: 'Used before' });
    expect(document.activeElement).not.toBe(sheet.getByRole('textbox', { name: 'Payee' }));
    expect(sheet.getByRole('button', { name: 'Entry' })).toBeTruthy();
  });
});
