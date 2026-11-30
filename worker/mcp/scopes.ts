export const READ_SCOPE = 'ledger:read';
export const WRITE_SCOPE = 'ledger:write';
export const TRANSACTION_SCOPE = 'transactions:manage';
export const ORGANISATION_SCOPE = 'accounts:manage';
export const BALANCE_SCOPE = 'balances:adjust';
export const IMPORT_SCOPE = 'statements:import';
export const BUDGET_READ_SCOPE = 'budgets:read';
export const BUDGET_WRITE_SCOPE = 'budgets:write';

export const permissions = [
  {
    scope: READ_SCOPE,
    name: 'Read ledger',
    detail: 'View accounts, balances, categories, transactions and spending history.',
    tools: [
      'list_accounts',
      'list_categories',
      'search_transactions',
      'get_month_summary',
      'get_spending_history',
    ],
  },
  {
    scope: WRITE_SCOPE,
    name: 'Add expenses',
    detail: 'Record spending and update account balances.',
    tools: ['record_expense'],
  },
  {
    scope: TRANSACTION_SCOPE,
    name: 'Manage transactions',
    detail: 'Record income and transfers. Edit or delete existing entries.',
    tools: ['record_income', 'record_transfer', 'update_transaction', 'delete_transaction'],
  },
  {
    scope: ORGANISATION_SCOPE,
    name: 'Manage accounts and categories',
    detail: 'Create, edit or archive accounts and categories.',
    tools: ['create_account', 'update_account', 'create_category', 'update_category'],
  },
  {
    scope: BALANCE_SCOPE,
    name: 'Adjust balances',
    detail: 'Record a balance correction or bring an account to zero.',
    tools: ['adjust_account_balance', 'reset_account'],
  },
  {
    scope: IMPORT_SCOPE,
    name: 'Import statements',
    detail: 'Compare statement rows and save reviewed entries. Also select Read ledger.',
    tools: ['import_transactions'],
  },
  {
    scope: BUDGET_READ_SCOPE,
    name: 'Read budgets',
    detail: 'View spending limits, spending against them and amounts left.',
    tools: ['list_budgets'],
  },
  {
    scope: BUDGET_WRITE_SCOPE,
    name: 'Set budgets',
    detail: 'Change overall and category spending limits.',
    tools: ['set_budget'],
  },
];

export const SCOPES = permissions.map(({ scope }) => scope);
export const toolScopes = new Map<string, string[]>(
  permissions.flatMap(({ scope, tools }) =>
    tools.map((tool): [string, string[]] => [
      tool,
      scope === IMPORT_SCOPE ? [READ_SCOPE, scope] : [scope],
    ]),
  ),
);
