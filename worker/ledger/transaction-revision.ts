import { changeFingerprint } from './receipts';

/** The stored values that an editing client could otherwise overwrite. */
export function transactionSnapshot(t: string) {
  return `json_array(${t}.id, ${t}.kind, ${t}.account_id, ${t}.to_account_id,
    ${t}.amount_cents, ${t}.category_id, ${t}.payee, ${t}.note, ${t}.date, ${t}.time,
    ${t}.created_at, ${t}.updated_at, ${t}.recurring_id, ${t}.recurring_due, ${t}.to_check,
    ${t}.original_currency, ${t}.original_cents, ${t}.rate, ${t}.rate_source, ${t}.rate_at, ${t}.rate_day)`;
}

export const transactionRevision = changeFingerprint;
