import { useEffect, useState } from 'react';
import { api } from '../../api';
import { suggestedPayees } from './add-text';

/**
 * The payees used before, to suggest as the payee is typed (Suggest as you type): read for
 * the account the entry is on, whose own come first; null while suggestions are off. Offline
 * or failing, there are none.
 */
export function usePayeeSuggestions(accountId: string | null): string[] | null {
  const [payees, setPayees] = useState<string[]>([]);
  useEffect(() => {
    if (accountId == null) return;
    let current = true;
    api
      .getPayeeCategories(accountId)
      .then((answer) => current && setPayees(suggestedPayees(answer.payees)))
      .catch(() => current && setPayees([]));
    return () => {
      current = false;
    };
  }, [accountId]);
  return accountId == null ? null : payees;
}
