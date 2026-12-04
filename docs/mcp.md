# Connect Mahnee to an MCP client

Add this remote Streamable HTTP URL to your MCP client.

```text
https://mahnee-mcp.shitty-app.workers.dev/api/mcp
```

Sign in with your usual Mahnee account. Choose any combination of the three permissions. Only **View finances** starts selected.

| Permission    | What the assistant can do                                                                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| View finances | See balances, categories, transactions, spending history and budgets.                                                                                                               |
| Add expenses  | Record individual expenses.                                                                                                                                                         |
| Manage ledger | Record income and transfers, edit or delete entries, manage accounts and categories, adjust or reset balances, and set budgets. Also select **View finances** to import statements. |

### Claude on the web

1. In **Customize → Connectors**, choose **+ Add → Add custom connector**. Name it **Mahnee** and paste the URL above, including `/api/mcp`.
2. Choose **Sign in now** and **Register automatically** under **OAuth client**, then finish adding the connector. Sign in to Mahnee, choose the permissions to grant Claude, and select **Allow access**.
3. In a chat, open **+ → Connectors** and enable **Mahnee**. With read access, ask “How much have I spent this month?”

For a managed workspace, an authorized admin first adds Mahnee under **Organization settings → Connectors → Add → Custom → Web**. Each member then chooses **Connect** for Mahnee and approves access to their own ledger. [Claude connector settings](https://claude.ai/customize/connectors) · [Anthropic’s custom connector guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

### Codex CLI

```sh
codex mcp add mahnee --url https://mahnee-mcp.shitty-app.workers.dev/api/mcp
```

Follow the browser prompt. If you need to start sign-in manually, run `codex mcp login mahnee`. In a new session, try “How much have I spent this month?” with **View finances**. With **View finances** and **Add expenses**, try “Record RM 8 spent today on coffee from my wallet under Food.” [Codex MCP configuration](https://developers.openai.com/codex/mcp).

### Change or revoke access

Existing OAuth connections keep exactly the permissions you approved. For example, a client that could only read the ledger still needs your approval to read budgets. Open **Settings → My account → Connected apps** to see or disconnect a grant. To change a client’s permissions, disconnect it and reconnect with your new selection. [Connected apps](https://mahnee-mcp.shitty-app.workers.dev/oauth/authorize/connections).

### Migrate a client that used a Cloudflare Access token

The dedicated reader URL accepts OAuth connections. The former writer URL ending in `/api/mcp/write` returns HTTP 410. The browser app's former MCP URLs also return 410 to signed-in users.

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
- **Accounts and categories.** `create_account` needs an explicit request from the person and uses the ledger's home currency. A statement mentioning an unfamiliar account is a reason to ask. `create_category` accepts a same-kind parent. `update_account` and `update_category` can rename or archive an existing item. Confirm an account archive after explaining that its balance leaves active totals. `delete_category` permanently deletes a category after the person agrees that its entries and scheduled items move to Other and its budget goes; Other, a kind's last category and one with subcategories are refused.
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

After deploying the app on `main`, **Build and Deploy** calls **Deploy MCP** for the same commit. Documentation-only runs skip both deployments. To redeploy just the connector, run **Deploy MCP** manually on `main`. [Deployment rules](../README.md#deploying).

The dedicated Worker uses the existing ledger D1 database. Its deployment provisions the OAuth KV namespace and a Cloudflare Access application for `/oauth/authorize` and its descendants, using the browser app's reusable sign-in policies. OAuth discovery, client registration and token exchange are accessible to remote clients. Ledger tools require a bearer token issued for this resource.

Deployment uses the repository's `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. The token needs Workers Scripts, Workers KV Storage, and Access Apps and Policies write permissions. The workflow verifies the active deployment before retiring the former reader and writer Access applications. The optional `WISE_TOKEN` secret enables Wise on this Worker. Frankfurter supplies rates when Wise is unavailable. [Deployment workflow](../.github/workflows/mcp.yml) · [Security and recovery](security.md).
