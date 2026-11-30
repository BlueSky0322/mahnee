// A month at a glance: what a person spent and received in it, across every account,
// summed here in the database rather than by sending every transaction to the app. A month
// is the person's own (shared/period.ts): from the day their month starts on, read from
// their settings on every read, to the day before the next starts, named for the month
// holding most of its days; the answer says which days it summed (firstDay, lastDay).
//
// Only spending and income count. A transfer moves money between the person's own
// accounts, so it is never spending or income, and is left out by name.
//
// Every total stays exact: a person has at most MAX_ACCOUNTS accounts, each holding at
// most MAX_TRANSACTIONS_PER_ACCOUNT transactions of at most MAX_TRANSACTION_CENTS, so a
// month's spending or income is at most 50 x 100,000 x 1e9 = 5e15 cents, under the 9e15
// a number holds as a whole number exactly. Each list has at most one row per category,
// so at most MAX_CATEGORIES, each with how many transactions make it (at most 5e6) and,
// for a category with only one, its payee.
//
// With them, for Home's calendar and Tidy up: spending by day, one grouped sum over the
// month, so at most 31 rows; and how many spending transactions from the first day of the
// month before to the month's last are in Other (OTHER_EXPENSE_ID) or a category under it,
// one count over that window, with those categories' ids (at most MAX_CATEGORIES).
//
// A month's budgets come with it (shared/budgets.ts): the budgets kept on the person's
// top-level spending categories, and, to work out what each month before left, their
// spending by month (the person's, grouped by periodMonthSql) and top-level category since
// the first budget, subcategories rolled up by their parent as it is now. Read in the same
// batch as the totals, and only through the current financial month. Before a zone is
// known we allow the period holding tomorrow in UTC. The chain runs from the first
// budget (2000 at the earliest) to this month, and the spending read is at most one row
// per month and category.
//
// And the entries from Scheduled in the month (owner decision D8), for "Added this month"
// and the amounts to check: one row per item (at most MAX_RECURRING) with how many and the
// day of its first, and each entry still to check (an item falls at most five times a
// month, so at most five per item).

import { DEFAULT_SETTINGS } from '../../shared/api';
import type { CategoryTotal, DayTotal, MonthSummary, ScheduledInMonth } from '../../shared/api';
import type { BudgetRow } from '../../shared/budgets';
import { isBudgetMonth, monthBudgets, OVERALL_BUDGET_ID } from '../../shared/budgets';
import { OTHER_EXPENSE_ID, tidyUpFrom } from '../../shared/categories';
import { isPeriodMonth, periodMonthOf, periodOf } from '../../shared/period';
import { dayIn } from '../../shared/scheduled';
import { fail, json } from '../http';
import { readMonthSettings } from './month-start';
import { periodMonthSql } from './period-sql';
import { savedIdsStatement } from './receipts';

/** A budget as read: carry over as 0 or 1 */
type KeptBudget = Omit<BudgetRow, 'carryOver'> & { carryOver: 0 | 1 };

/** What was spent in a top-level category (subcategories included) in a month */
interface SpentRow {
  month: string;
  categoryId: string;
  cents: number;
}

interface TotalRow {
  kind: 'expense' | 'income';
  categoryId: string;
  cents: number;
  entries: number;
  /** Only for a category with one transaction, when it names one */
  payee: string | null;
}

/** Entries from Scheduled as read: by item, or (to check) one at a time */
interface ScheduledRow {
  recurringId: string;
  entries: number;
  firstDate: string;
}
interface ToCheckRow {
  recurringId: string;
  id: string;
  date: string;
  amountCents: number;
}

/** Tidy up as read: a category under Other (no count), or the count (no category) */
interface TidyRow {
  categoryId: string | null;
  entries: number | null;
}

const totalsStatement = (db: D1Database, email: string, firstDay: string, lastDay: string) =>
  db
    .prepare(
      `SELECT kind, category_id AS categoryId, SUM(amount_cents) AS cents,
                COUNT(*) AS entries, CASE WHEN COUNT(*) = 1 THEN MAX(payee) END AS payee
       FROM transactions
       WHERE email = ? AND date BETWEEN ? AND ? AND kind IN ('expense', 'income')
       GROUP BY kind, category_id
       ORDER BY cents DESC, category_id`,
    )
    .bind(email, firstDay, lastDay);

function monthTotals(results: TotalRow[]) {
  const byKind = (kind: TotalRow['kind']): CategoryTotal[] =>
    results
      .filter((r) => r.kind === kind)
      .map(({ categoryId, cents, entries, payee }) => ({
        categoryId,
        cents,
        entries,
        ...(payee != null && { payee }),
      }));
  const sum = (totals: CategoryTotal[]) => totals.reduce((all, t) => all + t.cents, 0);
  const spentByCategory = byKind('expense');
  const incomeByCategory = byKind('income');
  const spentCents = sum(spentByCategory);
  const incomeCents = sum(incomeByCategory);
  return {
    spentCents,
    incomeCents,
    leftCents: incomeCents - spentCents,
    spentByCategory,
    incomeByCategory,
  };
}

// Read the denomination alongside the amounts. During a conversion, accounts keep
// their old booked currency until the amounts are swapped.
export const bookedCurrencyStatement = (db: D1Database, email: string) =>
  db
    .prepare(
      `SELECT COALESCE((SELECT currency FROM accounts WHERE email = ?1 LIMIT 1),
                      (SELECT currency FROM user_settings WHERE email = ?1), ?2) AS currency`,
    )
    .bind(email, DEFAULT_SETTINGS.currency);

/**
 * GET /api/summary?month=2026-11: the person's spending and income in that month, in
 * total and by category, each category under its own id (a subcategory's isn't added to
 * its parent's; the app rolls them up for showing)
 */
export async function readSummary(
  db: D1Database,
  email: string,
  params: URLSearchParams,
  pending: string[] = [],
): Promise<Response> {
  const month = params.get('month');
  if (!isPeriodMonth(month)) return fail('Give a month from 2000, like 2026-11', 400);

  const { start, zone } = await readMonthSettings(db, email);
  const { firstDay, lastDay } = periodOf(month, start);
  // Budgets only for a month one can be set in or before (up to the month holding tomorrow
  // in UTC): a month still to come has none, so the chain never walks past this month
  const withBudgets = isBudgetMonth(month, Date.now(), start, zone);
  // In one batch with which of `pending` are saved, and the budgets, so all of it describes
  // the same moment
  const from = tidyUpFrom(month, start);
  const answers = await db.batch<
    | TotalRow
    | DayTotal
    | TidyRow
    | ScheduledRow
    | ToCheckRow
    | KeptBudget
    | SpentRow
    | { id: string }
  >([
    totalsStatement(db, email, firstDay, lastDay),
    db
      .prepare(
        `SELECT date, SUM(amount_cents) AS cents
         FROM transactions
         WHERE email = ? AND date BETWEEN ? AND ? AND kind = 'expense'
         GROUP BY date
         ORDER BY date`,
      )
      .bind(email, firstDay, lastDay),
    // Other's subcategories now, and the count, each row one or the other
    db
      .prepare(
        `SELECT id AS categoryId, NULL AS entries
         FROM categories WHERE email = ?1 AND parent_id = ?2
         UNION ALL
         SELECT NULL, COUNT(*)
         FROM transactions
         WHERE email = ?1 AND kind = 'expense' AND date BETWEEN ?3 AND ?4
           AND (category_id = ?2 OR category_id IN
                 (SELECT id FROM categories WHERE email = ?1 AND parent_id = ?2))`,
      )
      .bind(email, OTHER_EXPENSE_ID, from, lastDay),
    // By the day of each item's first, then the order the items were set up
    db
      .prepare(
        `SELECT t.recurring_id AS recurringId, COUNT(*) AS entries, MIN(t.date) AS firstDate
         FROM transactions t
         LEFT JOIN recurring r ON r.email = t.email AND r.id = t.recurring_id
         WHERE t.email = ? AND t.date BETWEEN ? AND ? AND t.recurring_id IS NOT NULL
         GROUP BY t.recurring_id
         ORDER BY firstDate, MIN(r.position), t.recurring_id`,
      )
      .bind(email, firstDay, lastDay),
    db
      .prepare(
        `SELECT recurring_id AS recurringId, id, date, amount_cents AS amountCents
         FROM transactions
         WHERE email = ? AND date BETWEEN ? AND ? AND to_check = 1
         ORDER BY date, created_at, id`,
      )
      .bind(email, firstDay, lastDay),
    ...(withBudgets ? budgetStatements(db, email, month, start) : []),
    ...(pending.length > 0 ? [savedIdsStatement(db, email, pending)] : []),
  ]);
  const [totals, byDay, tidy, scheduledRows, toCheckRows] = answers;
  const [budgetRows, budgetSpending] = withBudgets ? [answers[5], answers[6]] : [];
  const toCheck = toCheckRows.results as ToCheckRow[];
  const fromScheduled = (scheduledRows.results as ScheduledRow[]).map(
    (r): ScheduledInMonth => ({
      ...r,
      toCheck: toCheck
        .filter((c) => c.recurringId === r.recurringId)
        .map(({ id, date, amountCents }) => ({ id, date, amountCents })),
    }),
  );
  const saved = pending.length > 0 ? answers[answers.length - 1] : undefined;
  const budgets = effectiveBudgets(
    month,
    (budgetRows?.results ?? []) as KeptBudget[],
    (budgetSpending?.results ?? []) as SpentRow[],
  );

  const tidyRows = tidy.results as TidyRow[];
  return json<MonthSummary>({
    month,
    firstDay,
    lastDay,
    ...monthTotals(totals.results as TotalRow[]),
    spentByDay: byDay.results as DayTotal[],
    tidyUp: {
      from,
      entries: tidyRows.find((r) => r.categoryId == null)?.entries ?? 0,
      categoryIds: [
        OTHER_EXPENSE_ID,
        ...tidyRows
          .flatMap((r) => (r.categoryId == null ? [] : [r.categoryId]))
          .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      ],
    },
    // Only when there are any
    ...(budgets.length > 0 && { budgets }),
    ...(fromScheduled.length > 0 && { fromScheduled }),
    // Only for a read that named any
    ...(saved != null && { alreadySaved: (saved.results as { id: string }[]).map((r) => r.id) }),
  });
}

/**
 * The month's budgets as kept, and their spending before it: the budgets that can apply up
 * to `month` on categories at the top level now, in the categories' order; and what was
 * spent in each month (each period, for a month starting on `start`) from the first budget
 * on (none without one) up to the one before, each subcategory's under its parent. A
 * period named for a month can start in the month before, so spending is read from the
 * first of the month before the first budget's; any earlier period read is never asked for.
 */
function budgetStatements(db: D1Database, email: string, month: string, start: number) {
  return [
    db
      .prepare(
        `WITH plans AS (
           SELECT category_id, from_month, amount_cents, carry_over, 'every_month' AS period
           FROM budgets WHERE email = ?1 AND from_month <= ?2
           UNION ALL
           SELECT category_id, from_month, amount_cents, carry_over, period
           FROM budget_extensions WHERE email = ?1 AND from_month <= ?2
             AND (period = 'every_month' OR from_month = ?2)
         )
         SELECT b.category_id AS categoryId, b.from_month AS fromMonth,
                b.amount_cents AS amountCents, b.carry_over AS carryOver, b.period
         FROM plans b
         LEFT JOIN categories c ON c.email = ?1 AND c.id = b.category_id
         WHERE b.category_id = ?3 OR (c.parent_id IS NULL AND c.kind = 'expense')
         ORDER BY c.position, b.category_id, b.from_month`,
      )
      .bind(email, month, OVERALL_BUDGET_ID),
    db
      .prepare(
        `WITH recurring AS (
           SELECT category_id, from_month FROM budgets WHERE email = ?1
           UNION ALL
           SELECT category_id, from_month FROM budget_extensions
           WHERE email = ?1 AND period = 'every_month'
         ), by_category AS (
           SELECT ${periodMonthSql('t.date', '?3')} AS month,
                  COALESCE(c.parent_id, t.category_id) AS categoryId, SUM(t.amount_cents) AS cents
           FROM transactions t
           LEFT JOIN categories c ON c.email = t.email AND c.id = t.category_id
           WHERE t.email = ?1 AND t.kind = 'expense'
             AND t.date >= date((SELECT MIN(from_month) FROM recurring) || '-01', '-1 month')
             AND t.date < ?2
             AND (EXISTS (SELECT 1 FROM recurring WHERE category_id = ?4)
               OR COALESCE(c.parent_id, t.category_id) IN (SELECT category_id FROM recurring))
           GROUP BY month, COALESCE(c.parent_id, t.category_id)
         )
         SELECT month, categoryId, cents FROM by_category
         WHERE categoryId IN (SELECT category_id FROM recurring)
         UNION ALL
         SELECT month, ?4, SUM(cents) FROM by_category
         WHERE EXISTS (SELECT 1 FROM recurring WHERE category_id = ?4)
         GROUP BY month`,
      )
      .bind(email, periodOf(month, start).firstDay, start, OVERALL_BUDGET_ID),
  ];
}

function effectiveBudgets(month: string, rows: KeptBudget[], previousSpend: SpentRow[]) {
  const spent = new Map(
    previousSpend.map(({ month, categoryId, cents }) => [`${month} ${categoryId}`, cents]),
  );
  return monthBudgets(
    month,
    rows.map((row) => ({ ...row, carryOver: row.carryOver === 1 })),
    (when, categoryId) => spent.get(`${when} ${categoryId}`) ?? 0,
  );
}

export async function readBudgetMonth(db: D1Database, email: string, requestedMonth?: string) {
  const { start, zone } = await readMonthSettings(db, email);
  const now = Date.now();
  const month =
    requestedMonth ??
    periodMonthOf(dayIn(zone ?? 'UTC', now) ?? new Date(now).toISOString().slice(0, 10), start);
  const period = periodOf(month, start);
  const [booked, categories, totals, plans, previousSpend] = await db.batch([
    bookedCurrencyStatement(db, email),
    db
      .prepare('SELECT id, name, parent_id AS parentId FROM categories WHERE email = ?')
      .bind(email),
    totalsStatement(db, email, period.firstDay, period.lastDay),
    ...(isBudgetMonth(month, now, start, zone) ? budgetStatements(db, email, month, start) : []),
  ]);
  const budgets = effectiveBudgets(
    month,
    (plans?.results ?? []) as KeptBudget[],
    (previousSpend?.results ?? []) as SpentRow[],
  );
  return {
    ...period,
    currency: (booked.results[0] as { currency: string }).currency,
    categories: categories.results as { id: string; name: string; parentId: string | null }[],
    budgets,
    spentByCategory: monthTotals(totals.results as TotalRow[]).spentByCategory,
  };
}
