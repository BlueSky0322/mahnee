import { describe, expect, test } from 'vitest';
import type { Account } from '@shared/api';
import { DEFAULT_CATEGORIES } from '@shared/categories';
import { parseCsv, readExportRows } from '@shared/csv-import';
import { EXPORT_COLUMNS } from '@shared/export';
import { importChanges, markSaved, planExport } from './import-plan';

// Importing Mahnee's own export brings each entry's time with it, when the file has one
// (owner decision D20: "import reads it if present"). Names and figures are made up.

const wallet: Account = {
  id: 'a'.repeat(16),
  name: 'Wallet',
  kind: 'cash',
  currency: 'MYR',
  openingCents: 0,
  balanceCents: 0,
  position: 0,
  archived: false,
};
const categories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
const NOW = Date.UTC(2026, 10, 6);

const planned = (file: string) =>
  planExport(readExportRows(parseCsv(file), NOW), [wallet], categories, [], '2026-11-06').rows.map(
    (r) => r.transaction,
  );

describe('importing an export with times', () => {
  test("each entry keeps the file's time, and one with none has none", () => {
    const [timed, plain] = planned(
      `${EXPORT_COLUMNS.join(',')}\r\n` +
        '2026-11-05,20:12,Spent,Wallet,,8.00,MYR,Food,,Kiosk,,x\r\n' +
        '2026-11-04,,Spent,Wallet,,5.00,MYR,Food,,Stall,,y\r\n',
    );
    expect(timed).toMatchObject({ date: '2026-11-05', time: '20:12', payee: 'Kiosk' });
    expect(plain).toMatchObject({ date: '2026-11-04', payee: 'Stall' });
    expect(plain?.time ?? null).toBeNull();
  });

  test('a file from before times reads with none', () => {
    const [only] = planned(
      'Date,Kind,Account,To account,Amount,Currency,Category,Parent category,Payee,Note,Id\r\n' +
        '2026-11-05,Spent,Wallet,,8.00,MYR,Food,,Kiosk,,x\r\n',
    );
    expect(only).toMatchObject({ date: '2026-11-05', payee: 'Kiosk', amountCents: 800 });
    expect(only?.time ?? null).toBeNull();
  });
});

test('restores a balance adjustment with its journal ID and skips it on reimport', () => {
  const journalId = 'j' + 'b'.repeat(16);
  const file = `${EXPORT_COLUMNS.join(',')}\r\n2026-11-05,,Balance adjustment,Wallet,,-8.35,MYR,,,,,${journalId}\r\n`;
  const rows = readExportRows(parseCsv(file), NOW);
  const plan = planExport(rows, [wallet], categories, [], '2026-11-06');
  const row = plan.rows[0];
  expect(row.transaction).toMatchObject({ id: journalId, kind: 'adjustment', amountCents: -835 });
  expect(
    importChanges(plan, {
      ticked: new Set([row.row]),
      categoryOf: new Map(),
      kinds: new Map(),
      openingsTicked: new Set(),
    }),
  ).toEqual([
    {
      op: 'adjustBalance',
      id: journalId.slice(1),
      accountId: wallet.id,
      deltaCents: -835,
      currency: 'MYR',
      date: '2026-11-05',
    },
  ]);
  const kept = { ...row.transaction!, createdAt: NOW };
  expect(markSaved(plan, new Map([[wallet.id, [kept]]])).rows[0].looksSaved).toBe(true);
  expect(planExport(rows, [], categories, [], '2026-11-06', false, 'USD').problem).toMatch(
    /balance adjustments in MYR/,
  );
});
