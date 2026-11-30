import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import { budgetFigures, MAX_BUDGET_CENTS, OVERALL_BUDGET_ID } from '../../shared/budgets';
import { isPeriodMonth } from '../../shared/period';
import type { McpEnv } from '../app';
import { readBudgetMonth } from '../ledger/summary';
import { ledgerId, writeFailure, writeIdentity, writeLedger, writeResult } from './write';

const month = z
  .string()
  .length(7)
  .refine(isPeriodMonth, 'Give a financial month in YYYY-MM format.');
const period = z.enum(['every_month', 'one_month']);
const cents = z.number().int();
const amount = cents.positive().max(MAX_BUDGET_CENTS);
const budgetFields = {
  categoryId: ledgerId.nullable().describe('Null means the overall spending budget.'),
  period,
  carryOver: z.boolean(),
};
const listInput = z.strictObject({
  month: month.optional().describe('Financial month. Defaults to the current personal month.'),
  categoryId: ledgerId
    .nullable()
    .optional()
    .describe('Omit for every budget, or use null for the overall budget.'),
});
const listOutput = z.object({
  month,
  firstDay: z.string(),
  lastDay: z.string(),
  currency: z.string(),
  budgets: z.array(
    z.object({
      ...budgetFields,
      categoryName: z.string().nullable(),
      amountCents: amount,
      spentCents: cents,
      availableCents: cents,
      carriedCents: cents,
      leftCents: cents,
      recurring: z
        .object({ amountCents: amount, carryOver: z.boolean(), lastMonthLeftCents: cents })
        .optional(),
    }),
  ),
});
const setInput = z
  .strictObject({
    ...writeIdentity,
    categoryId: ledgerId.nullable().optional().describe('Omit for the overall spending budget.'),
    month,
    period,
    amountCents: amount.nullable().describe('Whole booked cents. Null clears the selected budget.'),
    carryOver: z
      .boolean()
      .default(false)
      .describe('Carry the preceding balance for an ongoing budget.'),
  })
  .refine(({ period, carryOver }) => period !== 'one_month' || !carryOver, {
    path: ['carryOver'],
    message: 'A one-month budget cannot carry over.',
  });
const setOutput = z.object({ ...budgetFields, month, amountCents: amount.nullable() });

export function registerBudgetReads(server: McpServer, db: D1Database, email: string) {
  server.registerTool(
    'list_budgets',
    {
      title: 'List budgets',
      description:
        'See the effective overall and category budgets for a financial month. Amounts are whole booked cents, with child-category spending counted in its parent.',
      inputSchema: listInput,
      outputSchema: listOutput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ month, categoryId }) => {
      try {
        const read = await readBudgetMonth(db, email, month);
        const categories = new Map(read.categories.map((category) => [category.id, category]));
        const spending = new Map<string, number>();
        let overall = 0;
        for (const { categoryId, cents } of read.spentByCategory) {
          const top = categories.get(categoryId)?.parentId ?? categoryId;
          spending.set(top, (spending.get(top) ?? 0) + cents);
          overall += cents;
        }
        return writeResult(
          listOutput.parse({
            ...read,
            budgets: read.budgets
              .filter(
                (budget) =>
                  categoryId === undefined ||
                  (categoryId ?? OVERALL_BUDGET_ID) === budget.categoryId,
              )
              .map((budget) => {
                const isOverall = budget.categoryId === OVERALL_BUDGET_ID;
                const spentCents = isOverall ? overall : spending.get(budget.categoryId) ?? 0;
                return {
                  ...budget,
                  categoryId: isOverall ? null : budget.categoryId,
                  categoryName: isOverall ? null : categories.get(budget.categoryId)?.name ?? null,
                  period: budget.period ?? 'every_month',
                  spentCents,
                  ...budgetFigures(budget, spentCents),
                };
              }),
          }),
        );
      } catch {
        return writeFailure('Could not read the budgets. Try again.');
      }
    },
  );
}

export function registerBudgetWrites(server: McpServer, env: McpEnv, email: string) {
  server.registerTool(
    'set_budget',
    {
      title: 'Set a budget',
      description:
        'Set or clear an overall or top-level expense-category budget in whole booked cents. An ongoing budget applies until a later scheduled change. A one-month budget overrides that month without changing the ongoing plan.',
      inputSchema: setInput,
      outputSchema: setOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      const { categoryId, month, period, amountCents, carryOver } = input;
      const failure = await writeLedger(env, email, {
        ...input,
        source: 'set_budget',
        input,
        changes: [
          {
            op: 'setBudget',
            categoryId: categoryId ?? OVERALL_BUDGET_ID,
            fromMonth: month,
            period,
            amountCents,
            carryOver,
          },
        ],
      });
      return (
        failure ??
        writeResult({
          categoryId: categoryId ?? null,
          month,
          period,
          amountCents,
          carryOver: amountCents !== null && carryOver,
        })
      );
    },
  );
}
