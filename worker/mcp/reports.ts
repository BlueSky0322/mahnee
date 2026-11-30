import { z } from 'zod/v4';
import { isRowId } from '../../shared/api';
import { isPeriodMonth, periodOf, shiftMonth } from '../../shared/period';
import { isCalendarDay } from '../../shared/search';
import { readMonthStart } from '../ledger/month-start';
import { bookedCurrencyStatement } from '../ledger/summary';

const id = z.string().length(16).refine(isRowId);
const day = z.string().length(10).refine(isCalendarDay);
const month = z.string().length(7).refine(isPeriodMonth);
const cents = z.number().int();
const currency = z.string();
const categoryTotal = z.object({
  categoryId: id,
  categoryName: z.string().nullable(),
  cents,
  entries: z.number().int(),
});
const withinYear = (from: string, to: string) =>
  from <= to && Date.parse(to) - Date.parse(from) < 366 * 86_400_000;

export const summaryInput = z
  .strictObject({ month: month.optional(), from: day.optional(), to: day.optional() })
  .refine(
    ({ month, from, to }) =>
      month == null
        ? from != null && to != null && withinYear(from, to)
        : from == null && to == null,
    {
      message:
        'Give a financial month, or an inclusive from and to date range of at most 366 days.',
    },
  );
export const summaryOutput = z.object({
  // Date-range reports have no personal month label.
  month: month.optional(),
  firstDay: day,
  lastDay: day,
  currency,
  spentCents: cents,
  incomeCents: cents,
  leftCents: cents,
  spentByCategory: z.array(categoryTotal),
  incomeByCategory: z.array(categoryTotal),
});

const monthsBetween = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
  Number(to.slice(5)) -
  Number(from.slice(5));

// A period uses three SQL parameters. Twenty-four keep the query within the D1 limit.
export const historyInput = z
  .strictObject({
    from: month,
    to: month,
    groupByCategory: z.boolean().default(false),
  })
  .refine(({ from, to }) => from <= to && monthsBetween(from, to) < 24, {
    path: ['to'],
    message: 'Use an inclusive range of at most 24 financial months.',
  });
export const historyOutput = z.object({
  currency,
  months: z.array(
    z.object({
      month,
      firstDay: day,
      lastDay: day,
      spentCents: cents,
      spentByCategory: z.array(categoryTotal.extend({ parentId: id.nullable() })).optional(),
    }),
  ),
});

interface Amount {
  categoryId: string;
  categoryName: string | null;
  cents: number;
  entries: number;
}

const sum = (amounts: Pick<Amount, 'cents'>[]) => amounts.reduce((a, b) => a + b.cents, 0);

export async function readReportSummary(
  db: D1Database,
  email: string,
  input: z.infer<typeof summaryInput>,
) {
  const window =
    input.month != null
      ? periodOf(input.month, await readMonthStart(db, email))
      : { firstDay: input.from!, lastDay: input.to! };
  const [booked, amounts] = await db.batch([
    bookedCurrencyStatement(db, email),
    db
      .prepare(
        `SELECT t.kind, t.category_id AS categoryId, c.name AS categoryName,
                SUM(t.amount_cents) AS cents, COUNT(*) AS entries
         FROM transactions t
         LEFT JOIN categories c ON c.email = t.email AND c.id = t.category_id
         WHERE t.email = ? AND t.date BETWEEN ? AND ? AND t.kind IN ('expense', 'income')
         GROUP BY t.kind, t.category_id
         ORDER BY cents DESC, t.category_id`,
      )
      .bind(email, window.firstDay, window.lastDay),
  ]);
  const rows = amounts.results as (Amount & { kind: 'expense' | 'income' })[];
  const spentByCategory = rows.filter(({ kind }) => kind === 'expense');
  const incomeByCategory = rows.filter(({ kind }) => kind === 'income');
  const spentCents = sum(spentByCategory);
  const incomeCents = sum(incomeByCategory);
  return {
    ...window,
    currency: (booked.results[0] as { currency: string }).currency,
    spentCents,
    incomeCents,
    leftCents: incomeCents - spentCents,
    spentByCategory,
    incomeByCategory,
  };
}

export async function readSpendingHistory(
  db: D1Database,
  email: string,
  { from, to, groupByCategory }: z.infer<typeof historyInput>,
) {
  const start = await readMonthStart(db, email);
  const periods = Array.from({ length: monthsBetween(from, to) + 1 }, (_, index) =>
    periodOf(shiftMonth(from, index), start),
  );
  const [booked, amounts] = await db.batch([
    bookedCurrencyStatement(db, email),
    db
      .prepare(
        `WITH periods(month, first_day, last_day) AS (VALUES ${periods.map(() => '(?, ?, ?)').join(', ')})
         SELECT p.month, SUM(t.amount_cents) AS cents${
           groupByCategory
             ? `,
                t.category_id AS categoryId, c.name AS categoryName, c.parent_id AS parentId,
                COUNT(*) AS entries`
             : ''
         }
         FROM periods p CROSS JOIN transactions t
         ${groupByCategory ? 'LEFT JOIN categories c ON c.email = t.email AND c.id = t.category_id' : ''}
         WHERE t.email = ? AND t.kind = 'expense' AND t.date BETWEEN p.first_day AND p.last_day
         GROUP BY p.month${groupByCategory ? ', t.category_id' : ''}
         ORDER BY p.month, cents DESC${groupByCategory ? ', t.category_id' : ''}`,
      )
      .bind(
        ...periods.flatMap(({ month, firstDay, lastDay }) => [month, firstDay, lastDay]),
        email,
      ),
  ]);
  const rows = amounts.results as ({ month: string; parentId: string | null } & Amount)[];
  return {
    currency: (booked.results[0] as { currency: string }).currency,
    months: periods.map((period) => {
      const groups = rows.filter(({ month }) => month === period.month);
      return {
        ...period,
        spentCents: sum(groups),
        ...(groupByCategory && { spentByCategory: groups }),
      };
    }),
  };
}
