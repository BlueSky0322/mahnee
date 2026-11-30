// The same account, day, signed amount and normalized payee as CSV preview. Match home
// amounts in booked cents and foreign amounts only in the currency actually entered.
import { DEFAULT_SETTINGS } from '../../shared/api';
import { payeeKey } from '../../shared/csv-import';
import type { TransactionKind } from '../../shared/ledger';
import type { AgentReceipt } from '../ledger/changes';

export interface StatementAmount {
  accountId: string | null;
  kind: TransactionKind;
  date: string;
  amountCents: number;
  personalShareCents?: number;
  currency: string;
  payee?: string | null;
}

interface SavedAmount {
  account: string;
  destination: string | null;
  date: string;
  kind: TransactionKind;
  payee: string | null;
  booked: number;
  original: number | null;
  currency: string | null;
}

const MAX_CANDIDATES = 400;
// Each requested account and day leads two index lookups, one for money sent and one
// for incoming transfers. Limit the distinct IDs before fetching their details.
// Checking this ordered snapshot again inside the batch catches concurrent bookings.
const snapshotSql = `WITH wanted AS (
  SELECT DISTINCT json_extract(value, '$[0]') AS account, json_extract(value, '$[1]') AS day,
    json_extract(value, '$[2]') AS gross, json_extract(value, '$[3]') AS share FROM json_each(?2)
), ids AS (
  SELECT t.id FROM wanted w CROSS JOIN transactions t
  WHERE t.email = ?1 AND t.account_id = w.account AND t.date = w.day
    AND (t.amount_cents IN (w.gross,w.share) OR t.original_cents IN (w.gross,w.share))
  UNION
  SELECT t.id FROM wanted w CROSS JOIN transactions t
  WHERE t.email = ?1 AND t.to_account_id = w.account AND t.date = w.day
    AND (t.amount_cents IN (w.gross,w.share) OR t.original_cents IN (w.gross,w.share))
  ORDER BY 1 LIMIT ${MAX_CANDIDATES + 1}
), candidates AS (
  SELECT t.account_id, t.to_account_id, t.kind, t.date, t.payee, t.amount_cents,
    t.original_cents, t.original_currency
  FROM ids CROSS JOIN transactions t WHERE t.email = ?1 AND t.id = ids.id
  ORDER BY ids.id
)
SELECT json_object('home', COALESCE((SELECT currency FROM user_settings WHERE email = ?1), ?3),
  'saved', json((SELECT json_group_array(json_object(
    'account',account_id,'destination',to_account_id,'kind',kind,'date',date,'payee',payee,
    'booked',amount_cents,'original',original_cents,'currency',original_currency))
    FROM candidates))) AS snapshot`;

export async function statementDuplicates(db: D1Database, email: string, rows: StatementAmount[]) {
  const wanted = rows.map((r) => [
    r.accountId,
    r.date,
    r.amountCents,
    r.personalShareCents ?? r.amountCents,
  ]);
  const bindings = [email, JSON.stringify(wanted), DEFAULT_SETTINGS.currency];
  const read = () =>
    db
      .prepare(snapshotSql)
      .bind(...bindings)
      .first<string>('snapshot');
  const snapshot = await read();
  if (!snapshot) throw new Error('Missing duplicate snapshot');
  const { home, saved } = JSON.parse(snapshot) as { home: string; saved: SavedAmount[] };
  if (saved.length > MAX_CANDIDATES) return null;

  // An existing transfer can explain a debit on one account and a credit on the other.
  // First match full statement amounts, then the remaining rows against their own shares.
  const used = new Set<string>();
  const matches = rows.map(() => false);
  for (const amount of ['amountCents', 'personalShareCents'] as const) {
    rows.forEach((row, rowIndex) => {
      const cents = row[amount];
      const accountId = row.accountId;
      if (matches[rowIndex] || !cents || !accountId || row.personalShareCents === 0) return;
      const index = saved.findIndex((s, i) => {
        if (
          used.has(`${accountId}:${i}`) ||
          row.date !== s.date ||
          payeeKey(row.payee ?? null) !== payeeKey(s.payee)
        )
          return false;
        const sideMatches =
          row.kind === 'income'
            ? s.destination === accountId || (s.account === accountId && s.kind === 'income')
            : s.account === accountId && s.kind !== 'income';
        if (!sideMatches) return false;
        const comparable =
          row.currency === home ? s.booked : s.currency === row.currency ? s.original : null;
        return comparable === cents;
      });
      if (index !== -1) {
        matches[rowIndex] = true;
        used.add(`${accountId}:${index}`);
      }
    });
  }
  const guard: NonNullable<AgentReceipt['guard']> = {
    statement: db
      .prepare(
        `INSERT INTO change_receipts (email,change_id,fingerprint,saved_at)
      SELECT ?1, NULL, '', 0 WHERE (${snapshotSql}) IS NOT ?4`,
      )
      .bind(...bindings, snapshot),
    agrees: async () => (await read()) === snapshot,
    message: 'The ledger changed during duplicate checking. Retry the same import.',
  };
  return { matches, home, guard };
}
