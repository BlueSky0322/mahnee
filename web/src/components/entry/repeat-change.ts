import type { LedgerChange } from '@shared/api';
import type { TransactionKind } from '@shared/ledger';
import type { Schedule } from '@shared/recurring';
import { dayFor, nextAfter } from '@shared/recurring';
import { newId } from '../../utils/id';

/**
 * An entry set to repeat, as Add, an account's editor and Activity's editor all make it: a
 * scheduled item on the entry's day of the month or week, the entry itself counting as the
 * first, so it's first due on the next one after the later of the entry's day and today (an
 * old entry never makes the weeks since it due, and none is added for the entry's own day)
 */
export function repeatChange(
  fields: {
    kind: TransactionKind;
    accountId: string;
    toAccountId: string | null;
    categoryId: string | null;
    payee: string | null;
    amountCents: number;
  },
  schedule: Schedule,
  date: string,
  today: string,
): Extract<LedgerChange, { op: 'addRecurring' }> {
  const day = dayFor(schedule, date);
  return {
    op: 'addRecurring',
    recurring: {
      id: newId(),
      kind: fields.kind,
      accountId: fields.accountId,
      toAccountId: fields.toAccountId,
      amountCents: fields.amountCents,
      categoryId: fields.categoryId,
      payee: fields.payee,
      schedule,
      day,
      startDate: date,
      nextDue: nextAfter(schedule, day, date > today ? date : today),
    },
  };
}
