import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import { MAX_FILE_NAME, type Category, type LedgerChange } from '../../shared/api';
import { categoriesOrDefaults } from '../../shared/categories';
import {
  isDay,
  MAX_NOTE,
  MAX_PAYEE,
  MAX_TRANSACTION_CENTS,
  whyNotBetween,
  whyNotInCategory,
} from '../../shared/ledger';
import { ENTRY_CURRENCIES } from '../../shared/rates';
import { isTimeOfDay } from '../../shared/settings';
import type { McpEnv } from '../app';
import { agentChildFingerprint, agentReceiptFingerprint } from '../ledger/changes';
import { listCategories } from '../ledger/read';
import { savedReceipts } from '../ledger/receipts';
import { statementDuplicates } from './import-duplicates';
import {
  changeId,
  checkWriteReceipt,
  ledgerId,
  writeFailure,
  writeIdentity,
  writeLedger,
  writeResult,
} from './write';

const cents = z.number().int().nonnegative().max(MAX_TRANSACTION_CENTS);
const rowInput = z.strictObject({
  kind: z.enum(['expense', 'income', 'transfer']),
  accountId: ledgerId.optional(),
  toAccountId: ledgerId.nullish(),
  categoryId: ledgerId.nullish(),
  amountCents: cents
    .positive()
    .describe('Full statement amount in the given currency, always positive.'),
  personalShareCents: cents
    .optional()
    .describe(
      'Expense only: the personal portion to book. The remainder stays outside the ledger.',
    ),
  currency: z.enum(ENTRY_CURRENCIES),
  date: z.string().length(10).refine(isDay),
  time: z.string().length(5).refine(isTimeOfDay).nullish(),
  payee: z.string().trim().max(MAX_PAYEE).nullish(),
  note: z.string().trim().max(MAX_NOTE).nullish(),
  confirmDuplicate: z
    .boolean()
    .optional()
    .describe('Include this row even if it matches one already booked.'),
});
const input = z.strictObject({
  ...writeIdentity,
  accountId: ledgerId
    .optional()
    .describe('Default account for these rows. An individual row may override it.'),
  fileName: z.string().trim().min(1).max(MAX_FILE_NAME).default('Statement import'),
  rows: z.array(rowInput).min(1).max(40),
  dryRun: z
    .boolean()
    .default(false)
    .describe('Preview rows without saving or reserving the request ID.'),
});
type Row = Omit<z.infer<typeof rowInput>, 'accountId'> & { accountId: string | null };
type Status =
  | 'new'
  | 'likely_duplicate'
  | 'needs_category'
  | 'needs_account'
  | 'invalid'
  | 'zero_share'
  | 'created'
  | 'skipped_duplicate';

function rowResult(
  row: Row,
  index: number,
  status: Status,
  extra?: {
    reason?: string;
    willImport?: boolean;
    transactionId?: string;
    duplicateComparison?: string;
  },
) {
  const own = row.personalShareCents ?? row.amountCents;
  return {
    row: index + 1,
    status,
    currency: row.currency,
    statementAmountCents: row.amountCents,
    personalAmountCents: own,
    untrackedCents: row.amountCents - own,
    ...extra,
  };
}

function reviewRow(
  row: Row,
  index: number,
  active: Set<string>,
  categories: Category[],
  duplicate: boolean,
  home: string,
) {
  const { kind, accountId, toAccountId, categoryId, personalShareCents } = row;
  if (personalShareCents != null && (kind !== 'expense' || personalShareCents > row.amountCents))
    return rowResult(row, index, 'invalid', {
      reason:
        'A personal share must be at most the full amount and is only available for expenses.',
    });
  if (
    !accountId ||
    !active.has(accountId) ||
    (kind === 'transfer' && (!toAccountId || !active.has(toAccountId)))
  )
    return rowResult(row, index, 'needs_account', {
      reason: 'Choose an existing active account for each side.',
    });
  if (
    kind === 'transfer' ? !!categoryId || !!whyNotBetween(accountId, toAccountId!) : !!toAccountId
  )
    return rowResult(row, index, 'invalid', {
      reason:
        'Transfers go between distinct accounts and have no category. Only transfers take a destination.',
    });
  if (personalShareCents === 0) return rowResult(row, index, 'zero_share');
  if (duplicate && !row.confirmDuplicate)
    return rowResult(row, index, 'likely_duplicate', { willImport: false });
  if (kind !== 'transfer') {
    const category = categories.find((c) => c.id === categoryId);
    if (!category || whyNotInCategory(category, kind))
      return rowResult(row, index, 'needs_category', {
        reason: 'Choose an active category of the matching kind.',
      });
  }
  return rowResult(row, index, duplicate ? 'likely_duplicate' : 'new', {
    willImport: true,
    duplicateComparison: row.currency === home ? 'booked_home_amount' : 'original_currency_only',
  });
}

export function registerImportTool(server: McpServer, env: McpEnv, email: string) {
  server.registerTool(
    'import_transactions',
    {
      title: 'Import statement transactions',
      description:
        'Preview or commit up to 40 normalized statement rows in one batch. Dry-run first to review likely duplicates by account, date, signed amount and payee. Home-currency amounts match booked cents; foreign amounts match only known originals. Amounts may match the gross charge or your explicitly supplied share. Commit skips likely duplicates unless confirmed row by row. Supply existing account and category IDs; transfers need a destination and no category. Retry a lost response with identical rows and request ID.',
      inputSchema: input,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ expectedAccount, requestId, dryRun, accountId, fileName, rows: submitted }) => {
      if (expectedAccount.toLowerCase() !== email)
        return writeFailure(
          'The signed-in account changed. Check the email in the server instructions.',
        );
      const rows: Row[] = submitted.map((row) => ({
        ...row,
        accountId: row.accountId ?? accountId ?? null,
      }));
      const operation = {
        source: 'import_transactions',
        expectedAccount,
        requestId,
        input: { fileName, rows },
      };
      try {
        const ids = await Promise.all(rows.map((_, i) => changeId(requestId, i + 1)));
        // Receipts survive edits, deletion and Undo. They also answer which rows this
        // operation admitted when a concurrent identical call saw a different ledger.
        async function committed() {
          const [saved, group] = await Promise.all([
            savedReceipts(env.DB, email, ids),
            agentReceiptFingerprint(operation),
          ]);
          const fingerprints = await Promise.all(ids.map((id) => agentChildFingerprint(group, id)));
          const createdIds = ids.filter((id, i) => saved.get(id) === fingerprints[i]);
          return writeResult({
            importId: createdIds.length ? requestId : null,
            createdIds,
            rows: rows.map((row, i) =>
              createdIds.includes(ids[i])
                ? rowResult(row, i, 'created', { transactionId: ids[i] })
                : rowResult(
                    row,
                    i,
                    row.personalShareCents === 0 ? 'zero_share' : 'skipped_duplicate',
                  ),
            ),
          });
        }
        if (!dryRun) {
          const receipt = await checkWriteReceipt(env, email, operation);
          if (receipt.failure) return receipt.failure;
          if (receipt.saved) return await committed();
        }
        const [duplicates, accounts, rawCategories] = await Promise.all([
          statementDuplicates(env.DB, email, rows),
          env.DB.prepare('SELECT id, archived FROM accounts WHERE email = ?')
            .bind(email)
            .all<{ id: string; archived: number }>(),
          listCategories(env.DB, email),
        ]);
        if (!duplicates)
          return writeFailure(
            'Too many potential matches to check. Import fewer statement rows at a time.',
          );
        const active = new Set(accounts.results.filter((a) => !a.archived).map((a) => a.id));
        const categories = categoriesOrDefaults(rawCategories);
        const changes: LedgerChange[] = [];
        const currencies: (string | null)[] = [];
        const acceptedIds: string[] = [];
        const results = rows.map((row, i) => {
          const result = reviewRow(
            row,
            i,
            active,
            categories,
            duplicates.matches[i],
            duplicates.home,
          );
          if (!result.willImport) return result;
          const { kind, accountId, toAccountId, categoryId, personalShareCents } = row;
          changes.push({
            op: 'addTransaction',
            importId: requestId,
            transaction: {
              id: ids[i],
              kind,
              accountId: accountId!,
              toAccountId: toAccountId ?? null,
              categoryId: categoryId ?? null,
              amountCents: personalShareCents ?? row.amountCents,
              payee: row.payee || null,
              note: row.note || null,
              date: row.date,
              time: row.time ?? null,
            },
          });
          acceptedIds.push(ids[i]);
          currencies.push(row.currency);
          return result;
        });
        const blocked = results.some(
          (r) =>
            r.status === 'invalid' || r.status === 'needs_category' || r.status === 'needs_account',
        );
        if (dryRun || blocked) {
          const preview = {
            dryRun,
            saved: false,
            canCommit: !blocked,
            wouldCreate: changes.length,
            rows: results,
          };
          return { ...writeResult(preview), ...(blocked && !dryRun && { isError: true }) };
        }
        if (changes.length) {
          const accountsUsed = new Set(
            rows.filter((_, i) => acceptedIds.includes(ids[i])).map((r) => r.accountId),
          );
          changes.unshift({
            op: 'addImport',
            import: {
              id: requestId,
              fileName,
              accountId: accountsUsed.size === 1 ? [...accountsUsed][0] : null,
              addedCount: acceptedIds.length,
              skippedCount: rows.length - acceptedIds.length,
            },
          });
          currencies.unshift(null);
        }
        const failure = await writeLedger(env, email, {
          ...operation,
          changes,
          currencies,
          ids: [requestId, ...acceptedIds],
          expectedHomeCurrency: duplicates.home,
          guard: duplicates.guard,
        });
        return failure ?? (await committed());
      } catch {
        return writeFailure(
          'Could not confirm the import. Retry with the same request ID and rows.',
        );
      }
    },
  );
}
