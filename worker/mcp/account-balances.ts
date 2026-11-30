import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import { MAX_TRANSACTION_CENTS } from '../../shared/ledger';
import { HOME_CURRENCIES } from '../../shared/rates';
import type { McpEnv } from '../app';
import { ledgerId, writeFailure, writeIdentity, writeLedger, writeResult } from './write';

const base = {
  ...writeIdentity,
  accountId: ledgerId,
  currency: z.enum(HOME_CURRENCIES).describe('The current currency of this ledger account.'),
};
const cents = z.number().int().min(-MAX_TRANSACTION_CENTS).max(MAX_TRANSACTION_CENTS);
const outputSchema = { accountId: ledgerId, requestId: ledgerId };

export function registerBalanceTools(server: McpServer, env: McpEnv, email: string) {
  server.registerTool(
    'adjust_account_balance',
    {
      title: 'Adjust account balance',
      description:
        'Record a visible balance correction. Supply either a signed delta or the desired current balance in whole cents. Spending, income and the opening balance stay unchanged.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.strictObject({
        ...base,
        deltaCents: cents.optional(),
        targetBalanceCents: cents.optional(),
      }),
      outputSchema,
    },
    async (args) => {
      if ((args.deltaCents === undefined) === (args.targetBalanceCents === undefined)) {
        return writeFailure('Give either deltaCents or targetBalanceCents.');
      }
      if (args.targetBalanceCents === 0)
        return writeFailure('Use reset_account after confirming with the person.');
      const { accountId, requestId, currency, deltaCents, targetBalanceCents } = args;
      const change = {
        op: 'adjustBalance' as const,
        id: requestId,
        accountId,
        currency,
        ...(deltaCents === undefined ? { targetBalanceCents } : { deltaCents }),
      };
      return (
        (await writeLedger(env, email, {
          ...args,
          source: 'adjust_account_balance',
          input: args,
          changes: [change],
        })) ?? writeResult({ accountId, requestId })
      );
    },
  );
  server.registerTool(
    'reset_account',
    {
      title: 'Reset account balance to zero',
      description:
        'Ask the person to confirm this account should have a zero balance. Record the difference as a balance adjustment. All existing history is preserved.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: z.strictObject({
        ...base,
        confirmed: z
          .literal(true)
          .describe(
            'Set only after the person explicitly confirms resetting this account to zero.',
          ),
      }),
      outputSchema,
    },
    async (args) => {
      const { accountId, requestId, currency } = args;
      return (
        (await writeLedger(env, email, {
          ...args,
          source: 'reset_account',
          input: args,
          changes: [
            { op: 'adjustBalance', id: requestId, accountId, currency, targetBalanceCents: 0 },
          ],
        })) ?? writeResult({ accountId, requestId })
      );
    },
  );
}
