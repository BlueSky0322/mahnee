// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ChangesBody, LedgerChange } from '@shared/api';
import type { FakeServer, Within } from '../../testing/app';
import {
  addButton,
  dayShown,
  fakeServer,
  openDay,
  payeeShown,
  pickDay,
  pickRepeat,
  renderApp,
  repeatShown,
  resizeScreen,
  setupAppTests,
  typeNote,
  typePayee,
} from '../../testing/app';

// New entry keeps the payee and note separate. On a phone the note is typed in the card
// and the day, Repeat and the payee are a row of three; a short phone shows them all with
// the keypad and Save, leaving the recent categories to For. Tablets and computers keep
// Today, Repeat and Note under the card. The figures and names are made up.

setupAppTests();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 7, 19, 10, 0));
});
afterEach(() => vi.useRealTimers());

const WALLET = 'a'.repeat(16);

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
  return server;
}

const sentChanges = (): LedgerChange[] =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([path, init]) => path === '/api/changes' && init?.method === 'POST')
    .flatMap(([, init]) => (JSON.parse(init!.body as string) as ChangesBody).changes);

async function openAdd(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await addButton());
  return within(await screen.findByRole('form', { name: 'Add a transaction' }));
}

async function tap(user: ReturnType<typeof userEvent.setup>, form: Within, keys: string) {
  const keypad = within(form.getByRole('group', { name: 'Keypad' }));
  for (const k of keys) await user.click(keypad.getByRole('button', { name: k }));
}

const added = () =>
  sentChanges().find(
    (c): c is Extract<LedgerChange, { op: 'addTransaction' }> => c.op === 'addTransaction',
  );

describe('the payee and the note', () => {
  test.each(['phone', 'tablet', 'desktop'] as const)(
    'the field for who was paid is labelled Payee, and the note is its own (%s)',
    async (size) => {
      renderApp(withWallet(), '/?accounts', { size });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const form = await openAdd(user);
      expect(form.queryByLabelText('Payee or note')).toBeNull();
      await typePayee(form, 'Grab');
      await typeNote(form, 'to the airport');
      expect(payeeShown(form)).toBe('Grab');
      if (size === 'desktop') await user.type(form.getByRole('textbox', { name: 'Amount' }), '18');
      else await tap(user, form, '18');
      await user.click(form.getByRole('button', { name: /^Save / }));
      await waitFor(() => expect(added()).toBeDefined());
      expect(added()!.transaction).toMatchObject({
        amountCents: 1_800,
        payee: 'Grab',
        note: 'to the airport',
      });
    },
  );
});

describe('a short phone', () => {
  test('the note, day, Repeat and payee show with the keypad, and keep their values', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'short-phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    expect(form.getByRole('status', { name: 'Amount, RM 0.00' })).toBeTruthy();
    expect(form.getByRole('button', { name: /^From Wallet/ })).toBeTruthy();
    expect(form.getByRole('button', { name: /^For / })).toBeTruthy();
    expect(form.getByRole('group', { name: 'Keypad' })).toBeTruthy();
    expect(form.getByRole('button', { name: 'Type an amount' })).toBeTruthy();
    // Nothing folds: no Details, and the recent categories are For's to show
    expect(form.queryByRole('button', { name: /^Details/ })).toBeNull();
    expect(form.queryByRole('radiogroup', { name: 'Recent categories' })).toBeNull();

    await typePayee(form, 'Tealive');
    await pickRepeat(form, 'Monthly');
    await typeNote(form, 'with Ana');
    expect(payeeShown(form)).toBe('Tealive');
    expect(repeatShown(form)).toBe('Monthly');

    await tap(user, form, '9');
    await user.click(form.getByRole('button', { name: /^Save / }));
    await waitFor(() => expect(added()).toBeDefined());
    expect(added()!.transaction).toMatchObject({
      amountCents: 900,
      payee: 'Tealive',
      note: 'with Ana',
    });
    expect(sentChanges().some((c) => c.op === 'addRecurring')).toBe(true);
  });

  test('a day picked is saved, and said on its row', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'short-phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    await pickDay(form, '2026-08-17');
    expect(dayShown(form)).toMatch(/^Mon, (17 Aug|Aug 17)$/);
    await tap(user, form, '5');
    await user.click(form.getByRole('button', { name: /^Save / }));
    await waitFor(() => expect(added()).toBeDefined());
    expect(added()!.transaction).toMatchObject({ amountCents: 500, date: '2026-08-17' });
  });
});

describe('what each size shows, kept steady', () => {
  test('a tablet on its side, short as it is, keeps the payee in the card', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'tablet-landscape' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    expect(form.queryByRole('button', { name: /^Details/ })).toBeNull();
    expect(form.getByLabelText('Payee')).toBeTruthy();
    expect(form.getByRole('button', { name: 'Note' })).toBeTruthy();
  });

  test('the screen growing or shrinking (bars, the keyboard) never takes the note away while typing', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const note = form.getByRole('textbox', { name: 'Note' });
    await user.type(note, 'Te');
    resizeScreen('short-phone');
    expect(form.getByRole('textbox', { name: 'Note' })).toBe(note);
    expect(document.activeElement).toBe(note);
    await user.type(note, 'alive');
    expect(note).toHaveProperty('value', 'Tealive');
  });

  test('a day that can’t be saved is said in its sheet, on its row and on Save', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'short-phone' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const field = await openDay(form);
    await user.clear(field);
    await user.type(field, '1999-12-31');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(field.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Pick a day from 2000 up to today',
    );
    await user.click(screen.getByRole('button', { name: 'Entry' }));
    expect(dayShown(form)).toBe('Pick a day');
    await tap(user, form, '5');
    expect(form.getByRole('button', { name: 'Pick a day from 2000 up to today' })).toBeTruthy();
  });

  test('on a tablet, Note puts the cursor in its field, and a note typed stays in view', async () => {
    renderApp(withWallet(), '/?accounts', { size: 'tablet' });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const form = await openAdd(user);
    const noteButton = form.getByRole('button', { name: 'Note' });
    await user.click(noteButton);
    const note = form.getByRole('textbox', { name: 'Note' });
    expect(document.activeElement).toBe(note);
    await user.type(note, 'birthday');
    // With something in it, Note doesn't hide it: it goes back to the field
    await user.click(noteButton);
    expect(form.getByRole('textbox', { name: 'Note' })).toHaveProperty('value', 'birthday');
    expect(document.activeElement).toBe(form.getByRole('textbox', { name: 'Note' }));
    expect(noteButton.getAttribute('aria-expanded')).toBe('true');
  });
});
