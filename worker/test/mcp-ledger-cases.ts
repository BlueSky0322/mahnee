import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import type { Ledger } from '../../shared/api';
import { DEFAULT_CATEGORIES, OTHER_EXPENSE_ID } from '../../shared/categories';
import { ORGANISATION_SCOPE, TRANSACTION_SCOPE } from '../mcp/scopes';
import type { LocalWorker } from './local-worker';
import { read } from './mcp-oauth';

export function ledgerToolCases(
  getWorker: () => LocalWorker,
  connect: (email: string, scopes: string[], send?: typeof fetch) => Promise<Client>,
  seed: (email: string, changes: unknown[]) => Promise<void>,
) {
  let worker: LocalWorker;
  beforeAll(() => {
    worker = getWorker();
  });
  const id = (n: number) => n.toString(16).padStart(16, '0');
  const food = DEFAULT_CATEGORIES.find((c) => c.name === 'Food')!.id;
  const salary = DEFAULT_CATEGORIES.find((c) => c.name === 'Salary')!.id;

  describe('Reports and budgets', () => {
    const wallet = id(1);
    const bank = id(2);
    const groceries = id(3);
    const entry = (
      n: number,
      date: string,
      cents: number,
      kind: 'expense' | 'income' | 'transfer',
    ) => ({
      op: 'addTransaction',
      transaction: {
        id: id(n),
        accountId: wallet,
        toAccountId: kind === 'transfer' ? bank : null,
        categoryId: kind === 'expense' ? groceries : kind === 'income' ? salary : null,
        kind,
        date,
        amountCents: cents,
        payee: null,
        note: null,
      },
    });

    const basic = [
      {
        op: 'addAccount',
        account: { id: wallet, name: 'Daily wallet', kind: 'cash', openingCents: 10_000 },
      },
      {
        op: 'addAccount',
        account: { id: bank, name: 'Second account', kind: 'bank', openingCents: 0 },
      },
      {
        op: 'addCategory',
        category: { id: groceries, name: 'Market groceries', kind: 'expense', parentId: food },
      },
    ];

    it('reports exact inclusive dates and fills gaps across personal months without counting transfers', async () => {
      const owner = 'spending-report@example.test';
      await seed(owner, [
        ...basic,
        entry(10, '2025-09-24', 150, 'expense'),
        entry(11, '2025-09-25', 250, 'expense'),
        entry(12, '2025-09-27', 500, 'income'),
        entry(13, '2025-09-27', 600, 'transfer'),
        entry(14, '2025-09-28', 125, 'expense'),
        entry(15, '2025-11-25', 950, 'expense'),
      ]);
      expect(
        (await worker.call(owner, 'PATCH', '/api/me', { settings: { monthStartDay: 25 } })).status,
      ).toBe(200);
      const client = await connect(owner, [read]);
      const call = (name: string, args: Record<string, unknown>) =>
        client.callTool({ name, arguments: args });
      const report = await call('get_month_summary', { from: '2025-09-25', to: '2025-09-27' });
      expect(report.structuredContent).toEqual({
        firstDay: '2025-09-25',
        lastDay: '2025-09-27',
        currency: 'MYR',
        spentCents: 250,
        incomeCents: 500,
        leftCents: 250,
        spentByCategory: [
          { categoryId: groceries, categoryName: 'Market groceries', cents: 250, entries: 1 },
        ],
        incomeByCategory: [{ categoryId: salary, categoryName: 'Salary', cents: 500, entries: 1 }],
      });
      const history = await call('get_spending_history', {
        from: '2025-10',
        to: '2025-12',
        groupByCategory: true,
      });
      expect(history.structuredContent).toEqual({
        currency: 'MYR',
        months: [
          {
            month: '2025-10',
            firstDay: '2025-09-25',
            lastDay: '2025-10-24',
            spentCents: 375,
            spentByCategory: [
              {
                categoryId: groceries,
                categoryName: 'Market groceries',
                parentId: food,
                cents: 375,
                entries: 2,
              },
            ],
          },
          {
            month: '2025-11',
            firstDay: '2025-10-25',
            lastDay: '2025-11-24',
            spentCents: 0,
            spentByCategory: [],
          },
          {
            month: '2025-12',
            firstDay: '2025-11-25',
            lastDay: '2025-12-24',
            spentCents: 950,
            spentByCategory: [
              {
                categoryId: groceries,
                categoryName: 'Market groceries',
                parentId: food,
                cents: 950,
                entries: 1,
              },
            ],
          },
        ],
      });
      expect(
        (await call('get_month_summary', { from: '2025-09-25', to: '2025-09-24' })).isError,
      ).toBe(true);
      expect((await call('get_spending_history', { from: '2020-01', to: '2025-01' })).isError).toBe(
        true,
      );
    });

    it('writes independent one-month overrides and keeps later category and overall plans visible', async () => {
      const owner = 'budget-report@example.test';
      await seed(owner, [
        ...basic,
        entry(20, '2025-09-10', 1_800, 'expense'),
        entry(21, '2025-10-01', 1_200, 'expense'),
        entry(22, '2025-10-01', 500, 'transfer'),
        {
          op: 'setBudget',
          categoryId: food,
          fromMonth: '2025-10',
          amountCents: 5_000,
          carryOver: false,
        },
      ]);
      const client = await connect(owner, ['budgets:read', 'budgets:write']);
      const call = (name: string, args: Record<string, unknown>) =>
        client.callTool({ name, arguments: args });
      const set = (requestId: number, args: Record<string, unknown>) =>
        call('set_budget', { expectedAccount: owner, requestId: id(requestId), ...args });
      const list = (month: string) => call('list_budgets', { month });
      expect(
        (
          await set(201, {
            categoryId: food,
            month: '2025-09',
            amountCents: 4_000,
            period: 'every_month',
          })
        ).isError,
      ).toBeFalsy();
      expect(
        (
          await set(202, {
            month: '2025-09',
            amountCents: 10_000,
            period: 'every_month',
            carryOver: true,
          })
        ).isError,
      ).toBeFalsy();
      const cap = { month: '2025-10', amountCents: 4_500, period: 'one_month' };
      expect((await set(203, cap)).structuredContent).toEqual({
        ...cap,
        categoryId: null,
        carryOver: false,
      });
      expect((await set(203, cap)).isError).toBeFalsy();
      expect((await set(203, { ...cap, amountCents: 4_800 })).isError).toBe(true);
      expect((await list('2025-10')).structuredContent).toMatchObject({
        budgets: [
          {
            categoryId: null,
            period: 'one_month',
            spentCents: 1_200,
            availableCents: 4_500,
            leftCents: 3_300,
            recurring: { amountCents: 10_000, carryOver: true, lastMonthLeftCents: 8_200 },
          },
          {
            categoryId: food,
            categoryName: 'Food',
            period: 'every_month',
            spentCents: 1_200,
            amountCents: 5_000,
          },
        ],
      });
      const web = await worker.call(owner, 'GET', '/api/summary?month=2025-10');
      expect(web.data).toMatchObject({
        budgets: [
          { categoryId: 'overall', amountCents: 4_500, period: 'one_month' },
          { categoryId: food, amountCents: 5_000 },
        ],
      });
      expect((await set(204, { ...cap, amountCents: null })).isError).toBeFalsy();
      expect((await list('2025-10')).structuredContent).toMatchObject({
        budgets: [
          { categoryId: null, period: 'every_month', availableCents: 18_200, spentCents: 1_200 },
          { categoryId: food, amountCents: 5_000 },
        ],
      });
      expect(
        (await set(205, { ...cap, categoryId: food, amountCents: 3_100 })).isError,
      ).toBeFalsy();
      expect((await list('2025-10')).structuredContent).toMatchObject({
        budgets: [
          { categoryId: null, period: 'every_month' },
          {
            categoryId: food,
            period: 'one_month',
            amountCents: 3_100,
            recurring: { amountCents: 5_000 },
          },
        ],
      });
      expect((await list('2025-11')).structuredContent).toMatchObject({
        budgets: [
          { categoryId: null, availableCents: 27_000 },
          { categoryId: food, amountCents: 5_000 },
        ],
      });
    });
  });

  describe('Account and category management', () => {
    async function manage(email: string) {
      const client = await connect(email, [ORGANISATION_SCOPE]);
      return (name: string, args: Record<string, unknown>) =>
        client.callTool({ name, arguments: { expectedAccount: email, ...args } });
    }
    it('creates an account in its requested home currency and preserves its balance when renaming, archiving and restoring', async () => {
      const email = 'account-editor@example.test';
      const call = await manage(email);
      const create = {
        requestId: id(1),
        name: 'Travel card',
        kind: 'card',
        currency: 'MYR',
        openingBalanceCents: -1475,
      };
      const unrequested = await call('create_account', create);
      expect(unrequested).toMatchObject({
        isError: true,
        content: [{ text: expect.stringContaining('confirmedByUser') }],
      });
      const requested = { ...create, confirmedByUser: true };
      const refused = await call('create_account', { ...requested, currency: 'USD' });
      expect(refused).toMatchObject({
        isError: true,
        content: [{ text: expect.stringMatching(/currency/i) }],
      });
      expect((await worker.call<Ledger>(email, 'GET', '/api/accounts')).data.accounts).toEqual([]);
      expect((await call('create_account', requested)).structuredContent).toEqual({
        accountId: id(1),
        currency: 'MYR',
      });

      const archive = {
        requestId: id(2),
        id: id(1),
        name: 'Old wallet',
        kind: 'bank',
        archived: true,
      };
      const unconfirmed = await call('update_account', archive);
      expect(unconfirmed).toMatchObject({
        isError: true,
        content: [{ text: expect.stringMatching(/confirmArchive/) }],
      });
      const accounts = async () =>
        (await worker.call<Ledger>(email, 'GET', '/api/accounts')).data.accounts;
      expect(await accounts()).toMatchObject([
        { name: 'Travel card', kind: 'card', archived: false },
      ]);
      const confirmed = { ...archive, confirmArchive: true };
      expect((await call('update_account', confirmed)).structuredContent).toEqual({
        accountId: id(1),
      });
      expect(await accounts()).toMatchObject([
        { name: 'Old wallet', kind: 'bank', balanceCents: -1475, archived: true },
      ]);

      expect(
        (await call('update_account', { requestId: id(3), id: id(1), archived: false })).isError,
      ).not.toBe(true);
      expect((await call('update_account', confirmed)).structuredContent).toEqual({
        accountId: id(1),
      });
      expect(await accounts()).toMatchObject([
        { name: 'Old wallet', balanceCents: -1475, archived: false },
      ]);
    });

    it('keeps a failed category move atomic and applies a valid rename, move and archive as one request', async () => {
      const email = 'category-editor@example.test';
      const call = await manage(email);
      const categoryId = id(1);
      const create = { requestId: categoryId, name: 'Coffee', kind: 'expense', parentId: food };
      expect((await call('create_category', create)).structuredContent).toEqual({ categoryId });
      const row = async () =>
        (await worker.call<Ledger>(email, 'GET', '/api/accounts')).data.categories.find(
          (c) => c.id === categoryId,
        );
      const edit = {
        requestId: id(2),
        id: categoryId,
        name: 'Cafés',
        archived: true,
        parentId: salary,
      };
      expect(await call('update_category', edit)).toMatchObject({
        isError: true,
        content: [{ text: expect.stringMatching(/income|kind/i) }],
      });
      expect(await row()).toMatchObject({
        name: 'Coffee',
        parentId: food,
        kind: 'expense',
        archived: false,
      });
      expect(
        (await call('update_category', { ...edit, parentId: null })).structuredContent,
      ).toEqual({
        categoryId,
      });
      expect(await row()).toMatchObject({
        name: 'Cafés',
        parentId: null,
        kind: 'expense',
        archived: true,
      });

      expect(
        await call('update_category', { ...edit, name: 'Another name', parentId: null }),
      ).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/request ID/i) }] });
      expect(await row()).toMatchObject({ name: 'Cafés', archived: true });
    });
    it('deletes a category only when confirmed, moving its entries to Other, and refuses Other', async () => {
      const email = 'category-delete@example.test';
      const call = await manage(email);
      const categoryId = id(11);
      await seed(email, [
        {
          op: 'addCategory',
          category: { id: categoryId, name: 'Snacks', kind: 'expense', parentId: null },
        },
        {
          op: 'addAccount',
          account: { id: id(12), name: 'Wallet', kind: 'cash', openingCents: 0 },
        },
        {
          op: 'addTransaction',
          transaction: {
            id: id(13),
            kind: 'expense',
            accountId: id(12),
            toAccountId: null,
            amountCents: 450,
            categoryId,
            payee: null,
            note: null,
            date: '2026-11-02',
          },
        },
      ]);
      const ledger = async () => (await worker.call<Ledger>(email, 'GET', '/api/accounts')).data;
      const entry = async () =>
        (
          await worker.call<{ transactions: { id: string; categoryId: string | null }[] }>(
            email,
            'GET',
            `/api/transactions?account=${id(12)}`,
          )
        ).data.transactions.find((t) => t.id === id(13));

      // Unconfirmed, nothing is asked of the ledger
      expect((await call('delete_category', { requestId: id(14), id: categoryId })).isError).toBe(
        true,
      );
      expect((await ledger()).categories.some((c) => c.id === categoryId)).toBe(true);

      const confirmed = { requestId: id(15), id: categoryId, confirmMoveToOther: true };
      expect((await call('delete_category', confirmed)).structuredContent).toEqual({ categoryId });
      expect((await ledger()).categories.some((c) => c.id === categoryId)).toBe(false);
      expect((await entry())?.categoryId).toBe(OTHER_EXPENSE_ID);
      expect((await ledger()).accounts[0].balanceCents).toBe(-450);

      // Other is where deleted categories go, so it stays
      expect(
        await call('delete_category', {
          requestId: id(16),
          id: OTHER_EXPENSE_ID,
          confirmMoveToOther: true,
        }),
      ).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/stays/) }] });
      expect((await ledger()).categories.some((c) => c.id === OTHER_EXPENSE_ID)).toBe(true);
    });
  });

  describe('Transactions and balance adjustments', () => {
    it('records income and transfers and uses revisions to guard edits and deletion', async () => {
      const email = 'transaction-tools@example.test';
      const first = id(300);
      const second = id(301);
      const accounts = [first, second].map((id) => ({
        op: 'addAccount',
        account: { id, name: `Account ${id}`, kind: 'cash', openingCents: 0 },
      }));
      await seed(email, accounts);
      const client = await connect(email, [read, TRANSACTION_SCOPE]);
      const call = (name: string, args: Record<string, unknown>) =>
        client.callTool({
          name,
          arguments: { expectedAccount: email, ...args },
        });
      const readEntries = async () => {
        const data = (await client.callTool({ name: 'search_transactions', arguments: {} }))
          .structuredContent as {
          transactions: {
            id: string;
            revision: string;
            kind: string;
            payee: string | null;
            note: string | null;
            toAccountId: string | null;
            categoryId: string | null;
          }[];
        };
        return data.transactions;
      };
      const income = {
        requestId: id(304),
        accountId: first,
        categoryId: salary,
        currency: 'MYR',
        date: '2026-10-15',
        amountCents: 1100,
        payee: 'Payroll',
        note: 'Keep this',
      };
      const transfer = {
        requestId: id(305),
        accountId: first,
        toAccountId: second,
        currency: 'MYR',
        date: '2026-10-14',
        amountCents: 550,
      };
      expect((await call('record_income', income)).structuredContent).toEqual({
        transactionId: income.requestId,
      });
      expect((await call('record_income', { ...income, amountCents: 1200 })).isError).toBe(true);
      expect((await call('record_transfer', transfer)).structuredContent).toEqual({
        transactionId: transfer.requestId,
      });
      const [original, moved] = await readEntries();
      expect(original).toMatchObject({ kind: 'income', payee: 'Payroll', note: 'Keep this' });
      expect(moved).toMatchObject({ kind: 'transfer', toAccountId: second, categoryId: null });

      worker.rates.setOn(income.date, 'EUR', 'MYR', 4.78);
      const fx = worker.rates.hold('EUR', 'MYR');
      onTestFinished(fx.release);
      const held = call('update_transaction', {
        requestId: id(308),
        transactionId: income.requestId,
        expectedRevision: original.revision,
        amountCents: 900,
        currency: 'EUR',
      });
      await fx.reached;
      try {
        expect(
          (
            await worker.call(email, 'POST', '/api/changes', {
              changes: [
                { op: 'updateTransaction', id: income.requestId, note: 'Changed in the app' },
              ],
              ids: [id(309)],
            })
          ).status,
        ).toBe(200);
      } finally {
        fx.release();
      }
      expect((await held).isError).toBe(true);
      const [unchanged] = await readEntries();
      expect(unchanged).toMatchObject({ amountCents: 1100, note: 'Changed in the app' });

      const edit = {
        requestId: id(306),
        transactionId: income.requestId,
        expectedRevision: unchanged.revision,
        kind: 'transfer',
        toAccountId: second,
        payee: null,
      };
      expect((await call('update_transaction', edit)).structuredContent).toEqual({
        transactionId: income.requestId,
      });
      expect((await call('update_transaction', edit)).structuredContent).toEqual({
        transactionId: income.requestId,
      });
      const [edited] = await readEntries();
      expect(edited).toMatchObject({
        kind: 'transfer',
        payee: null,
        note: 'Changed in the app',
        toAccountId: second,
        categoryId: null,
      });
      expect(edited.revision).not.toBe(unchanged.revision);

      const removal = { requestId: id(307), transactionId: income.requestId };
      expect(
        (await call('delete_transaction', { ...removal, expectedRevision: unchanged.revision }))
          .isError,
      ).toBe(true);
      expect((await readEntries()).map((entry) => entry.id)).toContain(income.requestId);
      const results = await Promise.all([
        call('delete_transaction', { ...removal, expectedRevision: edited.revision }),
        call('delete_transaction', { ...removal, expectedRevision: edited.revision }),
      ]);
      for (const result of results)
        expect(result.structuredContent).toEqual({ transactionId: income.requestId });
      const [remaining, ...others] = await readEntries();
      expect(remaining.id).toBe(transfer.requestId);
      expect(others).toEqual([]);
      expect(
        (
          await call('update_transaction', {
            requestId: id(310),
            transactionId: remaining.id,
            expectedRevision: remaining.revision,
            kind: 'income',
            categoryId: salary,
          })
        ).structuredContent,
      ).toEqual({ transactionId: remaining.id });
      expect((await readEntries())[0]).toMatchObject({
        kind: 'income',
        categoryId: salary,
        toAccountId: null,
      });
    });
    it('reconciles current balances exactly once while opening balances, spending, and old entries stay intact', async () => {
      const email = 'balance-adjust-tools@example.test';
      const accountId = id(500);
      await seed(email, [
        {
          op: 'addAccount',
          account: { id: accountId, name: 'Cash', kind: 'cash', openingCents: 1000 },
        },
        {
          op: 'addTransaction',
          transaction: {
            id: id(501),
            kind: 'expense',
            accountId,
            toAccountId: null,
            categoryId: food,
            amountCents: 200,
            date: '2026-01-01',
            time: null,
            payee: 'Breakfast',
            note: null,
          },
        },
      ]);
      const client = await connect(email, ['balances:adjust', 'ledger:write']);
      const write = (name: string, requestId: string, fields: Record<string, unknown>) =>
        client.callTool({
          name,
          arguments: { expectedAccount: email, requestId, accountId, currency: 'MYR', ...fields },
        });
      const balance = async () =>
        (await worker.call(email, 'GET', '/api/accounts')).data.accounts[0];
      const entries = async () =>
        (await worker.call(email, 'GET', `/api/transactions?account=${accountId}`)).data
          .transactions;
      for (const bad of [
        { deltaCents: Number.MAX_SAFE_INTEGER },
        { targetBalanceCents: Number.MAX_SAFE_INTEGER },
        { deltaCents: 1, targetBalanceCents: 2 },
      ]) {
        expect((await write('adjust_account_balance', id(510), bad)).isError).toBe(true);
      }
      expect((await write('reset_account', id(511), {})).isError).toBe(true);
      expect(
        (await write('adjust_account_balance', id(512), { targetBalanceCents: 0 })).isError,
      ).toBe(true);
      expect(
        (
          await write('adjust_account_balance', id(513), {
            expectedAccount: 'other@example.test',
            deltaCents: 1,
          })
        ).isError,
      ).toBe(true);
      expect(
        (await write('adjust_account_balance', id(514), { targetBalanceCents: 800 })).isError,
      ).not.toBe(true);
      const delta = () => write('adjust_account_balance', id(515), { deltaCents: 100 });
      expect((await Promise.all([delta(), delta()])).every((r) => !r.isError)).toBe(true);
      expect(
        (await write('adjust_account_balance', id(514), { targetBalanceCents: 800 })).isError,
      ).not.toBe(true);
      expect(await balance()).toMatchObject({ openingCents: 1000, balanceCents: 900 });
      expect(await entries()).toHaveLength(2);
      expect((await write('reset_account', id(516), { confirmed: true })).isError).not.toBe(true);
      expect(await balance()).toMatchObject({ openingCents: 1000, balanceCents: 0 });
      expect(
        (await entries()).map((r: { kind: string; amountCents: number }) => [
          r.kind,
          r.amountCents,
        ]),
      ).toEqual([
        ['adjustment', -900],
        ['adjustment', 100],
        ['expense', 200],
      ]);
      const day = new Date().toISOString().slice(0, 10);
      // Both writes reach the same local D1 instance. Read the commits back through the app.
      const [adjustment, expense] = await Promise.all([
        write('adjust_account_balance', id(517), { targetBalanceCents: 500 }),
        write('record_expense', id(519), { categoryId: food, amountCents: 50, date: day }),
      ]);
      expect(adjustment).toMatchObject({ structuredContent: { accountId, requestId: id(517) } });
      expect(expense).toMatchObject({ structuredContent: { transactionId: id(519) } });
      const history = await entries();
      expect(history).toContainEqual(
        expect.objectContaining({ id: id(519), kind: 'expense', amountCents: 50 }),
      );
      const correction = history.find((r: { id: string }) => r.id === 'j' + id(517));
      expect([500, 550]).toContain(correction.amountCents);
      expect((await balance()).balanceCents).toBe(correction.amountCents - 50);
      const totals = (await worker.call(email, 'GET', `/api/summary?month=${day.slice(0, 7)}`))
        .data;
      expect(totals).toMatchObject({ spentCents: 50, incomeCents: 0 });
      expect((await write('reset_account', id(516), { confirmed: true })).isError).not.toBe(true);
      expect(await entries()).toEqual(history);
      const reserve = id(520);
      await seed(email, [
        {
          op: 'addAccount',
          account: { id: reserve, name: 'Savings', kind: 'bank', openingCents: 1_000_000_000 },
        },
        {
          op: 'addTransaction',
          transaction: {
            id: id(521),
            kind: 'income',
            accountId: reserve,
            toAccountId: null,
            categoryId: salary,
            amountCents: 1_000_000_000,
            date: day,
            payee: null,
            note: null,
          },
        },
      ]);
      const wideReset = await write('reset_account', id(522), {
        accountId: reserve,
        confirmed: true,
      });
      expect(wideReset).toMatchObject({ structuredContent: { accountId: reserve } });
      expect((await worker.call(email, 'GET', '/api/accounts')).data.accounts).toContainEqual(
        expect.objectContaining({ id: reserve, openingCents: 1_000_000_000, balanceCents: 0 }),
      );
      const reserveHistory = await worker.call(
        email,
        'GET',
        `/api/transactions?account=${reserve}`,
      );
      expect(reserveHistory.data.transactions[0]).toMatchObject({
        kind: 'adjustment',
        amountCents: -2_000_000_000,
      });
    });
  });

  describe('Statement imports', () => {
    let email: string;
    const wallet = 'a'.repeat(16),
      savings = 'b'.repeat(16);
    const day = '2026-06-12';
    const baseRow = {
      kind: 'expense',
      date: day,
      amountCents: 6000,
      currency: 'MYR',
      categoryId: food,
      payee: 'Sample cafe',
    };
    let client: Client;
    let dropReply = false;

    function change(changes: Parameters<typeof seed>[1]) {
      return seed(email, changes);
    }
    function run(args: Record<string, unknown>) {
      return client.callTool({
        name: 'import_transactions',
        arguments: { expectedAccount: email, accountId: wallet, ...args },
      });
    }

    beforeEach(async () => {
      email = `statement-${crypto.randomUUID()}@example.test`;
      dropReply = false;
      client = await connect(email, [read, 'statements:import'], async (url, init) => {
        const response = await fetch(url, init);
        if (dropReply && init?.method === 'POST') {
          dropReply = false;
          await response.arrayBuffer();
          throw new TypeError('Reply lost');
        }
        return response;
      });
      await change(
        [wallet, savings].map((id, i) => ({
          op: 'addAccount',
          account: { id, name: 'Statement ' + i, kind: 'bank', openingCents: 0 },
        })),
      );
    }, 30_000);
    it('previews missing references without writing, and refuses an unresolved batch atomically', async () => {
      const requestId = '1'.repeat(16);
      const rows = [
        baseRow,
        { ...baseRow, categoryId: null, payee: 'Unfiled' },
        { ...baseRow, accountId: 'f'.repeat(16) },
      ];
      const preview = await run({ requestId, rows, dryRun: true });
      expect(preview.structuredContent).toMatchObject({
        saved: false,
        canCommit: false,
        rows: [{ status: 'new' }, { status: 'needs_category' }, { status: 'needs_account' }],
      });
      expect((await run({ requestId, rows })).isError).toBe(true);
      expect((await worker.call(email, 'GET', '/api/imports')).data.imports).toEqual([]);
    });

    it('imports only the personal share, skips a bank match and returns the original result even after undo', async () => {
      const existing = '2'.repeat(16);
      await change([
        {
          op: 'addTransaction',
          transaction: {
            id: existing,
            accountId: wallet,
            toAccountId: null,
            kind: 'expense',
            categoryId: food,
            date: day,
            amountCents: 4500,
            payee: ' Existing merchant ',
            note: null,
          },
        },
      ]);
      const requestId = '3'.repeat(16);
      const rows = [
        { ...baseRow, personalShareCents: 2400, note: 'Personal items and service charge' },
        { ...baseRow, amountCents: 4500, personalShareCents: 3000, payee: 'existing MERCHANT' },
        { ...baseRow, kind: 'income', categoryId: salary, amountCents: 1800, payee: 'Income' },
        {
          ...baseRow,
          kind: 'transfer',
          categoryId: null,
          toAccountId: savings,
          amountCents: 700,
          payee: null,
        },
      ];
      const preview = await run({ requestId, rows, dryRun: true });
      expect(preview.structuredContent).toMatchObject({
        wouldCreate: 3,
        rows: [
          { status: 'new', untrackedCents: 3600 },
          { status: 'likely_duplicate', willImport: false },
          { status: 'new' },
          { status: 'new' },
        ],
      });
      dropReply = true;
      await expect(run({ requestId, rows })).rejects.toThrow();
      const replay = await run({ requestId, rows });
      expect(replay.isError).not.toBe(true);
      expect(replay.structuredContent).toMatchObject({
        importId: requestId,
        rows: [
          { status: 'created', untrackedCents: 3600 },
          { status: 'skipped_duplicate' },
          { status: 'created' },
          { status: 'created' },
        ],
      });
      expect(replay.structuredContent).toMatchObject({
        createdIds: [expect.any(String), expect.any(String), expect.any(String)],
      });
      const ledger = await worker.call(email, 'GET', '/api/accounts');
      expect(ledger.data.accounts.find((a: { id: string }) => a.id === wallet).balanceCents).toBe(
        -4500 - 2400 + 1800 - 700,
      );
      expect(ledger.data.accounts.find((a: { id: string }) => a.id === savings).balanceCents).toBe(
        700,
      );
      expect(
        (await run({ requestId, rows: [{ ...rows[0], amountCents: 6001 }, ...rows.slice(1)] }))
          .isError,
      ).toBe(true);
      await change([
        { op: 'removeTransaction', id: existing },
        { op: 'undoImport', id: requestId },
      ]);
      expect((await run({ requestId, rows })).structuredContent).toEqual(replay.structuredContent);
      expect((await worker.call(email, 'GET', '/api/imports')).data.imports).toEqual([]);
    });

    it('confirms duplicates per row and remembers a fully skipped import after the original is deleted', async () => {
      const existing = '4'.repeat(16);
      const row = { ...baseRow, payee: 'Repeated ticket' };
      await change([
        {
          op: 'addTransaction',
          transaction: {
            id: existing,
            accountId: wallet,
            toAccountId: null,
            kind: 'expense',
            categoryId: food,
            date: day,
            amountCents: row.amountCents,
            payee: row.payee,
            note: null,
          },
        },
      ]);
      const skipped = { requestId: '5'.repeat(16), rows: [row] };
      const first = await run(skipped);
      expect(first.structuredContent).toMatchObject({
        createdIds: [],
        importId: null,
        rows: [{ status: 'skipped_duplicate' }],
      });
      const confirmed = await run({
        requestId: '6'.repeat(16),
        rows: [{ ...row, confirmDuplicate: true }],
      });
      expect(confirmed.structuredContent).toMatchObject({ createdIds: [expect.any(String)] });
      await change([
        { op: 'undoImport', id: '6'.repeat(16) },
        { op: 'removeTransaction', id: existing },
      ]);
      expect((await run(skipped)).structuredContent).toEqual(first.structuredContent);
    });

    it('rechecks same-day duplicates atomically and compares foreign rows in their entered currency', async () => {
      const domestic = { ...baseRow, amountCents: 9100, payee: 'Concurrent booking' };
      const foreign = { ...baseRow, amountCents: 2000, currency: 'THB', payee: 'Foreign cafe' };
      const importArgs = { requestId: '7'.repeat(16), rows: [domestic, foreign] };
      worker.rates.setOn(day, 'THB', 'MYR', 0.25);
      const quote = worker.rates.hold('THB', 'MYR');
      try {
        const pending = run(importArgs);
        await quote.reached;
        await change([
          {
            op: 'addTransaction',
            transaction: {
              id: '8'.repeat(16),
              accountId: wallet,
              kind: 'expense',
              categoryId: food,
              amountCents: domestic.amountCents,
              date: day,
              payee: domestic.payee,
              note: null,
              toAccountId: null,
            },
          },
        ]);
        quote.release();
        expect((await pending).isError).toBe(true);
        expect((await worker.call(email, 'GET', '/api/imports')).data.imports).toEqual([]);
      } finally {
        quote.release();
      }
      const retry = await run(importArgs);
      expect(retry.structuredContent).toMatchObject({
        rows: [{ status: 'skipped_duplicate' }, { status: 'created' }],
      });
      const preview = await run({
        requestId: '9'.repeat(16),
        dryRun: true,
        rows: [
          foreign,
          { ...foreign, currency: 'USD' },
          { ...foreign, amountCents: 2000, currency: 'MYR' },
        ],
      });
      expect(preview.structuredContent).toMatchObject({
        rows: [
          { status: 'likely_duplicate' },
          { status: 'new', duplicateComparison: 'original_currency_only' },
          { status: 'new' },
        ],
      });
    }, 30_000);
  });
}
