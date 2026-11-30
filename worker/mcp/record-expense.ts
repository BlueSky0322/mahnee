// Record one expense through the same checks, rates and durable receipts as an app entry.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import { isDay, MAX_NOTE, MAX_PAYEE, MAX_TRANSACTION_CENTS } from '../../shared/ledger';
import { ENTRY_CURRENCIES } from '../../shared/rates';
import { isTimeOfDay } from '../../shared/settings';
import type { McpEnv } from '../app';
import { ledgerId as id, writeExpense, writeIdentity, writeResult } from './write';

const input = z.strictObject({
  ...writeIdentity,
  accountId: id.describe(
    'Active payment account ID. With read access, look it up in list_accounts.',
  ),
  categoryId: id.describe(
    'Active expense category ID. With read access, look it up in list_categories.',
  ),
  date: z.string().length(10).refine(isDay, 'Give a valid expense date in YYYY-MM-DD format.'),
  amountCents: z.number().int().positive().max(MAX_TRANSACTION_CENTS),
  currency: z.enum(ENTRY_CURRENCIES).describe('Currency in which amountCents was entered.'),
  payee: z
    .string()
    .max(MAX_PAYEE)
    .optional()
    .describe('The merchant or payee shown on the receipt.'),
  note: z
    .string()
    .max(MAX_NOTE)
    .optional()
    .describe('Optional receipt reference or split context.'),
  time: z.string().length(5).refine(isTimeOfDay, 'Give a local time in HH:MM format.').optional(),
});

export function registerExpenseTool(server: McpServer, env: McpEnv, email: string) {
  server.registerTool(
    'record_expense',
    {
      title: 'Record an expense',
      description:
        'Add an expense in whole cents of the paid currency. Use the merchant and legible purchase date/time from the receipt. Suggest an account or category from the receipt and past entries, and ask when either is unclear. Record only items that belong to the user plus their proportionate tax, service charge and rounding. Ask if their share is unclear. An identical retry records it once.',
      inputSchema: input,
      outputSchema: { transactionId: id },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (expense) => {
      const failure = await writeExpense(env, email, {
        ...expense,
        currencies: [expense.currency],
        changes: [
          {
            op: 'addTransaction',
            transaction: {
              id: expense.requestId,
              kind: 'expense',
              accountId: expense.accountId,
              toAccountId: null,
              amountCents: expense.amountCents,
              categoryId: expense.categoryId,
              date: expense.date,
              time: expense.time ?? null,
              payee: expense.payee ?? null,
              note: expense.note ?? null,
            },
          },
        ],
      });
      return failure ?? writeResult({ transactionId: expense.requestId });
    },
  );
}
