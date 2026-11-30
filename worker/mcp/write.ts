import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod/v4';
import { ROW_ID_CHARS, type ChangesBody } from '../../shared/api';
import type { McpEnv } from '../app';
import { agentReceiptFingerprint, saveLedgerChanges, type AgentReceipt } from '../ledger/changes';
import { changeFingerprint, savedReceipts } from '../ledger/receipts';

export const ledgerId = z.string().regex(new RegExp(`^${ROW_ID_CHARS}$`));

export const writeIdentity = {
  expectedAccount: z
    .string()
    .trim()
    .max(254)
    .pipe(z.email())
    .describe('The signed-in email from the server instructions.'),
  requestId: ledgerId.describe(
    'Generate one random ID per operation and reuse it only for an identical retry.',
  ),
};

export const writeFailure = (text: string): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text }],
});

export const writeResult = (result: Record<string, unknown>): CallToolResult => ({
  structuredContent: result,
  content: [{ type: 'text', text: JSON.stringify(result) }],
});

export const changeId = async (requestId: string, ordinal: number) =>
  ordinal === 0
    ? requestId
    : (await changeFingerprint(['mahnee-mcp-change', requestId, ordinal])).slice(0, 16);

type RequestIdentity = { expectedAccount: string; requestId: string };
type Write = RequestIdentity &
  AgentReceipt &
  Pick<ChangesBody, 'changes' | 'currencies'> & {
    ids?: string[];
  };

const wrongAccount = () =>
  writeFailure('The signed-in account changed. Check the email in the server instructions.');
const conflict = () => writeFailure('That request ID was already used for a different change.');
const uncertain = () =>
  writeFailure('Could not confirm the change. Retry with the same request ID.');

/** A previously saved request can be answered before resolving any of its mutable inputs. */
export async function checkWriteReceipt(
  env: McpEnv,
  email: string,
  write: RequestIdentity & AgentReceipt,
): Promise<{ saved: boolean; failure?: CallToolResult }> {
  if (write.expectedAccount.trim().toLowerCase() !== email.toLowerCase())
    return { saved: false, failure: wrongAccount() };
  try {
    const fingerprint = (await savedReceipts(env.DB, email, [write.requestId])).get(
      write.requestId,
    );
    if (fingerprint == null) return { saved: false };
    if (fingerprint === (await agentReceiptFingerprint(write))) return { saved: true };
    return { saved: false, failure: conflict() };
  } catch {
    return { saved: false, failure: uncertain() };
  }
}

/** Saves one tool operation atomically using the ledger's validations and receipt table. */
export async function writeLedger(
  env: McpEnv,
  email: string,
  write: Write,
): Promise<CallToolResult | null> {
  return applyWrite(env, email, write, write);
}

/** Keep the historical expense fingerprint and response wording for existing MCP clients. */
export function writeExpense(
  env: McpEnv,
  email: string,
  write: RequestIdentity & Pick<ChangesBody, 'changes' | 'currencies'>,
) {
  return applyWrite(env, email, write, 'record_expense');
}

async function applyWrite(
  env: McpEnv,
  email: string,
  write: RequestIdentity & Pick<ChangesBody, 'changes' | 'currencies'> & { ids?: string[] },
  receipt: AgentReceipt | 'record_expense',
): Promise<CallToolResult | null> {
  if (write.expectedAccount.trim().toLowerCase() !== email.toLowerCase()) return wrongAccount();
  const expense = receipt === 'record_expense';
  try {
    const { success } = await env.API_LIMITER.limit({ key: email });
    if (!success)
      return writeFailure('Too many changes. Wait a moment, then retry with the same request ID.');
    const ids =
      write.ids ??
      (await Promise.all(
        Array.from({ length: write.changes.length || 1 }, (_, i) => changeId(write.requestId, i)),
      ));
    if (ids[0] !== write.requestId)
      return writeFailure('The first change must use the request ID.');
    const response = await saveLedgerChanges(
      env,
      email,
      { ids, currencies: write.currencies, changes: write.changes },
      receipt,
    );
    if (response.ok) return null;
    if (response.status >= 500)
      return writeFailure(
        expense
          ? 'Could not record the expense right now. Retry with the same request ID.'
          : 'Could not save right now. Retry with the same request ID.',
      );
    const { error } = await response.json<{ error: string }>();
    if (error === 'That change was saved differently before')
      return expense
        ? writeFailure('That request ID was already used for a different expense.')
        : conflict();
    return writeFailure(error);
  } catch {
    return expense
      ? writeFailure('Could not confirm the expense. Retry with the same request ID.')
      : uncertain();
  }
}
