// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import type { ChangesBody, LedgerChange, Transaction } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import type { FakeServer } from '../../testing/app';
import { fakeServer, renderApp, setupAppTests, startSelecting } from '../../testing/app';

// Duplicate, on Activity: an entry's editor (a phone's sheet, a computer's pane) and the
// bar for what's ticked each offer it, asking which day the copy goes on (today, or the
// entry's own), and the copy is a new entry through the ledger, with Undo. On a phone the
// editor's actions stay at the sheet's foot, without keys to press. Every figure and name
// here is this file's own.

setupAppTests();

const WALLET = 'a'.repeat(16);
const FOOD = DEFAULT_CATEGORIES.find((c) => c.name === 'Food')!.id;

beforeEach(() => {
  // Tuesday 10 November 2026, in the device's own time
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 10, 10, 0, 0));
  return () => vi.useRealTimers();
});

let seeded = 0;
function seed(server: FakeServer, t: Partial<Transaction>) {
  seeded++;
  server.transactions.push({
    id: seeded.toString(16).padStart(16, '0'),
    kind: 'expense',
    accountId: WALLET,
    toAccountId: null,
    amountCents: 100,
    categoryId: FOOD,
    payee: null,
    note: null,
    date: '2026-11-01',
    createdAt: seeded,
    ...t,
  });
}

/** A Wallet with "Kopi" RM 4.50 on Nov 3 and "Nasi" RM 12.00 on Nov 5, both Food */
function withTwo() {
  const server = fakeServer();
  server.accounts.push({
    id: WALLET,
    name: 'Wallet',
    kind: 'cash',
    currency: 'MYR',
    openingCents: 10_000,
    position: 0,
    archived: false,
  });
  server.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  seed(server, { date: '2026-11-03', amountCents: 450, payee: 'Kopi', note: 'with Mei' });
  seed(server, { date: '2026-11-05', amountCents: 1_200, payee: 'Nasi' });
  return server;
}

/** Every change each save carried, in order */
const sentChanges = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([path, init]) => path === '/api/changes' && init?.method === 'POST')
    .flatMap(([, init]) => (JSON.parse(init!.body as string) as ChangesBody).changes);
const added = () =>
  sentChanges().filter(
    (c): c is Extract<LedgerChange, { op: 'addTransaction' }> => c.op === 'addTransaction',
  );

const copiesOf = (server: FakeServer, payee: string) =>
  server.transactions.filter((t) => t.payee === payee);

type Size = 'phone' | 'desktop';

/** Opens Activity on this month, then the entry paid to `payee` in its editor */
async function openEntry(server: FakeServer, size: Size, payee: string) {
  renderApp(server, '/?activity', { size });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await screen.findByRole('heading', { name: 'Activity', level: 1 });
  if (size === 'phone') {
    await user.click(await screen.findByRole('button', { name: new RegExp(`^${payee}, `) }));
    return { user, editor: within(await screen.findByRole('dialog', { name: payee })) };
  }
  await user.click(await screen.findByRole('cell', { name: new RegExp(`^${payee}`) }));
  return {
    user,
    editor: within(await screen.findByRole('complementary', { name: new RegExp(`^${payee}, `) })),
  };
}

describe('duplicating an entry from its editor', () => {
  test.each(['phone', 'desktop'] as const)('to today, with Undo (%s)', async (size) => {
    const server = withTwo();
    const { user, editor } = await openEntry(server, size, 'Kopi');
    await user.click(editor.getByRole('button', { name: 'Duplicate' }));
    const ask = within(await screen.findByRole('dialog', { name: /^Duplicate Kopi/ }));
    // Today, or the entry's own day
    expect(ask.getAllByRole('button').map((b) => b.textContent)).toEqual(
      expect.arrayContaining(['Today', 'Tue, Nov 3']),
    );
    await user.click(ask.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(copiesOf(server, 'Kopi')).toHaveLength(2));
    const copy = copiesOf(server, 'Kopi').find((t) => t.date === '2026-11-10')!;
    expect(copy).toMatchObject({
      kind: 'expense',
      accountId: WALLET,
      categoryId: FOOD,
      amountCents: 450,
      note: 'with Mei',
    });
    expect(copy.id).not.toBe(copiesOf(server, 'Kopi').find((t) => t.date === '2026-11-03')!.id);
    // Undo takes the copy out again, leaving the one it was made from
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(copiesOf(server, 'Kopi').map((t) => t.date)).toEqual(['2026-11-03']),
    );
  });

  test('to its own day', async () => {
    const server = withTwo();
    const { user, editor } = await openEntry(server, 'phone', 'Kopi');
    await user.click(editor.getByRole('button', { name: 'Duplicate' }));
    const ask = within(await screen.findByRole('dialog', { name: /^Duplicate Kopi/ }));
    await user.click(ask.getByRole('button', { name: 'Tue, Nov 3' }));
    expect(await screen.findByText('Duplicated Kopi to Tue, Nov 3')).toBeTruthy();
    await waitFor(() =>
      expect(copiesOf(server, 'Kopi').map((t) => t.date)).toEqual(['2026-11-03', '2026-11-03']),
    );
  });

  test('Back closes only the question, and nothing is copied', async () => {
    const server = withTwo();
    const { user, editor } = await openEntry(server, 'phone', 'Kopi');
    await user.click(editor.getByRole('button', { name: 'Duplicate' }));
    await screen.findByRole('dialog', { name: /^Duplicate Kopi/ });
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /^Duplicate Kopi/ })).toBeNull(),
    );
    expect(screen.getByRole('dialog', { name: 'Kopi' })).toBeTruthy();
    expect(added()).toEqual([]);
  });

  test('offline, the copy shows at once and is saved once when back', async () => {
    const server = withTwo();
    const { user, editor } = await openEntry(server, 'phone', 'Kopi');
    server.health = 'unreachable';
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    onTestFinished(() => onLine.mockRestore());
    act(() => void window.dispatchEvent(new Event('offline')));
    await user.click(editor.getByRole('button', { name: 'Duplicate' }));
    const ask = within(await screen.findByRole('dialog', { name: /^Duplicate Kopi/ }));
    await user.click(ask.getByRole('button', { name: 'Today' }));
    expect(copiesOf(server, 'Kopi')).toHaveLength(1);
    server.health = 'up';
    onLine.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(copiesOf(server, 'Kopi')).toHaveLength(2), { timeout: 8000 });
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(copiesOf(server, 'Kopi')).toHaveLength(2);
  });
});

describe('duplicating what is ticked', () => {
  test.each(['phone', 'desktop'] as const)(
    'every one, on their own days, in one go (%s)',
    async (size) => {
      const server = withTwo();
      renderApp(server, '/?activity', { size });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await screen.findByRole('heading', { name: 'Activity', level: 1 });
      await screen.findAllByText('Nasi');
      await startSelecting();
      for (const box of await screen.findAllByRole('checkbox', { name: /^(Kopi|Nasi)/ })) {
        await user.click(box);
      }
      await user.click(
        within(screen.getByRole('region', { name: 'Selected' })).getByRole('button', {
          name: 'Duplicate',
        }),
      );
      const ask = within(await screen.findByRole('dialog', { name: 'Duplicate 2 entries' }));
      await user.click(ask.getByRole('button', { name: 'Their own days' }));
      expect(await screen.findByText('Duplicated 2 entries to Their own days')).toBeTruthy();
      await waitFor(() => expect(server.transactions).toHaveLength(4));
      expect(copiesOf(server, 'Kopi').map((t) => t.date)).toEqual(['2026-11-03', '2026-11-03']);
      expect(copiesOf(server, 'Nasi').map((t) => t.date)).toEqual(['2026-11-05', '2026-11-05']);
      // One request carried both
      const posts = vi
        .mocked(fetch)
        .mock.calls.filter(([path, init]) => path === '/api/changes' && init?.method === 'POST');
      expect(posts).toHaveLength(1);
    },
  );
});

describe('a phone’s editor', () => {
  test('keeps Delete, Duplicate and Save at the sheet’s foot, with no keys to press', async () => {
    const server = withTwo();
    const { editor } = await openEntry(server, 'phone', 'Kopi');
    const save = editor.getByRole('button', { name: 'Save' });
    const actions = save.parentElement!;
    expect(actions.closest('[data-save-in-view]')?.getAttribute('data-save-in-view')).toBe('sheet');
    expect([...actions.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Delete',
      'Duplicate',
      'Save',
    ]);
    expect(document.querySelector('kbd')).toBeNull();
    expect(editor.queryByText('Enter')).toBeNull();
  });

  test('a computer still shows Enter beside Save', async () => {
    const server = withTwo();
    const { editor } = await openEntry(server, 'desktop', 'Kopi');
    expect(editor.getByRole('button', { name: 'Save' }).querySelector('kbd')?.textContent).toBe(
      'Enter',
    );
  });
});
