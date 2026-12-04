import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InvalidGrantError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { getByLabelText } from '@testing-library/dom';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { DEFAULT_CATEGORIES } from '../../shared/categories';
import { ledgerToolCases } from './mcp-ledger-cases';
import { startLocalWorker, type LocalWorker } from './local-worker';
import {
  grant,
  hiddenFields,
  openPage,
  read,
  registerApp,
  refresh,
  type RegisteredApp,
  startConsent,
  submit,
  write,
} from './mcp-oauth';

let api: LocalWorker;
let base: string;
let readerApp: RegisteredApp;
let writerApp: RegisteredApp;
beforeAll(async () => {
  api = await startLocalWorker({ mcp: true });
  base = api.mcpBase!;
  readerApp = await registerApp(base, 'Ledger reader');
  writerApp = await registerApp(base, 'Expense recorder');
}, 180_000);
afterAll(() => api?.stop(), 30_000);

async function clientFor(accessToken: string, send = fetch) {
  const client = new Client({ name: 'mahnee-test', version: '1' });
  onTestFinished(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/api/mcp', base), {
      fetch: send,
      requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    }),
  );
  return client;
}

async function connect(email: string, scopes = [read], send = fetch) {
  return clientFor(
    (await grant(scopes.includes(write) ? writerApp : readerApp, email, scopes)).access_token,
    send,
  );
}

const rowId = (n: number) => n.toString(16).padStart(16, '0');
const wallet = rowId(1);
const savings = rowId(2);
const food = DEFAULT_CATEGORIES.find((c) => c.name === 'Food')!.id;
const salary = DEFAULT_CATEGORIES.find((c) => c.name === 'Salary')!.id;

const account = (id: string, name: string, openingCents: number) => ({
  op: 'addAccount',
  account: { id, name, kind: 'cash', openingCents },
});

const entry = (
  id: number,
  date: string,
  amountCents: number,
  kind: 'expense' | 'income' | 'transfer' = 'expense',
) => ({
  op: 'addTransaction',
  transaction: {
    id: rowId(id),
    accountId: wallet,
    kind,
    date,
    amountCents,
    categoryId: kind === 'expense' ? food : kind === 'income' ? salary : null,
    toAccountId: kind === 'transfer' ? savings : null,
    payee: kind === 'expense' ? 'Market' : null,
    note: null,
  },
});

async function seed(email: string, changes: unknown[]) {
  const reply = await api.call(email, 'POST', '/api/changes', {
    changes,
    ids: changes.map(() => crypto.randomUUID().replaceAll('-', '').slice(0, 16)),
  });
  expect(reply.status).toBe(200);
}

it('discovers the read tools and reports balances, month totals and paged entries for the signed-in ledger', async () => {
  const owner = 'groceries@example.test';
  const neighbor = 'travel@example.test';
  await seed(owner, [
    account(wallet, 'Wallet', 10_000),
    account(savings, 'Savings', 500),
    entry(11, '2026-09-24', 600),
    entry(12, '2026-09-25', 400),
    entry(13, '2026-10-10', 300),
    entry(14, '2026-10-20', 800, 'transfer'),
    entry(15, '2026-10-24', 2000, 'income'),
    entry(16, '2026-10-25', 100),
  ]);
  // Same account id, transaction id, date and payee as the first ledger.
  await seed(neighbor, [account(wallet, 'Travel purse', 20_000), entry(13, '2026-10-10', 9900)]);
  expect(
    (await api.call(owner, 'PATCH', '/api/me', { settings: { monthStartDay: 25 } })).status,
  ).toBe(200);

  const client = await connect(owner);
  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name).sort()).toEqual([
    'get_month_summary',
    'get_spending_history',
    'list_accounts',
    'list_categories',
    'search_transactions',
  ]);
  expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);

  const balances = await client.callTool({ name: 'list_accounts' });
  expect(balances.structuredContent).toMatchObject({
    accounts: [
      { id: wallet, name: 'Wallet', currency: 'MYR', balanceCents: 9800 },
      { id: savings, name: 'Savings', currency: 'MYR', balanceCents: 1300 },
    ],
  });
  const month = await client.callTool({
    name: 'get_month_summary',
    arguments: { month: '2026-10' },
  });
  expect(month.structuredContent).toMatchObject({
    month: '2026-10',
    firstDay: '2026-09-25',
    lastDay: '2026-10-24',
    currency: 'MYR',
    spentCents: 700,
    incomeCents: 2000,
    leftCents: 1300,
    spentByCategory: [{ categoryId: food, cents: 700, entries: 2 }],
    incomeByCategory: [{ categoryId: salary, cents: 2000, entries: 1 }],
  });

  const filters = {
    q: 'market',
    account: wallet,
    category: food,
    kind: 'expense',
    from: '2026-09-25',
    to: '2026-10-24',
    limit: 1,
  };
  const page = await client.callTool({ name: 'search_transactions', arguments: filters });
  expect(page.structuredContent).toMatchObject({
    transactions: [
      { id: rowId(13), date: '2026-10-10', payee: 'Market', amountCents: 300, currency: 'MYR' },
    ],
    nextBefore: expect.any(String),
  });
  const next = await client.callTool({
    name: 'search_transactions',
    arguments: {
      ...filters,
      before: (page.structuredContent as { nextBefore: string }).nextBefore,
    },
  });
  expect(next.structuredContent).toMatchObject({
    transactions: [{ id: rowId(12), date: '2026-09-25', amountCents: 400 }],
    nextBefore: null,
  });

  const other = await connect(neighbor);
  const theirs = await other.callTool({ name: 'list_accounts' });
  expect(theirs.structuredContent).toMatchObject({
    accounts: [{ id: wallet, name: 'Travel purse', balanceCents: 10_100 }],
  });
});

it('lets a new signer read the empty ledger and default categories without creating a profile', async () => {
  const email = 'first-read@example.test';
  const client = await connect(email);
  const accounts = await client.callTool({ name: 'list_accounts' });
  expect(accounts.structuredContent).toEqual({ accounts: [] });
  const categories = await client.callTool({ name: 'list_categories' });
  expect(categories.structuredContent).toMatchObject({
    categories: expect.arrayContaining([
      expect.objectContaining({ id: food, name: 'Food', kind: 'expense' }),
    ]),
  });
  const empty = await client.callTool({ name: 'search_transactions', arguments: {} });
  expect(empty.structuredContent).toEqual({ transactions: [], nextBefore: null });
  const invalid = await client.callTool({ name: 'search_transactions', arguments: { limit: 51 } });
  expect(invalid.isError).toBe(true);
  expect(invalid.structuredContent).toBeUndefined();
  expect(await api.sql('SELECT email FROM profiles WHERE email = ?', email)).toEqual([]);
});

it('keeps tool responses out of caches and refuses a request from a different browser origin', async () => {
  const { access_token } = await grant(readerApp, 'transport@example.test', [read]);
  const request = (origin: string) =>
    fetch(new URL('/api/mcp', base), {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${access_token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
        'Origin': origin,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });

  const firstParty = await request(base);
  expect(firstParty.status).toBe(200);
  expect(firstParty.headers.get('cache-control')).toContain('no-store');
  const elsewhere = await request('https://other.example.test');
  expect(elsewhere.status).toBe(403);
});

const expense = (expectedAccount: string) => ({
  expectedAccount,
  requestId: rowId(501),
  accountId: wallet,
  categoryId: food,
  date: '2026-10-13',
  amountCents: 735,
  currency: 'MYR',
  payee: 'Market',
});

it('records an expense once when a writer loses the reply and retries the same request', async () => {
  const owner = 'repeat-expense@example.test';
  await seed(owner, [account(wallet, 'Wallet', 4000)]);
  let dropReply = false;
  const combined = await grant(writerApp, owner, [read, write]);
  const writer = await clientFor(combined.access_token, async (input, init) => {
    const response = await fetch(input, init);
    if (dropReply && init?.method === 'POST') {
      dropReply = false;
      await response.arrayBuffer();
      throw new TypeError('Expense reply lost');
    }
    return response;
  });
  const identity = await writer.callTool({ name: 'list_accounts' });
  expect(identity.structuredContent).toMatchObject({
    signedInAs: owner,
    accounts: [{ id: wallet, balanceCents: 4000 }],
  });
  const args = expense((identity.structuredContent as { signedInAs: string }).signedInAs);
  const record = { name: 'record_expense', arguments: args };
  const reader = await connect(owner);
  expect((await rpc(combined.access_token, record, '/api/mcp/write')).status).toBe(410);
  const history = () => api.call(owner, 'GET', '/api/search?rowsOnly=1');
  expect((await history()).data.transactions).toEqual([]);

  dropReply = true;
  await expect(writer.callTool(record)).rejects.toThrow('Expense reply lost');
  const saved = {
    id: args.requestId,
    kind: 'expense',
    amountCents: 735,
    date: args.date,
    payee: 'Market',
  };
  expect((await history()).data.transactions).toMatchObject([saved]);

  const retry = await writer.callTool(record);
  expect(retry.structuredContent).toEqual({ transactionId: args.requestId });
  for (const change of [{ amountCents: 736 }, { currency: 'USD' }]) {
    const conflicting = await writer.callTool({
      ...record,
      arguments: { ...args, ...change },
    });
    expect(conflicting.isError).toBe(true);
    expect(conflicting.content).toMatchObject([
      { type: 'text', text: expect.stringMatching(/request id.*already used/i) },
    ]);
  }
  expect((await history()).data.transactions).toMatchObject([saved]);
  const balances = await reader.callTool({ name: 'list_accounts' });
  expect(balances.structuredContent).toMatchObject({
    accounts: [{ id: wallet, balanceCents: 3265 }],
  });
});

it('books a foreign-currency expense once when identical writer requests overlap', async () => {
  const owner = 'overlapping-expense@example.test';
  await seed(owner, [account(wallet, 'Wallet', 4000)]);
  const args = { ...expense(owner), currency: 'THB', amountCents: 2000 };
  const record = { name: 'record_expense', arguments: args };
  api.rates.setOn(args.date, 'THB', 'MYR', 0.25);
  const quote = api.rates.hold('THB', 'MYR');
  let waitingForSecondPost = false;
  try {
    const writer = await connect(owner, [read, write], (input, init) => {
      const response = fetch(input, init);
      if (waitingForSecondPost && init?.method === 'POST') quote.release();
      return response;
    });
    const first = writer.callTool(record);
    await quote.reached;
    waitingForSecondPost = true;
    const outcomes = await Promise.all([first, writer.callTool(record)]);
    expect(outcomes.map((result) => result.structuredContent)).toEqual([
      { transactionId: args.requestId },
      { transactionId: args.requestId },
    ]);
  } finally {
    quote.release();
  }
  const after = await api.call(owner, 'GET', '/api/search?rowsOnly=1');
  expect(after.data.transactions).toMatchObject([
    { id: args.requestId, amountCents: 500, original: { currency: 'THB', cents: 2000 } },
  ]);
});

it('refuses an unexpected signer, unavailable accounts and invalid amounts or currencies without charging either ledger', async () => {
  const owner = 'verify-expense@example.test';
  const neighbor = 'other-expense@example.test';
  await seed(owner, [
    account(wallet, 'Open wallet', 4000),
    account(savings, 'Old wallet', 0),
    { op: 'archiveAccount', id: savings, archived: true },
  ]);
  const foreign = rowId(3);
  await seed(neighbor, [account(foreign, 'Travel purse', 1500)]);
  const writer = await connect(owner, [read, write]);
  const refusals = [
    [{ expectedAccount: neighbor }, /signed.in account changed/i],
    [{ accountId: foreign }, /account not found/i],
    [{ accountId: savings }, /archived/i],
    [{ amountCents: 0 }, /amountCents/i],
    [{ currency: 'ZZZ' }, /currency/i],
  ] as const;
  for (const [i, [change, reason]] of refusals.entries()) {
    const result = await writer.callTool({
      name: 'record_expense',
      arguments: { ...expense(owner), requestId: rowId(600 + i), ...change },
    });
    expect(result.isError).toBe(true);
    expect(result.content).toMatchObject([{ type: 'text', text: expect.stringMatching(reason) }]);
  }
  for (const email of [owner, neighbor]) {
    const after = await api.call(email, 'GET', '/api/search?rowsOnly=1');
    expect(after.data.transactions).toEqual([]);
  }
});

function rpc(
  token: string,
  tool: { name: string; arguments?: Record<string, unknown> },
  path = '/api/mcp',
) {
  return fetch(new URL(path, base), {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: tool }),
  });
}

it('grants the tools chosen on the consent form and describes the resulting connection', async () => {
  const labels = ['View finances', 'Add expenses', 'Manage ledger'];
  const viewScopes = ['budgets:read', read];
  const manageScopes = [
    'accounts:manage',
    'balances:adjust',
    'budgets:write',
    'transactions:manage',
  ];
  const requested = [...viewScopes, write, ...manageScopes, 'statements:import'];
  async function select(email: string, selected?: string[]) {
    const consent = await startConsent(writerApp, email, requested);
    const fields = hiddenFields(consent.form);
    expect(consent.form.querySelectorAll('input[type=checkbox]')).toHaveLength(labels.length);
    const boxes = labels.map((label) => getByLabelText<HTMLInputElement>(consent.form, label));
    expect(boxes.map((box) => box.checked)).toEqual([true, false, false]);
    for (const [index, box] of boxes.entries()) {
      if (selected) box.checked = selected.includes(labels[index]);
      if (box.checked) fields.append(box.name, box.value);
    }
    const allow = consent.form.querySelector<HTMLButtonElement>('button[value="approve"]')!;
    fields.set(allow.name, allow.value);
    const token = await consent.exchange(await submit(consent.page, consent.form, email, fields));
    const client = await clientFor(token.access_token);
    const tools = (await client.listTools()).tools.map(({ name }) => name).sort();
    return { token, tools };
  }

  const view = await select('view-consent@example.test');
  expect(view.token.scope?.split(' ').sort()).toEqual(viewScopes);
  expect(view.tools).toEqual([
    'get_month_summary',
    'get_spending_history',
    'list_accounts',
    'list_budgets',
    'list_categories',
    'search_transactions',
  ]);
  const expenses = await select('expense-consent@example.test', ['Add expenses']);
  expect(expenses.token.scope).toBe(write);
  expect(expenses.tools).toEqual(['record_expense']);
  const manager = await select('manage-consent@example.test', ['Manage ledger']);
  expect(manager.token.scope?.split(' ').sort()).toEqual(manageScopes);
  expect(manager.tools).toHaveLength(12);
  expect(manager.tools).toContain('delete_category');
  for (const name of ['list_accounts', 'list_budgets', 'record_expense', 'import_transactions']) {
    expect((await rpc(manager.token.access_token, { name })).status).toBe(403);
  }
  const viewAndManage = await select('view-manage-consent@example.test', [
    'View finances',
    'Manage ledger',
  ]);
  expect(viewAndManage.tools).toEqual(
    [...view.tools, ...manager.tools, 'import_transactions'].sort(),
  );

  const owner = 'all-consent@example.test';
  const all = await select(owner, labels);
  expect(all.tools).toEqual([...viewAndManage.tools, 'record_expense'].sort());
  const page = await openPage(new URL('/oauth/authorize/connections', base), owner);
  expect(page.document.querySelector('li p')?.textContent).toBe(
    'View finances · Add expenses · Manage ledger',
  );
});

it('honors legacy granular consent and refuses tools outside those grants', async () => {
  const owner = 'selected-scopes@example.test';
  await seed(owner, [account(wallet, 'Wallet', 4000)]);
  const consent = await startConsent(writerApp, owner);
  expect((await consent.approve(owner, ['statements:import'])).status).toBe(400);
  const writeGrant = await consent.exchange(await consent.approve(owner, [write]));
  expect(writeGrant.scope).toBe(write);
  const writer = await clientFor(writeGrant.access_token);
  expect((await writer.listTools()).tools.map(({ name }) => name)).toEqual(['record_expense']);
  expect(writer.getInstructions()).toContain(owner);
  const readGrant = await grant(readerApp, owner, [read]);
  for (const [reply, required] of [
    [
      await rpc(readGrant.access_token, { name: 'record_expense', arguments: expense(owner) }),
      write,
    ],
    [await rpc(writeGrant.access_token, { name: 'list_accounts' }), read],
  ] as const) {
    expect(reply.status).toBe(403);
    expect(reply.headers.get('www-authenticate')).toContain('insufficient_scope');
    expect(reply.headers.get('www-authenticate')).toContain(`scope="${required}"`);
  }
  const legacyGrant = await grant(writerApp, owner, [read, write]);
  for (const [name, required] of [
    ['delete_transaction', 'transactions:manage'],
    ['create_account', 'accounts:manage'],
    ['reset_account', 'balances:adjust'],
    ['import_transactions', 'statements:import'],
    ['list_budgets', 'budgets:read'],
    ['set_budget', 'budgets:write'],
  ]) {
    const refused = await rpc(legacyGrant.access_token, { name });
    expect(refused.status).toBe(403);
    expect(refused.headers.get('www-authenticate')).toContain(`scope="${required}"`);
  }
  expect((await api.call(owner, 'GET', '/api/search?rowsOnly=1')).data.transactions).toEqual([]);
  expect((await rpc('invalid-local-token', { name: 'list_accounts' })).status).toBe(401);
});

it('shows the receiving host and connects a confidential client with an HTTPS callback', async () => {
  const email = 'hosted-connector@example.test';
  const app = await registerApp(
    base,
    'Claude',
    'https://claude.ai/api/mcp/auth_callback',
    'client_secret_post',
  );
  expect(typeof app.clientInformation.client_secret).toBe('string');
  const consent = await startConsent(app, email);
  expect(consent.page.document.textContent).toContain('claude.ai');

  // The client takes the code from the redirect header. No request goes to the callback host.
  const tokens = await consent.exchange(await consent.approve(email, [read, write]));
  const client = await clientFor(tokens.access_token);
  expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(
    expect.arrayContaining(['list_accounts', 'record_expense']),
  );
});

it('refuses approval when the browser switches accounts between seeing and submitting consent', async () => {
  const consent = await startConsent(readerApp, 'previous@example.test');
  const reply = await consent.approve('current@example.test', [read]);
  expect(reply.status).toBe(403);
  expect(reply.headers.has('location')).toBe(false);
});

it('returns the client’s state and no authorization code when the signer denies consent', async () => {
  const owner = 'declined@example.test';
  const consent = await startConsent(readerApp, owner);
  const fields = hiddenFields(consent.form);
  fields.set('decision', 'deny');
  const reply = await submit(consent.page, consent.form, owner, fields);
  expect(reply.status).toBe(302);
  const callback = new URL(reply.headers.get('location')!);
  expect(callback.searchParams.get('error')).toBe('access_denied');
  expect(callback.searchParams.get('state')).toBe(consent.state);
  expect(callback.searchParams.has('code')).toBe(false);
  const connections = await openPage(new URL('/oauth/authorize/connections', base), owner);
  expect(connections.document.querySelector('form')).toBeNull();
});

it('keeps read-only access on refresh, lists connections by owner, and revokes the grant on disconnect', async () => {
  const owner = 'disconnect@example.test';
  const neighbor = 'unconnected@example.test';
  const issued = await grant(readerApp, owner, [read]);
  expect(issued.refresh_token).toEqual(expect.any(String));
  const renewed = await refresh(readerApp, issued.refresh_token!);
  expect(renewed.scope).toBe(read);
  expect(renewed.refresh_token).toEqual(expect.any(String));
  expect(
    (await rpc(renewed.access_token, { name: 'record_expense', arguments: expense(owner) })).status,
  ).toBe(403);
  const connections = new URL('/oauth/authorize/connections', base);
  const page = await openPage(connections, owner);
  expect(page.document.textContent).toContain('Ledger reader');
  expect(page.document.querySelector('li p')?.textContent).toBe('Read ledger');
  const form = page.document.querySelector('form')!;
  expect((await openPage(connections, neighbor)).document.querySelector('form')).toBeNull();
  const missing = hiddenFields(form);
  missing.delete('csrf');
  expect((await submit(page, form, owner, missing)).status).toBe(403);
  expect((await submit(page, form, neighbor, hiddenFields(form))).status).toBe(403);
  expect((await rpc(renewed.access_token, { name: 'list_accounts' })).status).toBe(200);

  expect((await submit(page, form, owner, hiddenFields(form))).status).toBe(303);
  expect((await openPage(connections, owner)).document.querySelector('form')).toBeNull();
  expect((await rpc(renewed.access_token, { name: 'list_accounts' })).status).toBe(401);
  await expect(refresh(readerApp, renewed.refresh_token!)).rejects.toBeInstanceOf(
    InvalidGrantError,
  );
});

describe('Ledger tools', () => ledgerToolCases(() => api, connect, seed));
