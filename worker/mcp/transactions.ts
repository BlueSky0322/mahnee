import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import type { LedgerChange } from '../../shared/api';
import {
  isDay,
  MAX_NOTE,
  MAX_PAYEE,
  MAX_TRANSACTION_CENTS,
  TRANSACTION_KINDS,
} from '../../shared/ledger';
import { ENTRY_CURRENCIES } from '../../shared/rates';
import { isTimeOfDay } from '../../shared/settings';
import type { McpEnv } from '../app';
import { ledgerId, writeIdentity, writeLedger, writeResult } from './write';

const day = z.string().length(10).refine(isDay, 'Give a valid date in YYYY-MM-DD format.');
const time = z.string().length(5).refine(isTimeOfDay, 'Give a local time in HH:MM format.');
const amountCents = z.number().int().positive().max(MAX_TRANSACTION_CENTS);
const currency = z.enum(ENTRY_CURRENCIES).describe('Currency in which the amount was entered.');
const entryFields = {
  ...writeIdentity,
  accountId: ledgerId,
  amountCents,
  currency,
  date: day,
  time: time.optional(),
  payee: z.string().max(MAX_PAYEE).optional(),
  note: z.string().max(MAX_NOTE).optional(),
};
const target = {
  ...writeIdentity,
  transactionId: ledgerId.describe('Transaction ID from search_transactions.'),
  expectedRevision: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional()
    .describe(
      'Pass the revision from search_transactions to refuse an entry that changed since you read it.',
    ),
};
const output = { transactionId: ledgerId };
const addAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

export function registerTransactionTools(server: McpServer, env: McpEnv, email: string) {
  const add = (
    source: string,
    input: z.infer<z.ZodObject<typeof entryFields>>,
    targetFields:
      | { kind: 'income'; categoryId: string; toAccountId: null }
      | { kind: 'transfer'; categoryId: null; toAccountId: string },
  ) =>
    writeLedger(env, email, {
      ...input,
      source,
      input,
      currencies: [input.currency],
      changes: [
        {
          op: 'addTransaction',
          transaction: {
            id: input.requestId,
            accountId: input.accountId,
            amountCents: input.amountCents,
            date: input.date,
            time: input.time ?? null,
            payee: input.payee ?? null,
            note: input.note ?? null,
            ...targetFields,
          },
        },
      ],
    });

  server.registerTool(
    'record_income',
    {
      title: 'Record income',
      description:
        'Add one income entry to an active account and income category. Use whole cents and the currency received.',
      inputSchema: z.strictObject({ ...entryFields, categoryId: ledgerId }),
      outputSchema: output,
      annotations: addAnnotations,
    },
    async (input) =>
      (await add('record_income', input, {
        kind: 'income',
        categoryId: input.categoryId,
        toAccountId: null,
      })) ?? writeResult({ transactionId: input.requestId }),
  );

  server.registerTool(
    'record_transfer',
    {
      title: 'Record a transfer',
      description:
        'Move money between two different active accounts. A transfer has no spending or income category.',
      inputSchema: z.strictObject({ ...entryFields, toAccountId: ledgerId }),
      outputSchema: output,
      annotations: addAnnotations,
    },
    async (input) =>
      (await add('record_transfer', input, {
        kind: 'transfer',
        categoryId: null,
        toAccountId: input.toAccountId,
      })) ?? writeResult({ transactionId: input.requestId }),
  );

  server.registerTool(
    'update_transaction',
    {
      title: 'Update a transaction',
      description:
        'Change only the fields you supply. To change an entry into a transfer, supply its destination account; to change a transfer into spending or income, supply the matching category. Pass the revision from search to avoid overwriting an unseen edit.',
      inputSchema: z
        .strictObject({
          ...target,
          kind: z.enum(TRANSACTION_KINDS).optional(),
          accountId: ledgerId.optional(),
          toAccountId: ledgerId.nullable().optional(),
          categoryId: ledgerId.nullable().optional(),
          amountCents: amountCents.optional(),
          currency: currency.optional(),
          date: day.optional(),
          time: time.nullable().optional(),
          payee: z.string().max(MAX_PAYEE).nullable().optional(),
          note: z.string().max(MAX_NOTE).nullable().optional(),
        })
        .refine((i) => (i.amountCents === undefined) === (i.currency === undefined), {
          path: ['currency'],
          message: 'Send the amount and its currency together.',
        }),
      outputSchema: output,
      annotations: { ...addAnnotations, destructiveHint: true },
    },
    async (input) => {
      const { expectedAccount, requestId, transactionId, expectedRevision, currency, ...fields } =
        input;
      const change: Extract<LedgerChange, { op: 'updateTransaction' }> = {
        op: 'updateTransaction',
        id: transactionId,
        ...fields,
      };
      if (fields.kind === 'transfer' && fields.categoryId === undefined) change.categoryId = null;
      if (fields.kind && fields.kind !== 'transfer' && fields.toAccountId === undefined)
        change.toAccountId = null;
      return (
        (await writeLedger(env, email, {
          expectedAccount,
          requestId,
          input,
          source: 'update_transaction',
          changes: [change],
          ...(currency && { currencies: [currency] }),
          ...(expectedRevision && { revision: { transactionId, expectedRevision } }),
        })) ?? writeResult({ transactionId })
      );
    },
  );

  server.registerTool(
    'delete_transaction',
    {
      title: 'Delete a transaction',
      description:
        'Permanently remove one transaction from the ledger. Pass the revision from search to avoid removing a transaction that has changed.',
      inputSchema: z.strictObject(target),
      outputSchema: output,
      annotations: { ...addAnnotations, destructiveHint: true },
    },
    async (input) => {
      const { transactionId, expectedRevision } = input;
      return (
        (await writeLedger(env, email, {
          ...input,
          input,
          source: 'delete_transaction',
          changes: [{ op: 'removeTransaction', id: transactionId }],
          ...(expectedRevision && { revision: { transactionId, expectedRevision } }),
        })) ?? writeResult({ transactionId })
      );
    },
  );
}
