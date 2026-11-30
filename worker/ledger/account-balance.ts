/** Balance of the accounts row aliased as a, in its current booked currency. */
export const accountBalanceSql = `a.opening_cents
  + COALESCE((
    SELECT SUM(CASE t.kind WHEN 'income' THEN t.amount_cents ELSE -t.amount_cents END)
    FROM transactions t WHERE t.email = a.email AND t.account_id = a.id
  ), 0)
  + COALESCE((
    SELECT SUM(t.amount_cents) FROM transactions t
    WHERE t.email = a.email AND t.to_account_id = a.id AND t.kind = 'transfer'
  ), 0)
  + COALESCE((
    SELECT SUM(j.amount_cents) FROM balance_adjustments j
    WHERE j.email = a.email AND j.account_id = a.id
  ), 0)`;
