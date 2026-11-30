// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Transaction } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import type { FakeServer } from '../../testing/app';
import { fakeServer, renderApp, setupAppTests } from '../../testing/app';

// Activity on a computer opens to read: a plain register with no tick boxes, no keys
// spelled out and no category to change in each row. A click (or Enter on the row J, K or
// the arrows moved to) opens the entry. Select, X, Shift-, Ctrl- or Cmd-click, or a drag
// starts ticking rows, with a bar of what's ticked and what to do with it; Done or Esc
// stops, after Esc has put away a message. C still changes a row's category.

setupAppTests();

const WALLET = 'a'.repeat(16);
const PARKING = 'b'.repeat(16);
const id = (name: string) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id;
const PARKING_NAME = 'Parking at Pavilion basement 🅿️';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 10, 30, 14, 0, 0));
  return () => vi.useRealTimers();
});

/**
 * A Wallet and four this month, newest first: Kopi (Nov 30, 11:52 AM, Food), Pavilion
 * (Nov 29 at midnight, under Transport), Bakery (Nov 28, no time) and Florist (Nov 27)
 */
function withFour(): FakeServer {
  const server = fakeServer();
  server.accounts.push({
    id: WALLET,
    name: 'Wallet',
    kind: 'cash',
    currency: 'MYR',
    openingCents: 0,
    position: 0,
    archived: false,
  });
  server.categories = [
    ...DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    {
      id: PARKING,
      name: PARKING_NAME,
      kind: 'expense',
      parentId: id('Transport'),
      position: 0,
      archived: false,
    },
  ];
  const rows: [string, string, string | null, string][] = [
    ['Florist', '2026-11-27', null, id('Other')],
    ['Bakery', '2026-11-28', null, id('Other')],
    ['Pavilion', '2026-11-29', '00:00', PARKING],
    ['Kopi', '2026-11-30', '11:52', id('Food')],
  ];
  rows.forEach(([payee, date, time, categoryId], i) =>
    server.transactions.push({
      id: (i + 1).toString(16).padStart(16, 'd'),
      kind: 'expense',
      accountId: WALLET,
      toAccountId: null,
      amountCents: 100 * (i + 1),
      categoryId,
      payee,
      note: null,
      date,
      time,
      createdAt: i + 1,
    } satisfies Transaction),
  );
  return server;
}

const table = () => within(screen.getByRole('table', { name: 'Transactions' }));
const row = (payee: string) => table().getByRole('button', { name: payee }).closest('tr')!;
/** A row's day cell: on the row, not on its payee or tick box */
const dayCell = (payee: string) =>
  [...row(payee).querySelectorAll('td')].find((td) => td.querySelector('button, input') == null)!;
const ticks = () => table().queryAllByRole('checkbox');
const tickedPayees = () =>
  ticks()
    .filter((box) => (box as HTMLInputElement).checked && box.closest('tbody') != null)
    .map((box) => box.closest('tr')!.querySelector('button')!.textContent);
const bar = () => screen.queryByRole('region', { name: 'Selected' });
/** The entry open beside the register, by its name, or null (the sidebar is outside main) */
const pane = () =>
  within(screen.getByRole('main')).queryByRole('complementary')?.getAttribute('aria-label') ?? null;

async function start(size: 'desktop' | 'laptop' = 'desktop', path = '/?activity') {
  renderApp(withFour(), path, { size });
  await within(await screen.findByRole('table', { name: 'Transactions' })).findByRole('button', {
    name: 'Kopi',
  });
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
}

describe('read first', () => {
  test('no tick boxes, no keys spelled out, no category to change in a row, nothing open', async () => {
    await start();
    expect(ticks()).toHaveLength(0);
    expect(bar()).toBeNull();
    expect(screen.queryByText('Select all 4', { exact: false })).toBeNull();
    expect(screen.queryByText('move')).toBeNull();
    expect(screen.queryByText('tick')).toBeNull();
    expect(
      table()
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Date', 'Payee and note', 'Category', 'Account', 'Amount']);
    // The only buttons in the rows open them, each named by its payee
    expect(
      table()
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Kopi', 'Pavilion', 'Bakery', 'Florist']);
    // A category is its name, in full
    const parking = row('Pavilion').querySelectorAll('td')[2];
    expect(parking.textContent).toBe(`Transport › ${PARKING_NAME}`);
    expect(within(parking).getByTitle(`Transport › ${PARKING_NAME}`)).toBeTruthy();
    expect(pane()).toBeNull();
    expect(window.location.search).toBe('?activity');
  });

  test('the day is whole, with its time when it has one, and none at midnight', async () => {
    await start();
    expect(dayCell('Kopi').textContent).toBe('Nov 30, 11:52 AM');
    expect(dayCell('Pavilion').textContent).toBe('Nov 29');
    expect(dayCell('Bakery').textContent).toBe('Nov 28');
  });

  test('the keys are a click away in the header', async () => {
    const user = await start();
    await user.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));
    const keys = within(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' }));
    expect(keys.getByText('Move between entries')).toBeTruthy();
    expect(keys.getByText('Open the entry')).toBeTruthy();
    expect(keys.getByText('Tick it, to change or delete several')).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('view, then edit', () => {
  test('a click opens the entry beside the register; Close or Esc closes it', async () => {
    const user = await start();
    await user.click(dayCell('Bakery'));
    expect(pane()).toBe('Bakery, Nov 28');
    expect(row('Bakery').getAttribute('aria-selected')).toBe('true');
    expect(ticks()).toHaveLength(0);
    const open = within(within(screen.getByRole('main')).getByRole('complementary'));
    await user.click(open.getByRole('button', { name: 'Close' }));
    expect(pane()).toBeNull();
    await user.click(table().getByRole('button', { name: 'Florist' }));
    expect(pane()).toBe('Florist, Nov 27');
    await user.keyboard('{Escape}');
    expect(pane()).toBeNull();
  });

  test('J, K and the arrows move between rows without opening one; Enter opens it', async () => {
    const user = await start();
    await user.keyboard('j');
    expect(document.activeElement).toBe(table().getByRole('button', { name: 'Kopi' }));
    await user.keyboard('jj');
    expect(document.activeElement).toBe(table().getByRole('button', { name: 'Bakery' }));
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(table().getByRole('button', { name: 'Pavilion' }));
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(document.activeElement).toBe(table().getByRole('button', { name: 'Florist' }));
    expect(pane()).toBeNull();
    await user.keyboard('k{Enter}');
    expect(pane()).toBe('Bakery, Nov 28');
    // Open, the keys show each row they move to
    await user.keyboard('k');
    expect(pane()).toBe('Pavilion, Nov 29, 12:00 AM');
  });

  test('on a smaller laptop, a click opens the entry in a dialog, as before', async () => {
    const user = await start('laptop');
    await user.click(dayCell('Bakery'));
    expect(await screen.findByRole('dialog', { name: 'Bakery' })).toBeTruthy();
    expect(ticks()).toHaveLength(0);
  });
});

describe('selecting', () => {
  test('Select shows the tick boxes and the bar; Done hides them and lets the ticks go', async () => {
    const user = await start();
    await user.click(screen.getByRole('button', { name: 'Select' }));
    expect(window.location.search).toBe('?activity&select');
    expect(ticks()).toHaveLength(5);
    const selected = within(bar()!);
    expect(selected.getByText('0 selected')).toBeTruthy();
    expect(selected.getByRole('button', { name: 'Select all 4' })).toBeTruthy();
    expect(selected.getByRole('button', { name: 'Change category' })).toHaveProperty(
      'disabled',
      true,
    );
    await user.click(within(row('Kopi')).getByRole('checkbox'));
    await user.click(within(row('Bakery')).getByRole('checkbox'));
    expect(selected.getByText('2 selected')).toBeTruthy();
    expect(bar()!.textContent).toContain('Net −RM 6.00');
    expect(selected.getByRole('button', { name: 'Delete 2' })).toBeTruthy();
    // A plain click still opens the row, and ticks nothing
    await user.click(dayCell('Florist'));
    expect(pane()).toBe('Florist, Nov 27');
    expect(tickedPayees()).toEqual(['Kopi', 'Bakery']);

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(ticks()).toHaveLength(0);
    expect(bar()).toBeNull();
    expect(window.location.search).toBe('?activity');
    await user.click(screen.getByRole('button', { name: 'Select' }));
    expect(tickedPayees()).toEqual([]);
  });

  test('X ticks the row the keys are on, and starts selecting', async () => {
    const user = await start();
    await user.keyboard('jjx');
    expect(tickedPayees()).toEqual(['Pavilion']);
    expect(within(bar()!).getByText('1 selected')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
    await user.keyboard('jx');
    expect(tickedPayees()).toEqual(['Pavilion', 'Bakery']);
  });

  test('Shift-click, Ctrl-click and Cmd-click start selecting, opening nothing', async () => {
    const user = await start();
    await user.keyboard('{Shift>}');
    await user.click(dayCell('Pavilion'));
    await user.keyboard('{/Shift}');
    expect(tickedPayees()).toEqual(['Pavilion']);
    expect(bar()).not.toBeNull();
    expect(pane()).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Done' }));

    for (const key of ['Control', 'Meta']) {
      await user.keyboard(`{${key}>}`);
      await user.click(dayCell('Bakery'));
      await user.keyboard(`{/${key}}`);
      expect(tickedPayees()).toEqual(['Bakery']);
      expect(pane()).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Done' }));
    }
    expect(ticks()).toHaveLength(0);
  });

  test('a drag over rows starts selecting with them ticked', async () => {
    await start();
    const mouse = { pointerType: 'mouse', pointerId: 1, button: 0, clientX: 200 };
    fireEvent.pointerDown(dayCell('Kopi'), { ...mouse, clientY: 260 });
    fireEvent.pointerMove(dayCell('Pavilion'), { ...mouse, clientY: 300 });
    fireEvent.pointerMove(dayCell('Bakery'), { ...mouse, clientY: 340 });
    fireEvent.pointerUp(dayCell('Bakery'), { ...mouse, clientY: 340 });
    expect(tickedPayees()).toEqual(['Kopi', 'Pavilion', 'Bakery']);
    expect(within(bar()!).getByText('3 selected')).toBeTruthy();
    expect(pane()).toBeNull();
  });

  test('Esc puts the message away first, then stops selecting', async () => {
    const user = await start();
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(within(row('Florist')).getByRole('checkbox'));
    await user.click(within(bar()!).getByRole('button', { name: 'Change category' }));
    const sheet = within(await screen.findByRole('dialog'));
    await user.click(
      within(sheet.getByRole('radiogroup', { name: 'Move to' })).getByRole('radio', {
        name: 'Food',
      }),
    );
    await user.click(sheet.getByRole('button', { name: 'Move 1 to Food' }));
    expect(await screen.findByText('Moved 1 to Food')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Still selecting, the moved one let go
    expect(within(bar()!).getByText('0 selected')).toBeTruthy();
    await user.click(within(row('Bakery')).getByRole('checkbox'));
    act(() => table().getByRole('button', { name: 'Kopi' }).focus());

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByText('Moved 1 to Food')).toBeNull());
    expect(tickedPayees()).toEqual(['Bakery']);
    expect(bar()).not.toBeNull();

    await user.keyboard('{Escape}');
    expect(bar()).toBeNull();
    expect(ticks()).toHaveLength(0);
    expect(window.location.search).toBe('?activity');
  });
});

describe('changing a category', () => {
  test('of one ticked row, from the bar', async () => {
    const server = withFour();
    renderApp(server, '/?activity', { size: 'desktop' });
    await within(await screen.findByRole('table', { name: 'Transactions' })).findByRole('button', {
      name: 'Kopi',
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(within(row('Bakery')).getByRole('checkbox'));
    await user.click(within(bar()!).getByRole('button', { name: 'Change category' }));
    const sheet = within(
      await screen.findByRole('dialog', { name: 'Change the category of 1 entry' }),
    );
    expect(sheet.getByText('All Bakery, now in Other')).toBeTruthy();
    await user.click(
      within(sheet.getByRole('radiogroup', { name: 'Move to' })).getByRole('radio', {
        name: 'Food',
      }),
    );
    await user.click(sheet.getByRole('button', { name: 'Move 1 to Food' }));
    await waitFor(() =>
      expect(server.transactions.find((t) => t.payee === 'Bakery')?.categoryId).toBe(id('Food')),
    );
    expect(row('Bakery').querySelectorAll('td')[3].textContent).toBe('Food');
  });

  test('C changes the category of the row the keys are on, without selecting', async () => {
    const user = await start();
    await user.keyboard('jjjc');
    const sheet = within(
      await screen.findByRole('dialog', { name: 'Change the category of 1 entry' }),
    );
    expect(sheet.getByText('All Bakery, now in Other')).toBeTruthy();
    expect(bar()).toBeNull();
  });
});

describe('phones and tablets', () => {
  test.each(['phone', 'tablet'] as const)(
    'keep their list by day, with Select (%s)',
    async (size) => {
      renderApp(withFour(), '/?activity', { size });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      expect(await screen.findByRole('button', { name: /^Kopi, / })).toBeTruthy();
      expect(screen.queryByRole('table')).toBeNull();
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
      // Grouped by day, each under its heading
      expect(screen.getByRole('heading', { name: /^Today/ })).toBeTruthy();
      expect(screen.getByRole('heading', { name: /^Yesterday/ })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Keyboard shortcuts' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Select' }));
      expect(await screen.findByRole('heading', { name: '0 selected' })).toBeTruthy();
      expect(screen.getAllByRole('checkbox')).toHaveLength(4);
    },
  );
});
