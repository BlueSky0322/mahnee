import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import type { LedgerChange } from '../../shared/api';
import { CATEGORY_KINDS, MAX_CATEGORY_NAME } from '../../shared/categories';
import { ACCOUNT_KINDS, MAX_ACCOUNT_NAME, MAX_TRANSACTION_CENTS } from '../../shared/ledger';
import { HOME_CURRENCIES } from '../../shared/rates';
import type { McpEnv } from '../app';
import { ledgerId, writeIdentity, writeLedger, writeResult } from './write';

const accountName = z.string().trim().min(1).max(MAX_ACCOUNT_NAME);
const categoryName = z.string().trim().min(1).max(MAX_CATEGORY_NAME);
const accountKind = z.enum(ACCOUNT_KINDS);
const currency = z.enum(HOME_CURRENCIES);
const create = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const edit = { ...create, destructiveHint: true };
const accountId = { accountId: ledgerId };
const categoryId = { categoryId: ledgerId };

export function registerOrganisationTools(server: McpServer, env: McpEnv, email: string) {
  server.registerTool(
    'create_account',
    {
      title: 'Create a money account',
      description:
        'Only create an account when the person explicitly asks. If a receipt, statement or screenshot mentions an unknown account, ask which account to use. Every account is denominated in the ledger’s home currency.',
      inputSchema: z.strictObject({
        ...writeIdentity,
        confirmedByUser: z
          .literal(true)
          .describe('Set true only when the person explicitly asked to create this account.'),
        name: accountName,
        kind: accountKind,
        currency: currency.describe(
          'The requested account denomination. It must match the current home currency.',
        ),
        openingBalanceCents: z
          .number()
          .int()
          .min(-MAX_TRANSACTION_CENTS)
          .max(MAX_TRANSACTION_CENTS)
          .default(0)
          .describe('Signed opening balance in this currency. Money owed on a card is negative.'),
      }),
      outputSchema: { ...accountId, currency },
      annotations: create,
    },
    async (input) => {
      const id = input.requestId;
      const result = await writeLedger(env, email, {
        ...input,
        input,
        source: 'create_account',
        expectedHomeCurrency: input.currency,
        changes: [
          {
            op: 'addAccount',
            account: {
              id,
              name: input.name,
              kind: input.kind,
              openingCents: input.openingBalanceCents,
            },
          },
        ],
      });
      return result ?? writeResult({ accountId: id, currency: input.currency });
    },
  );

  server.registerTool(
    'update_account',
    {
      title: 'Update a money account',
      description:
        'Rename, change kind, archive or restore an existing account. Changing kind preserves its signed balance. Archiving removes it from active totals and keeps its balance and history.',
      inputSchema: z
        .strictObject({
          ...writeIdentity,
          id: ledgerId,
          name: accountName.optional(),
          kind: accountKind.optional(),
          archived: z.boolean().optional(),
          confirmArchive: z
            .literal(true)
            .optional()
            .describe(
              'Only pass true after the person confirms archiving this account with its existing balance.',
            ),
        })
        .refine(
          (v) => v.name !== undefined || v.kind !== undefined || v.archived !== undefined,
          'Choose a name, kind or archive status.',
        )
        .refine(
          (v) => (v.archived === true) === (v.confirmArchive === true),
          'To archive, confirm that the balance will leave active totals, then set confirmArchive to true.',
        ),
      outputSchema: accountId,
      annotations: edit,
    },
    async (input) => {
      const { id, name, kind, archived } = input;
      const changes: LedgerChange[] = [];
      if (name !== undefined || kind !== undefined)
        changes.push({
          op: 'updateAccount',
          id,
          ...(name !== undefined && { name }),
          ...(kind !== undefined && { kind }),
        });
      if (archived !== undefined) changes.push({ op: 'archiveAccount', id, archived });
      const result = await writeLedger(env, email, {
        ...input,
        input,
        source: 'update_account',
        changes,
      });
      return result ?? writeResult({ accountId: id });
    },
  );

  server.registerTool(
    'create_category',
    {
      title: 'Create a category',
      description:
        'Create a spending or income category. To add a subcategory, supply an active top-level parent of the same kind.',
      inputSchema: z.strictObject({
        ...writeIdentity,
        name: categoryName,
        kind: z.enum(CATEGORY_KINDS),
        parentId: ledgerId.nullable().default(null),
      }),
      outputSchema: categoryId,
      annotations: create,
    },
    async (input) => {
      const { requestId: id, name, kind, parentId } = input;
      const result = await writeLedger(env, email, {
        ...input,
        input,
        source: 'create_category',
        changes: [{ op: 'addCategory', category: { id, name, kind, parentId } }],
      });
      return result ?? writeResult({ categoryId: id });
    },
  );

  server.registerTool(
    'update_category',
    {
      title: 'Update a category',
      description:
        'Rename, move, archive or restore a category. A category keeps its expense or income kind. Set parentId to null to move it to the top level.',
      inputSchema: z
        .strictObject({
          ...writeIdentity,
          id: ledgerId,
          name: categoryName.optional(),
          parentId: ledgerId.nullable().optional(),
          archived: z.boolean().optional(),
        })
        .refine(
          (v) => v.name !== undefined || v.parentId !== undefined || v.archived !== undefined,
          'Choose a name, parent or archive status.',
        ),
      outputSchema: categoryId,
      annotations: edit,
    },
    async (input) => {
      const { id, name, parentId, archived } = input;
      const changes: LedgerChange[] = [];
      if (name !== undefined || parentId !== undefined)
        changes.push({
          op: 'updateCategory',
          id,
          ...(name !== undefined && { name }),
          ...(parentId !== undefined && { parentId }),
        });
      if (archived !== undefined) changes.push({ op: 'archiveCategory', id, archived });
      const result = await writeLedger(env, email, {
        ...input,
        input,
        source: 'update_category',
        changes,
      });
      return result ?? writeResult({ categoryId: id });
    },
  );

  server.registerTool(
    'delete_category',
    {
      title: 'Delete a category',
      description:
        'Permanently delete a category. Its transactions and scheduled items move to Other (Other income for income) and its budget is removed; this cannot be undone. Other, a kind’s last category and a category with subcategories cannot be deleted. Only delete when the person explicitly asks; otherwise offer update_category with archived set to true, which keeps everything.',
      inputSchema: z.strictObject({
        ...writeIdentity,
        id: ledgerId,
        confirmMoveToOther: z
          .literal(true)
          .describe(
            'Set true only after the person agreed that its entries move to Other and its budget is removed.',
          ),
      }),
      outputSchema: categoryId,
      annotations: { ...edit, idempotentHint: false },
    },
    async (input) => {
      const { id } = input;
      const result = await writeLedger(env, email, {
        ...input,
        input,
        source: 'delete_category',
        changes: [{ op: 'deleteCategory', id }],
      });
      return result ?? writeResult({ categoryId: id });
    },
  );
}
