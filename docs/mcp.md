# Connect Mahnee to an MCP client

Add this remote Streamable HTTP URL to your MCP client.

```text
https://mahnee-mcp.shitty-app.workers.dev/api/mcp
```

Sign in with your usual Mahnee account. Only **Read ledger** starts selected. Choose **More permissions** to grant additional tools. An existing client keeps the permissions you approved. Reconnect it when you want to grant more.

| Permission                     | What the assistant can do                                               |
| ------------------------------ | ----------------------------------------------------------------------- |
| Read ledger                    | See account balances, categories, transactions and spending history.    |
| Add expenses                   | Record individual expenses.                                             |
| Manage transactions            | Record income or transfers, edit entries, and delete them.              |
| Manage accounts and categories | Create, edit and archive accounts, categories and subcategories.        |
| Adjust balances                | Add a visible balance adjustment or reset an account's balance to zero. |
| Import statements              | With Read ledger, compare statement rows and save them in a batch.      |
| Read budgets                   | See spending limits, spending against them and the amounts left.        |
| Set budgets                    | Set or clear overall and category limits.                               |

### Claude on the web

1. In **Customize → Connectors**, choose **+ Add → Add custom connector**. Name it **Mahnee** and paste the URL above, including `/api/mcp`.
2. Choose **Sign in now** and **Register automatically** under **OAuth client**, then finish adding the connector. Sign in to Mahnee, choose the permissions to grant Claude, and select **Allow access**.
3. In a chat, open **+ → Connectors** and enable **Mahnee**. With read access, ask “How much have I spent this month?”

For a managed workspace, an authorized admin first adds Mahnee under **Organization settings → Connectors → Add → Custom → Web**. Each member then chooses **Connect** for Mahnee and approves access to their own ledger. [Claude connector settings](https://claude.ai/customize/connectors) · [Anthropic’s custom connector guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

### Codex CLI

```sh
codex mcp add mahnee --url https://mahnee-mcp.shitty-app.workers.dev/api/mcp
```

Follow the browser prompt. If you need to start sign-in manually, run `codex mcp login mahnee`. In a new session, try “How much have I spent this month?” with read access. With Read ledger and Add expenses, try “Record RM 8 spent today on coffee from my wallet under Food.” [Codex MCP configuration](https://developers.openai.com/codex/mcp).

### Change or revoke access

Open **Settings → My account → Connected apps** in the hosted Mahnee app. Each connection shows its permissions. Choose **Disconnect** beside the client you want to revoke. To give it different permissions, connect it again and make a new selection. [Connected apps](https://mahnee-mcp.shitty-app.workers.dev/oauth/authorize/connections).

### Reconnect an existing client

The dedicated reader URL stays the same and needs a fresh OAuth login. The former writer URL ending in `/api/mcp/write` returns HTTP 410. The browser app's former MCP URLs also return 410 to signed-in users.

Remove the old writer entry and any custom `cf-access-token` or bearer-token settings. Point one connection at the URL above and sign in again to choose its permissions. In Codex, use `codex mcp remove <old-name>` for obsolete entries. An existing entry with the correct URL and standard OAuth can use `codex mcp logout mahnee` followed by `codex mcp login mahnee`.

## Reports and budgets

Reports use saved entries. Device changes appear after the outbox syncs. Amounts are whole cents in the stated currency.

| Tool                               | What to ask for                                                                                                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_accounts`, `list_categories` | Account balances, archive status, and IDs to use in other tools. Categories include parent IDs.                                                                                                         |
| `search_transactions`              | Filter by payee or note, account, category, kind or inclusive dates. Pages hold up to 50 entries. For later pages, send the returned cursor with the same filters.                                      |
| `get_month_summary`                | Give a financial month (`YYYY-MM`) or inclusive `from` and `to` dates. Results include income, spending, and category names alongside IDs. Use corresponding date ranges for month-to-date comparisons. |
| `get_spending_history`             | Request up to 24 financial months at once. Zero-spend months are included. Set `groupByCategory` to calculate a median for a category.                                                                  |
| `list_budgets`, `set_budget`       | Use a top-level expense category or omit it for the overall budget. Choose an ongoing limit or an override for one month. Clearing an override restores the ongoing limit.                              |

## Recording and changing entries

Every write takes the signed-in email as `expectedAccount` and a random 16-character lowercase hexadecimal `requestId`. The client gets the email in its initialization instructions. Retry the same operation with the same ID and inputs if a reply is lost.

- **Expenses, income and transfers.** Use `record_expense`, `record_income` or `record_transfer`. Send positive whole cents, an explicit currency, and the date. Transfers name both accounts. Expense and income entries name a matching category. For a receipt, put the merchant in `payee`, and use `note` for a breakdown. Ask which account to use if the receipt is ambiguous.
- **Editing.** `update_transaction` preserves omitted fields. Pass `null` to clear payee, note or time. Supply the revision from search for an edit or `delete_transaction` to catch intervening changes.
- **Accounts and categories.** `create_account` needs an explicit request from the person and uses the ledger's home currency. A statement mentioning an unfamiliar account is a reason to ask. `create_category` accepts a same-kind parent. `update_account` and `update_category` can rename or archive an existing item. Confirm an account archive after explaining that its balance leaves active totals.
- **Balance corrections.** `adjust_account_balance` takes a signed change or a target balance. `reset_account` brings the balance to zero after confirmation. These adjustments stay in account history and are excluded from income and spending. Give the account’s current currency. Reset requires explicit confirmation. An account’s opening balance remains the starting point.

## Importing a statement

Use `import_transactions` with the account and up to 40 rows. Ask for a preview with `dryRun: true`. Review likely duplicates and resolve unknown accounts or categories, then send the reviewed rows to save. A successful batch returns the created transaction IDs. Mahnee also lists imports that added entries in Settings for undo.

Enter the full statement amount unless the person explicitly asks to log their share. For example, if the bank debited RM80 and the person's share including service charge and tax was RM50, send `amountCents: 8000` and `personalShareCents: 5000`. The preview shows the RM30 difference. Only RM50 is booked, so the ledger balance can differ from the bank by RM30. The statement itself cannot identify a shared payment.

## Local development

The Worker integration tests run the OAuth client against local storage and a synthetic ledger.

```sh
yarn vitest run worker/test/mcp.test.ts
```

Follow the local app setup to install dependencies, configure a synthetic `DEV_USER_EMAIL` in `.dev.vars`, and migrate local D1. Start the dedicated MCP Worker on loopback with the same email and ledger. Wrangler keeps its OAuth grants in local KV. [Local app setup](../README.md#running-it).

```sh
yarn dev:mcp
```

In another terminal, run `codex mcp add mahnee-local --url http://127.0.0.1:8788/api/mcp` and complete OAuth consent. The local browser identity stands in for Cloudflare Access. The MCP client still obtains and presents its own OAuth token.

## Hosted deployment

The **Deploy MCP** workflow runs after a successful **Build and Deploy** on `main`. It can also be started manually on `main`. It deploys the dedicated Worker against the existing ledger D1 database. It provisions the OAuth KV namespace and a Cloudflare Access application for `/oauth/authorize` and its descendants, using the browser app's reusable sign-in policies. OAuth discovery, client registration and token exchange are accessible to remote clients. Ledger tools require a bearer token issued for this resource.

Deployment uses the repository's `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. The token needs Workers Scripts, Workers KV Storage, and Access Apps and Policies write permissions. The workflow verifies the active deployment before retiring the former reader and writer Access applications. The optional `WISE_TOKEN` secret enables Wise on this Worker. Frankfurter supplies rates when Wise is unavailable. [Deployment workflow](../.github/workflows/mcp.yml) · [Security and recovery](security.md).
