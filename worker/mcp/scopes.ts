export const READ_SCOPE = 'ledger:read';
export const WRITE_SCOPE = 'ledger:write';
export const TRANSACTION_SCOPE = 'transactions:manage';
export const ORGANISATION_SCOPE = 'accounts:manage';
export const BALANCE_SCOPE = 'balances:adjust';
export const IMPORT_SCOPE = 'statements:import';
export const BUDGET_READ_SCOPE = 'budgets:read';
export const BUDGET_WRITE_SCOPE = 'budgets:write';

export const permissionGroups = [
  {
    id: 'view',
    name: 'View finances',
    detail: 'See balances, transactions, spending and budgets.',
    permissions: [
      {
        scope: READ_SCOPE,
        name: 'Read ledger',
        tools: [
          'list_accounts',
          'list_categories',
          'search_transactions',
          'get_month_summary',
          'get_spending_history',
        ],
      },
      {
        scope: BUDGET_READ_SCOPE,
        name: 'Read budgets',
        tools: ['list_budgets'],
      },
    ],
  },
  {
    id: 'expenses',
    name: 'Add expenses',
    detail: 'Record new spending against an account.',
    permissions: [
      {
        scope: WRITE_SCOPE,
        name: 'Add expenses',
        tools: ['record_expense'],
      },
    ],
  },
  {
    id: 'manage',
    name: 'Manage ledger',
    detail:
      'Edit or delete entries, manage accounts, categories and budgets, and reset balances. Import statements with view access.',
    permissions: [
      {
        scope: TRANSACTION_SCOPE,
        name: 'Manage transactions',
        tools: ['record_income', 'record_transfer', 'update_transaction', 'delete_transaction'],
      },
      {
        scope: ORGANISATION_SCOPE,
        name: 'Manage accounts and categories',
        tools: [
          'create_account',
          'update_account',
          'create_category',
          'update_category',
          'delete_category',
        ],
      },
      {
        scope: BALANCE_SCOPE,
        name: 'Adjust balances',
        tools: ['adjust_account_balance', 'reset_account'],
      },
      {
        scope: BUDGET_WRITE_SCOPE,
        name: 'Set budgets',
        tools: ['set_budget'],
      },
      {
        scope: IMPORT_SCOPE,
        name: 'Import statements',
        tools: ['import_transactions'],
      },
    ],
  },
];

export function scopesForGroups(ids: string[]) {
  if (ids.some((id) => !permissionGroups.some((group) => group.id === id))) return [];
  const selected = permissionGroups
    .filter((group) => ids.includes(group.id))
    .flatMap((group) => group.permissions.map(({ scope }) => scope));
  return selected.filter((scope) => scope !== IMPORT_SCOPE || selected.includes(READ_SCOPE));
}

export function grantLabels(granted: string[]) {
  return permissionGroups.flatMap((group) => {
    const eligible = group.permissions.filter(
      ({ scope }) => scope !== IMPORT_SCOPE || granted.includes(READ_SCOPE),
    );
    const held = eligible.filter(({ scope }) => granted.includes(scope));
    if (!held.length) return [];
    if (held.length === eligible.length) return [group.name];
    return [held.map(({ name }) => name).join(', ')];
  });
}

const permissions = permissionGroups.flatMap((group) => group.permissions);
export const SCOPES = permissions.map(({ scope }) => scope);
export const toolScopes = new Map<string, string[]>(
  permissions.flatMap(({ scope, tools }) =>
    tools.map((tool): [string, string[]] => [
      tool,
      scope === IMPORT_SCOPE ? [READ_SCOPE, scope] : [scope],
    ]),
  ),
);
