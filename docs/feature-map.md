# Feature map

Where each feature lives, which module owns its state and changes, what it must keep
true, and which tests hold it to that. Read the entry for a feature before extending
it, and update the entry in the same change when its owner, entry points, data flow or
contracts change. Presentation-only changes need no update here.

Keep each entry to what someone extending the feature needs: what it is in a sentence or
two, its owner, its parts, any non-obvious flow, its invariants and its test files. Leave
out screen wording, layout and styling (the screen tests hold those), and don't list test
cases: name the file.

The data model is in [erd.md](erd.md). How the Worker's routes and modules fit together
is at the top of [worker/app.ts](../worker/app.ts). The rules every change follows are
in [AGENTS.md](../AGENTS.md).

| Feature                                                         | State owner (app)            | Worker                         |
| --------------------------------------------------------------- | ---------------------------- | ------------------------------ |
| [Sign-in, profile and settings](#sign-in-profile-and-settings)  | `profile/ProfileContext.tsx` | `accounts/`, `routes/me.ts`    |
| [Accounts](#accounts)                                           | `ledger/ledger.ts`           | `ledger/`, `routes/ledger.ts`  |
| [Categories](#categories)                                       | `ledger/ledger.ts`           | `ledger/`, `routes/ledger.ts`  |
| [Transactions and quick entry](#transactions-and-quick-entry)   | `ledger/ledger.ts`           | `ledger/`, `routes/ledger.ts`  |
| [Month view](#month-view)                                       | `ledger/ledger.ts`           | `ledger/`, `routes/ledger.ts`  |
| [Home at a glance](#home-at-a-glance)                           | `ledger/ledger.ts`           | `ledger/`, `routes/ledger.ts`  |
| [Budgets](#budgets)                                             | `ledger/ledger.ts`           | `ledger/`, `routes/ledger.ts`  |
| [Search and changing many](#search-and-changing-many)           | `ledger/ledger.ts`           | `ledger/`, `routes/ledger.ts`  |
| [Repeating bills and month end](#repeating-bills-and-month-end) | `ledger/ledger.ts`           | `ledger/`, `routes/ledger.ts`  |
| [MCP](#mcp)                                                     | (none; external client)      | `mcp/`, `ledger/`              |
| [Export](#export)                                               | (none; read when asked)      | `ledger/`, `routes/ledger.ts`  |
| [Import](#import)                                               | `ledger/ledger.ts`           | `ledger/`, `routes/ledger.ts`  |
| [Exchange rates](#exchange-rates)                               | `hooks/useRate.ts`           | `currency/`, `routes/rates.ts` |
| [Home currency](#home-currency)                                 | `profile/ProfileContext.tsx` | `currency/`, `routes/me.ts`    |
| [Other currencies](#other-currencies)                           | `ledger/ledger.ts`, profile  | `currency/`, `ledger/`         |
| [Offline start and installing](#offline-start-and-installing)   | `offline/`, `pwa/`           | (none; the API is the same)    |
| [Pages, layouts and Back](#pages-layouts-and-back)              | `hooks/useRoute.ts`          | (none)                         |

App paths are under `web/src/`, Worker paths under `worker/`.

## Sign-in, profile and settings

**What it is.** Cloudflare Access signs people in before the app loads. Settings
(`?settings`, each section at `?settings=<section>`) holds My account (name and picture),
Money (month and week start, main and other currencies), Adding entries, Look and start
(theme, accent, how expenses are coloured, what Home shows, which page opens), Budgets and
reminders, Categories, and Import and export. Phones and tablets show an index of sections;
a computer shows the sections beside the open one. Search
([settings-search.ts](../web/src/components/settings/settings-search.ts), a static index,
no server) opens `?settings=<section>&setting=<key>` with that setting in view.

**Owner.** [profile/ProfileContext.tsx](../web/src/profile/ProfileContext.tsx) loads the
profile, keeps a device copy, and owns every change through `useProfile().change(show, save)`
(the picture through `changePicture`), which shows it at once and undoes it if `save`
fails. The name and preferences can wait on the device in one patch per account
([profile/unsent.ts](../web/src/profile/unsent.ts), `profile-outbox:<email>`), sent on
the `online` event or once `/api/me` answers. The picture and home currency need a
connection.

**Flow.** Settings controls and Change name save through `rememberSettings` and
`rememberName`, batched:

- Each change shows at once and joins the profile outbox straight away. After
  `SETTINGS_QUIET_MS` with no change the batch goes as one `PATCH /api/me`; a field changed
  back to what it was is dropped unsent.
- `flushSettings` sends at once (leaving Settings, page hidden, before Sign out).
- A refused batch of several fields is retried a field at a time; only refused fields go
  back on screen, and only if nothing changed them since. Offline, signed out, or a reply
  that says nothing (`isRetryable`) keeps it waiting; resent after `SETTINGS_RESEND_MS`.
- When the profile provider closes, a save it started finishes for its own account but its
  answer never touches the profile on screen. `profileSettled()` resolves once every save
  has finished; `closeApp` in the test harness waits on it.
- Not batched: home currency, picture, this device's notifications, import.

**Parts.**

- UI: [components/settings/SettingsPage.tsx](../web/src/components/settings/SettingsPage.tsx),
  [MyAccount.tsx](../web/src/components/settings/MyAccount.tsx),
  [common/YouPicture.tsx](../web/src/components/common/YouPicture.tsx),
  [utils/picture.ts](../web/src/utils/picture.ts) (a photo made a small square),
  [SettingsSearch.tsx](../web/src/components/settings/SettingsSearch.tsx),
  [setting-in-view.ts](../web/src/components/settings/setting-in-view.ts),
  [settings-text.ts](../web/src/components/settings/settings-text.ts), the section pages
  ([MoneyPage.tsx](../web/src/components/settings/MoneyPage.tsx),
  [AddingPage.tsx](../web/src/components/settings/AddingPage.tsx),
  [LookPage.tsx](../web/src/components/settings/LookPage.tsx),
  [BudgetsPage.tsx](../web/src/components/settings/BudgetsPage.tsx)) and
  [setting-parts.tsx](../web/src/components/settings/setting-parts.tsx);
  [theme/appearance.ts](../web/src/theme/appearance.ts) applies accent and expense colour.
- API: [worker/accounts/auth.ts](../worker/accounts/auth.ts) checks the Access token (or
  the local dev user), [worker/routes/me.ts](../worker/routes/me.ts) serves `/api/me` and
  `/api/me/picture`, [worker/accounts/profiles.ts](../worker/accounts/profiles.ts) stores
  the profile and settings, [worker/accounts/pictures.ts](../worker/accounts/pictures.ts)
  checks, keeps and serves the picture and copies the Google one.
- Shared: `Settings`, `DEFAULT_SETTINGS` and the profile shapes in
  [shared/api.ts](../shared/api.ts); what each setting takes in
  [shared/settings.ts](../shared/settings.ts); accent shades in
  [shared/accents.ts](../shared/accents.ts).

**Invariants.**

- The picture shown is the chosen one, else the Google copy unless the person chose the
  initial, else none (`shownPicture`). `/api/me/picture` serves only the signed-in
  account's, `private, no-cache` with an ETag and `X-Image-Viewer`; the service worker
  keeps one copy per account and shows it only to that account (`web/public/sw.js` keeps
  copies of `IMAGE_CACHE_PREFIX`, `IMAGE_VIEWER_HEADER` and `PICTURE_PATH`). The server
  takes JPEG, PNG or WebP by its bytes, within `MAX_PICTURE_BYTES` and `MAX_PICTURE_SIDE`.
- Without both Access values set, the API refuses everyone, unless both are blank and a
  local dev user is set (`getUserEmail`).
- A new settings row takes every value from `DEFAULT_SETTINGS`, so defaults change in
  `shared/api.ts` alone. An unknown setting or value is refused and nothing in that request
  is saved. Each setting's column has a CHECK matching `shared/settings.ts`
  (`worker/test/migrations.test.ts`).
- `defaultAccountId` is one of the person's own running accounts, or null for the last
  used; archiving it sets it to null. `monthStartPayId` is one of their own running monthly
  incomes; when that pay stops or turns weekly the month goes back to `monthStartDay`. Both
  follow-ups ride in the same batch as the ledger change. The account and pay are checked
  before the settings save, not in the same batch, so readers fall back the same way: an
  archived default account reads as last used, a pay that no longer fits as `monthStartDay`.
- `monthStartDay` is 1 to 28, or 31 (`LAST_DAY_OF_MONTH`); `scheduledReminderDays` is 1 to
  7, or null; `reminderTime` is any `HH:MM` on the person's clock.
- The app sends the device's named time zone once a start, after a fresh `/api/me`, when it
  differs from the saved one; only a zone the runtime knows (`isTimeZone`), never an offset.
- A profile kept from before a setting existed opens with that setting's default. A stale
  save answer never overwrites a newer change.
- What waits to be sent is shown over both the server's profile and the device copy, so an
  older copy never replaces a newer preference. Each edit merges into the account's
  pending patch in one IndexedDB transaction across tabs; a reply clears only the revisions
  it acknowledged; tabs with Web Locks take turns sending. A waiting patch is kept for its
  own account when someone else signs in (`UNSENT_PREFIXES`) and dropped on sign-out, which
  asks first. Sending it twice changes nothing, so it carries no ids. The app sends it, not
  the service worker.
- Theme and accent are also kept in `localStorage` (`sf-appearance`) so the first paint
  has the right colours. An accent stored from before migration 0007 is drawn as cobalt.
- A setting's row keeps its key (`data-setting`) whatever its control, so search can open it.

**Tests.** [Settings.test.tsx](../web/src/components/settings/Settings.test.tsx),
[AddingPage.test.tsx](../web/src/components/settings/AddingPage.test.tsx),
[LookPage.test.tsx](../web/src/components/settings/LookPage.test.tsx),
[BudgetsPage.test.tsx](../web/src/components/settings/BudgetsPage.test.tsx),
[ProfilePicture.test.tsx](../web/src/components/settings/ProfilePicture.test.tsx),
[settings-search.test.ts](../web/src/components/settings/settings-search.test.ts),
[settings-text.test.ts](../web/src/components/settings/settings-text.test.ts),
[theme/paper-ledger.test.tsx](../web/src/theme/paper-ledger.test.tsx),
[profile/time-zone.test.tsx](../web/src/profile/time-zone.test.tsx),
[profile/pending-wins.test.tsx](../web/src/profile/pending-wins.test.tsx),
[App.test.tsx](../web/src/App.test.tsx), [offline/sw.test.ts](../web/src/offline/sw.test.ts),
[worker/accounts/auth.test.ts](../worker/accounts/auth.test.ts),
[worker/accounts/pictures.test.ts](../worker/accounts/pictures.test.ts),
[worker/test/api.test.ts](../worker/test/api.test.ts) and
[worker/test/migrations.test.ts](../worker/test/migrations.test.ts).

## Reminders

**What it is.** Web push to the installed app: a daily reminder at the person's chosen time
when nothing was added that day, and a reminder 1 to 7 days before a scheduled entry,
naming it and its amount. Set on Budgets and reminders (see Sign-in, profile and settings).

**Owner.** [reminders/push-device.ts](../web/src/reminders/push-device.ts) owns this
device's subscription: its state (`readDeviceState`), turning it on from a tap
(`turnOnHere`), letting it go on sign-out (`letGoHere`) and when another account is signed
in (`releaseForOthers`). The settings belong to the profile. On the server,
[worker/push/reminders.ts](../worker/push/reminders.ts) is the cron job that picks who to
remind.

**Flow.** Allow notifications → `Notification.requestPermission()` → `GET /api/push` (VAPID
public key) → `pushManager.subscribe` → `PUT /api/push/subscription`
([worker/routes/push.ts](../worker/routes/push.ts)) → `push_subscriptions`. The cron (every
15 minutes, `worker/index.ts`) → `sendReminders` → encrypted
([worker/push/encrypt.ts](../worker/push/encrypt.ts), RFC 8291) and signed
([vapid.ts](../worker/push/vapid.ts), RFC 8292) → POST to the push service
([send.ts](../worker/push/send.ts)) → `push` in `web/public/sw.js` shows it. Wording in
[reminder-text.ts](../worker/push/reminder-text.ts); shape, limits and allowed push
services in [shared/push.ts](../shared/push.ts).

**Invariants.**

- One device reminds one account: the endpoint is the key, and subscribing moves it. Writes
  carry `X-Expected-Account`; deletes are scoped by email. At most `MAX_PUSH_DEVICES` per
  account, oldest dropped.
- Endpoints only on the browsers' push services (`isPushService`), checked when kept and
  before each send; the key must be a point on P-256.
- A subscription is made only from the person's tap, never on load. No subscription or no
  time zone, no reminder.
- Each reminder goes to a device at most once per day of the person's, claimed (`daily_on`,
  `scheduled_on`) just before sending, so overlapping or stopped runs never send twice; sent
  at or after the time and not more than two hours after. "Added that day" means saved
  during the person's local day (DST and half-hour zones included), not from Scheduled.
- Only items that will be added on their own are named: running, not asking first, account
  and category not archived, due on that day.
- A push service's 400, 404 or 410, or unusable keys, delete the subscription; 401 or 403
  only at the third in a row; 429, 5xx or no answer return the claim and back off 15, 30,
  60, then 120 minutes (`failures`, `retry_at`); a redirect is never followed.
- At most 50 devices a run, longest-waiting first, six at once; one device's failure doesn't
  stop the others.
- Each message carries its account's tag (`accountTag`, a hash, never the email);
  `web/public/sw.js` shows its content only while that account is signed in there, otherwise
  a generic message, and opens only the app's own pages.
- Nothing about a person, no payload, endpoint or key, is logged.

**Tests.** [worker/test/reminders.test.ts](../worker/test/reminders.test.ts),
[worker/push/encrypt.test.ts](../worker/push/encrypt.test.ts),
[offline/sw.test.ts](../web/src/offline/sw.test.ts) and
[BudgetsPage.test.tsx](../web/src/components/settings/BudgetsPage.test.tsx).

## Accounts

**What it is.** The places a person's money is (cash, bank accounts, cards, e-wallets),
each with its balance, on Accounts (`?accounts`), with one account's page and register at
`?account=<id>` (beside the list on a computer). Accounts can be added, renamed, have their
kind or opening balance changed, archived (with Undo) and brought back. A card's balance is
what's owed on it. Balance corrections are signed journal rows in the register that change
the running balance and keep the opening balance
([balance calculation](../worker/ledger/account-balance.ts),
[migration 0017](../migrations/0017_balance_adjustments.sql)). The Worker's `accounts/`
folder is sign-in; the ledger is `ledger/`.

**Owner.** [ledger/ledger.ts](../web/src/ledger/ledger.ts) keeps the ledger (accounts,
categories and repeating items, one request) in the query cache (`LEDGER_KEY`), with a
device copy (`ledger-v1`). `change(...changes)` is the only way the ledger changes: it
shows the changes at once ([ledger/apply.ts](../web/src/ledger/apply.ts)), then hands them
to [ledger/save-queue.ts](../web/src/ledger/save-queue.ts), which keeps them in the
person's outbox ([offline/outbox.ts](../web/src/offline/outbox.ts)) and sends them in
order, one request at a time, in batches of at most `MAX_CHANGES` and `MAX_CHANGES_BYTES`,
each with its id (`cid`). Screens read through `useAccounts()` and `useUnsaved()` in
[ledger/useLedger.ts](../web/src/ledger/useLedger.ts).

**Parts.**

- UI: [components/accounts/AccountsPage.tsx](../web/src/components/accounts/AccountsPage.tsx),
  [AccountsList.tsx](../web/src/components/accounts/AccountsList.tsx),
  [AccountPage.tsx](../web/src/components/accounts/AccountPage.tsx),
  [AccountPane.tsx](../web/src/components/accounts/AccountPane.tsx),
  [account-actions.ts](../web/src/components/accounts/account-actions.ts),
  [AccountForm.tsx](../web/src/components/accounts/AccountForm.tsx) and
  [account-text.ts](../web/src/components/accounts/account-text.ts). Undo and every other
  message go through [utils/toasts.ts](../web/src/utils/toasts.ts), drawn by
  [components/ui/Toasts.tsx](../web/src/components/ui/Toasts.tsx); dismissing an Undo never
  undoes, and only deletes add up into one Undo (up to `MAX_BULK_TRANSACTIONS`).
- API: [worker/routes/ledger.ts](../worker/routes/ledger.ts) serves `GET /api/accounts`
  (the `Ledger`, plus `alreadySaved` for ids named in `X-Pending-Changes`) and
  `POST /api/changes`; [worker/ledger/read.ts](../worker/ledger/read.ts) works out
  balances, [changes.ts](../worker/ledger/changes.ts) checks and saves a batch,
  [receipts.ts](../worker/ledger/receipts.ts) keeps one receipt per change id.
- Shared: `Account`, `Ledger`, `LedgerChange`, `ChangesBody` and the batch limits in
  [shared/api.ts](../shared/api.ts); kinds, limits and checks in
  [shared/ledger.ts](../shared/ledger.ts).

**Flow.** This is the ledger's save path, which every ledger feature uses.

- A change shows at once and is added to the outbox in its own short IndexedDB transaction
  that never waits for a send. The changes from one `change(...)` call are a `group`, sent
  and held together. Nothing is sent while a batch is on its way.
- Each saved batch's ids, and only those, leave the outbox; once nothing is left the ledger
  is fetched again. A copy read while changes wait has them applied on top. Each read of the
  ledger or a month's totals names up to `MAX_CHANGES` waiting ids (`X-Pending-Changes`);
  the server answers which it already holds (`alreadySaved`, in the same D1 batch as the
  figures), and those are not applied again. The read waits at most 1.5 s for the outbox.
- No answer, 408, 425, 429, 5xx, or a 4xx without the server's JSON reason (Access, a
  proxy, a deploy): kept and retried after 3 s, doubling to a minute (408 drops to every 5
  minutes after `TIMEOUT_TRIES`). Offline waits for the connection; 401 or
  `account_mismatch` waits for the person to be back.
- A 4xx with the server's reason refuses the whole batch, so a batch of several groups is
  halved until the refused group is found. That group, later changes naming what it adds,
  and later changes to the same thing are marked refused in the outbox
  (`refused: { reason, set }`) and the ledger is shown without them; everything else keeps
  sending. [RefusedChanges.tsx](../web/src/components/shell/RefusedChanges.tsx) offers Try
  again and Discard. Refused changes survive reloads and sign-out; sign-out removes only
  waiting ones and asks first ([useConfirmSignOut.tsx](../web/src/components/common/useConfirmSignOut.tsx)).
- A change the device can't store is still sent from the open page. A failed outbox read is
  never taken as empty. Hidden pages send with `keepalive`; with the app closed the service
  worker's background sync sends (see Offline start).

**Invariants.**

- Every query names the signed-in email; accounts are keyed by email and id, so someone
  else's id is answered exactly as a missing one (404).
- A batch is checked in order against the person's data plus its earlier changes, and saved
  all or nothing in one D1 batch with its receipts.
- A change id saved before with the same change is answered as saved and not applied again;
  with a different change it's refused (409). Receipts persist, however long a device stays
  offline.
- At most `MAX_ACCOUNTS` accounts, archived included, checked again as the row is saved
  (position NULL past it). Names are 1 to `MAX_ACCOUNT_NAME` characters trimmed; an opening
  balance is whole cents within `MAX_TRANSACTION`, a typed sum read by `readTypedSum`, never
  floating point. A balance is opening plus income less spending, summed by the server,
  never stored.
- Totals on Accounts are summed in whole cents over at most `MAX_ACCOUNTS` balances, each
  bounded by `MAX_TRANSACTIONS_PER_ACCOUNT` × `MAX_TRANSACTION_CENTS`, so they stay safe
  integers.
- Changing an account's kind keeps the opening balance's cents as they are; everything that
  depends on the kind reads it as it is now.
- `archivedAt` is the server's, set when an archive is saved, null once brought back. Export
  and import carry no archived day.
- When the first ledger load fails with nothing on the device, the navigation still shows
  and each screen offers Try again; screens don't re-ask on mount (`retryOnMount: false`).
- A change leaves the outbox only once saved, or discarded after a refusal. Every outbox
  write is one IndexedDB transaction, so tabs and the service worker never overwrite each
  other; one sender at a time where Web Locks exist; a batch sent again after a lost answer
  counts once, on the server and in balances shown.

**Tests.** [apply.test.ts](../web/src/ledger/apply.test.ts),
[save-queue.test.ts](../web/src/ledger/save-queue.test.ts),
[outbox.test.ts](../web/src/offline/outbox.test.ts),
[delivery.test.tsx](../web/src/offline/delivery.test.tsx),
[Accounts.test.tsx](../web/src/components/accounts/Accounts.test.tsx),
[AccountsPages.test.tsx](../web/src/components/accounts/AccountsPages.test.tsx),
[account-text.test.ts](../web/src/components/accounts/account-text.test.ts),
[toasts.test.tsx](../web/src/components/common/toasts.test.tsx),
[FailedLoad.test.tsx](../web/src/components/shell/FailedLoad.test.tsx),
[worker/test/api.test.ts](../worker/test/api.test.ts) and
[worker/test/migrations.test.ts](../worker/test/migrations.test.ts).

## Categories

**What it is.** What spending and income are sorted into: Expenses and Income, each a list
of top-level categories with subcategories one level under them, kept on Settings'
Categories page (`?settings=categories`). A category can be added, renamed, moved,
reordered, archived (with Undo) and brought back, and has a budget (see Budgets). Everyone
starts with a fixed set of defaults.

**Owner.** [ledger/ledger.ts](../web/src/ledger/ledger.ts), as for accounts: every change
goes through `change()`. [ledger/apply.ts](../web/src/ledger/apply.ts) makes category
changes the way the server does; [ledger/category-tree.ts](../web/src/ledger/category-tree.ts)
arranges them as listed. Screens read through `useCategories()` in
[ledger/useLedger.ts](../web/src/ledger/useLedger.ts).

**Parts.**

- UI: [components/categories/CategoriesPage.tsx](../web/src/components/categories/CategoriesPage.tsx)
  and [CategoryForm.tsx](../web/src/components/categories/CategoryForm.tsx);
  [utils/category-colour.ts](../web/src/utils/category-colour.ts) works out each colour
  from the id, nothing stored.
- API: `addCategory`, `updateCategory` and `archiveCategory` in
  [worker/ledger/changes.ts](../worker/ledger/changes.ts); read with the accounts in
  [worker/ledger/read.ts](../worker/ledger/read.ts).
- Shared: [shared/categories.ts](../shared/categories.ts) holds the kinds, limits, defaults
  (`DEFAULT_CATEGORIES`, fixed ids), what can sit under what (`whyNotUnder`,
  `whyStaysOnTop`) and sibling order (`siblingsOf`, `nextPosition`, `reorder`); the shapes
  are in [shared/api.ts](../shared/api.ts).

**Flow.** Nothing is saved for a person until their first change of any kind, which saves
the defaults first in the same D1 batch (an insert that does nothing once they have any).
Until then `GET /api/accounts` answers no categories and the app shows the defaults
(`categoriesOrDefaults`, which the Worker uses too), so a change to a default made before
then names a row the same batch saves. A move puts it last among its new siblings; a
`position` places it among its siblings, counted without it, and renumbers them from 0.

**Invariants.**

- One level deep: a subcategory's parent is a top-level, listed category of the same kind,
  and a category with subcategories (archived ones too) stays at the top level. The app
  and the Worker ask the same rule; database triggers hold it against two saves at once,
  and a composite foreign key keeps a parent among the person's own categories.
- At most `MAX_CATEGORIES` per person and `MAX_SUBCATEGORIES` under one, archived ones
  included, checked again as each row is saved (position NULL past either, which the table
  refuses). Names are 1 to `MAX_CATEGORY_NAME` characters trimmed. A kind never changes.
- Archived, never deleted. A subcategory of an archived category leaves the list with it
  and comes back with it.
- Someone else's category id is answered exactly as a missing one (404).

**Tests.** [apply.test.ts](../web/src/ledger/apply.test.ts),
[category-tree.test.ts](../web/src/ledger/category-tree.test.ts),
[Categories.test.tsx](../web/src/components/categories/Categories.test.tsx) and the
categories cases in [worker/test/api.test.ts](../worker/test/api.test.ts).

## Transactions and quick entry

**What it is.** Money spent from an account or received into one, each in a category of
its kind; and transfers between two of the person's accounts, with no category. Add opens
from the tab bar (phones and tablets) or New entry and N (computers) while any account is
running: a full screen with a keypad on phones and tablets, a dialog on computers. The
amount is a sum typed with + − ×, worked out in whole cents. Add picks a starting account
and category, keeps a draft on the device when closed without saving, can create a
category in the same change, and can take a payee, note, day, time and repeat. An
account's page lists its transactions by day; one opens to be changed or deleted (with
Undo, which adds it again with the same id). Any kind can become another if what that kind
needs goes with it.

**Owner.** [ledger/ledger.ts](../web/src/ledger/ledger.ts), as for accounts: every change
goes through `change()` and the outbox, so entry works offline. Lists are infinite queries
keyed by account (`accountTransactionsKey`) or month (`monthTransactionsKey`, which no
screen lists yet), kept as the server has them: each batch is added once saved, a page
fetched while one was saved gets it on top (`savedLog`), and changes still to send are put
on top as shown (`shownPages`), so a page never has to be put back. An account's first
page is kept on the device (`transactions-v1:<id>`). [ledger/apply.ts](../web/src/ledger/apply.ts)
moves balances by what each change does (`Lookup` gives it as it was) and puts each on the
page its day falls in (`applyToPages`). Screens read through `useAccountTransactions(accountId)`
in [ledger/useLedger.ts](../web/src/ledger/useLedger.ts).
[ledger/last-used.ts](../web/src/ledger/last-used.ts) keeps the last account, each kind's
last and five recent categories, and the last transfer target, per person in
`localStorage`, let go on signing out. Add's draft is the screen's own state, kept per
person by [components/entry/add-draft.ts](../web/src/components/entry/add-draft.ts)
(`mahnee:addDraft:<email>`, let go on signing out; read back only when every field is one
Add could have made and its ids are still listed).

**Parts.**

- UI: [components/entry/AddEntry.tsx](../web/src/components/entry/AddEntry.tsx) (Add, its
  keypad and pickers), [CategoryPicker.tsx](../web/src/components/entry/CategoryPicker.tsx)
  (finding or making the category), [add-text.ts](../web/src/components/entry/add-text.ts),
  [EntrySheet.tsx](../web/src/components/entry/EntrySheet.tsx) (changing one, Delete),
  [entry-text.ts](../web/src/components/entry/entry-text.ts) (typed amounts to cents with
  `toCents`, signs for the account shown),
  [hooks/useKeyboardSettle.ts](../web/src/hooks/useKeyboardSettle.ts),
  [components/common/category-name.ts](../web/src/components/common/category-name.ts);
  Add and New entry in [components/shell/AppLayout.tsx](../web/src/components/shell/AppLayout.tsx).
- API: `GET /api/transactions?account=<id>` (transfers into it too) or `?month=` (a
  transfer once), with `&before=` and `&limit=` (`listTransactions` in
  [worker/ledger/read.ts](../worker/ledger/read.ts)); `addTransaction`,
  `updateTransaction` and `removeTransaction` in [worker/ledger/changes.ts](../worker/ledger/changes.ts).
  Payees used before come from `GET /api/payee-categories` (at most 200, each once).
- Shared: [shared/keypad.ts](../shared/keypad.ts) (`press`, `typeKeys`, `totalCents`, and
  `readTypedSum` for opening balances; × before + and −, each product rounded half up to
  the cent, no floating point); the shapes in [shared/api.ts](../shared/api.ts); kinds,
  limits, `isDay`, `readOptionalText`, `whyNotInCategory`, `whyNotOnAccount`,
  `whyNotBetween`, `isOnAccount` and `balanceEffect` in [shared/ledger.ts](../shared/ledger.ts).

**Flow.** Save checks the amount, day and category with the shared rules, makes the change
(list and balances shown at once), remembers the account and category, and the save queue
sends it. A new category made in Add goes first in the same change. Pages come newest first
by day, then time (latest first, none after), then when saved, then id; the `nextBefore`
cursor carries on after the last one, so ties are never skipped or shown twice. A cursor
from before entries had times is refused (400), and Load more reads again from the top
(`loadNext`).

**Invariants.**

- A balance is the opening balance plus income and transfers in, less spending and
  transfers out; on a card, spending grows what's owed and a transfer to it shrinks it.
- A transfer is never spending or income: no category, and every sum of spending or income
  counts only `expense` and `income` rows. It goes between two different listed accounts of
  the person's (`whyNotBetween`); `to_account_id` is set only on transfers.
- A transaction is on a listed account of the person's, in a listed category whose kind
  matches, 1 cent to `MAX_TRANSACTION`, a day from 2000 to tomorrow in UTC (`isDay`), payee
  and note trimmed to `MAX_PAYEE` and `MAX_NOTE` (empty is none). Kind and category are
  checked as a pair whenever either changes, and kind and target account likewise. The app
  asks the same rules; the Worker is the authority.
- At most `MAX_TRANSACTIONS_PER_ACCOUNT` on one account, a transfer counted on both,
  checked again inside the INSERT or move (the account is NULL past it, which the table
  refuses), so two batches at once can't pass it.
- Someone else's account, category or transaction is answered as missing (404).
- Deleting really deletes the row; nothing else refers to a transaction.

**Tests.** [apply.test.ts](../web/src/ledger/apply.test.ts),
[keypad.test.ts](../shared/keypad.test.ts),
[last-used.test.ts](../web/src/ledger/last-used.test.ts),
[add-draft.test.ts](../web/src/components/entry/add-draft.test.ts),
[add-text.test.ts](../web/src/components/entry/add-text.test.ts),
[AddEntry.test.tsx](../web/src/components/entry/AddEntry.test.tsx),
[phone-entry.test.tsx](../web/src/components/entry/phone-entry.test.tsx),
[desk-entry.test.tsx](../web/src/components/entry/desk-entry.test.tsx),
[category-picker.test.tsx](../web/src/components/entry/category-picker.test.tsx),
[add-layout.test.tsx](../web/src/components/entry/add-layout.test.tsx),
[Entry.test.tsx](../web/src/components/entry/Entry.test.tsx),
[ledger/load-more.test.tsx](../web/src/ledger/load-more.test.tsx) and the transactions
cases in [worker/test/api.test.ts](../worker/test/api.test.ts).

## Month view

**What it is.** Plan (`?plan`): a month's budgets, where the money went and what came in,
for this month or an earlier one (`?plan&month=2026-10`, never later). On a computer it is
a table of spending categories with the chosen one (`?plan&category=<id>`) open beside it,
its budget editable in place. A category, or every expense or all income
(`?plan&category=expenses` or `income`, named in `hooks/useRoute.ts`), opens over 12
months against the usual (the average of the 11 before). Its other half is Scheduled
(`?plan=scheduled`). Home draws its figures from the same totals.

**Owner.** [ledger/ledger.ts](../web/src/ledger/ledger.ts); Plan keeps no state but what's
typed, and changes budgets through `setBudget` (see Budgets). A month's totals are a query
keyed by month (`summaryKey`, `fetchSummary`), with a device copy (`summary-v3:<month>`,
saying the currency it was summed in, `keptIn`) shown offline and at once
(`showKeptSummary`) while the server's answer is on its way. A copy in another currency
than amounts are in now is never drawn; one from before `keptIn` only offline. Totals are
kept as the server summed them, each saved batch counted in (before the lists take it, so
an edited transaction is taken out as it was) and changes still to send counted on top
(`shownSummary`); once nothing is left to send they're fetched again. The 12 months are a
query of their own (`trendKey`, `fetchTrend`, `trend-v3:<month>`, `shownTrend`,
`applyToTrend`); the month's figures never wait on them. Screens read through
`useMonthSummary(month)` and `useMonthTrend(month)` in [ledger/useLedger.ts](../web/src/ledger/useLedger.ts).

**Parts.**

- UI: [components/plan/PlanPage.tsx](../web/src/components/plan/PlanPage.tsx),
  [CategoryView.tsx](../web/src/components/plan/CategoryView.tsx) (12 months, page or
  pane, with the budget field), [BudgetBar.tsx](../web/src/components/plan/BudgetBar.tsx),
  [plan-text.ts](../web/src/components/plan/plan-text.ts),
  [plan-address.ts](../web/src/components/plan/plan-address.ts),
  [plan-month.ts](../web/src/components/plan/plan-month.ts); months in
  [utils/date-input.ts](../web/src/utils/date-input.ts).
- App: [ledger/summary.ts](../web/src/ledger/summary.ts) (`applyToSummary`, counting the
  way the server sums), [ledger/derive.ts](../web/src/ledger/derive.ts) (`rollUp`,
  `rollUpEntries`), [ledger/day-by-day.ts](../web/src/ledger/day-by-day.ts),
  [ledger/month-start.ts](../web/src/ledger/month-start.ts) (`useMonths`, `useMonthStart`,
  `useForgetMonthsWhenTheStartChanges`) and `forgetMonthTotals` in `ledger/ledger.ts`.
- API: `GET /api/summary?month=` (`readSummary` in [worker/ledger/summary.ts](../worker/ledger/summary.ts))
  and `GET /api/summary/trend?month=` (`readTrend` in [worker/ledger/trend.ts](../worker/ledger/trend.ts)),
  each one grouped SQL sum after `readMonthStart` ([worker/ledger/month-start.ts](../worker/ledger/month-start.ts));
  the trend binds twelve date ranges so the database can seek each. Budget history uses
  [period-sql.ts](../worker/ledger/period-sql.ts).
- Shared: the shapes in [shared/api.ts](../shared/api.ts); the person's month and
  `periodDay` in [shared/period.ts](../shared/period.ts); the 12 months and the comparison in
  [shared/trend.ts](../shared/trend.ts); `budgetPace` in [shared/budgets.ts](../shared/budgets.ts);
  `isMonth` in [shared/ledger.ts](../shared/ledger.ts).

**Flow.** The server sums spending and income in the month across every account, grouped
by each category's own id, largest first; the app rolls subcategories into their parent by
the categories it has now. Each total also carries `entries` and, for a single transaction
with one, its `payee`. A month's totals (not the 12 months) also hold `spentByDay` (days
with any spending, oldest first, at most 31; `dayByDay` compares each with the median daily
spend so far) and `tidyUp` (spending in Other, `OTHER_EXPENSE_ID`, or under it, from
`tidyUpFrom` to the month's last day, with the category ids so waiting changes count on
top). A budget's pace (`budgetPace`) is over when spent exceeds available, fast when spent
× days exceeds available × day. `periodDay` and `periodDays` take the period's first and
last day and work in calendar days from the digits; callers pass today as the person's own
day (`toDateInput(new Date())`, never `toISOString()`). Home's "running fast" picks the
largest lead spent × days − available × day, never cross-multiplied ratios (past exact
numbers). Shares and percents are worked in BigInt, exact at 5e15 cents.

### The month start day

Every monthly figure runs over the person's month (owner decision D7): Home, budgets and
carry-over, Plan and the 12 months, Activity's This month and Last month, and the freshness
label. Export's "This year" and `GET /api/transactions?month=` stay calendar.

- The month starts on a day (`monthStartDay` 1 to 28, or 31 for the last day) or on payday
  (`monthStartPayId`, a running monthly income's day, 1 to 31). A start past a month's end
  starts on its last day, so a period is 28 to 31 days. A pay that stops or isn't monthly
  income falls back to the day (`monthStartDayOf`).
- A period is named for the month holding most of its days: starting on the 15th or before,
  the month it starts in; from the 16th, the month it ends in. That names every month once
  and skips none (`shared/period.test.ts` checks four years of every start).
- The Worker reads the start on every read and sums the period's days; totals say which
  (`firstDay`, `lastDay`), and the app counts waiting changes by those days. Nothing stored
  is rewritten: a new start re-buckets every figure when next read. Budgets keep their
  `fromMonth`, now a period's name; a budget can be set up to the period holding tomorrow
  in UTC.
- The app works the month out the same way (`useMonths`). `?month=` names an earlier month;
  one naming this month or later is cleaned to Home's own address.
- When the start changes on this page, every `summary-v3:` and `trend-v3:` copy of the
  signed-in account is deleted and the totals refetched; Money's save does it again once
  through or undone. Another account's copies stay.

**Invariants.**

- Only spending and income count; a transfer is left out by name in the SQL and in
  `applyToSummary`.
- The 12 months are the month shown and the 11 before; the average is over those 11, whole
  cents rounded half up. Each month is summed exactly as the month's totals are.
- Every total is exact: at most `MAX_ACCOUNTS` × `MAX_TRANSACTIONS_PER_ACCOUNT` ×
  `MAX_TRANSACTION_CENTS` (5e15 cents) per person; each list has at most one row per
  category.
- Scoped to the signed-in person; a month is 2000-01 or later.
- A change is counted once: totals fetched while a batch was saving are set aside for the
  next fetch, and a change the totals already hold (`alreadySaved`) is not counted on top
  or again when saved.
- Archived categories still count; an unknown category's amount is shown, not dropped.
- Days, entries, payees and Tidy up are summed in the same D1 batch as the totals, each
  grouped, scoped by the email and bounded, counted on top by `applyToSummary` and answered
  alike by the test stand-in. A lone payee is known on top only while one entry remains.
- Device copies are `summary-v3` and `trend-v3`; older `-v1` and `-v2` copies are never
  read. The service worker keeps none of these keys.

**Tests.** [double-count.test.tsx](../web/src/ledger/double-count.test.tsx),
[summary.test.ts](../web/src/ledger/summary.test.ts),
[day-by-day.test.ts](../web/src/ledger/day-by-day.test.ts),
[summary-copies.test.tsx](../web/src/ledger/summary-copies.test.tsx),
[summary-stand-in.test.tsx](../web/src/testing/summary-stand-in.test.tsx),
[derive.test.ts](../web/src/ledger/derive.test.ts),
[Plan.test.tsx](../web/src/components/plan/Plan.test.tsx),
[Trends.test.tsx](../web/src/components/plan/Trends.test.tsx),
[CategoryPage.test.tsx](../web/src/components/plan/CategoryPage.test.tsx),
[plan-text.test.ts](../web/src/components/plan/plan-text.test.ts),
[shared/trend.test.ts](../shared/trend.test.ts), [shared/period.test.ts](../shared/period.test.ts)
and the month cases in [worker/test/api.test.ts](../worker/test/api.test.ts).

## Home at a glance

**What it is.** The first screen (no address, or `?month=2026-10` for an earlier month):
where the month will land, what was spent and what came in, what's due now to log or skip,
Tidy up (entries still in Other), Getting started, a day-by-day calendar against the median
daily spend, the budgets and, on a computer, Coming up and the latest entries. An earlier
month shows what it left and no Tidy up, Coming up or Getting started. With no account it
is the first run, which asks where the money is kept. The Home shows setting (Essentials or
Everything, `essentialRows` in `home-text.ts`) picks which parts show; on a phone,
Essentials is the glance: spent so far, today against the median, the week's biggest spend
and the last 7 days. The full lists live in Activity, Plan and Accounts.

**Owner.** No state of its own: it reads the ledger (`useWholeLedger`, `useAccounts`), this
month's and last month's totals (`useMonthSummary`) and the settings (`useProfile`), owned
as in Month view, Budgets and Repeating bills; every change it offers (Add, Log it, Skip)
goes through those owners. Getting started's Hide is the only thing it keeps: per device,
per signed-in account, in local storage, decided only once who's signed in is known.

**Parts.**

- UI: [components/home/HomePage.tsx](../web/src/components/home/HomePage.tsx) (layout,
  Tidy up), [DayByDay.tsx](../web/src/components/home/DayByDay.tsx),
  [HomeBudgets.tsx](../web/src/components/home/HomeBudgets.tsx),
  [ComingUp.tsx](../web/src/components/home/ComingUp.tsx),
  [GettingStarted.tsx](../web/src/components/home/GettingStarted.tsx) with
  [getting-started.ts](../web/src/components/home/getting-started.ts),
  [FirstRun.tsx](../web/src/components/home/FirstRun.tsx),
  [AtAGlance.tsx](../web/src/components/home/AtAGlance.tsx) (the phone glance),
  [RecentEntries.tsx](../web/src/components/home/RecentEntries.tsx) (a computer's latest),
  [PageLink.tsx](../web/src/components/home/PageLink.tsx) (links to places replace Home in
  history, to Settings push) and the words in
  [home-text.ts](../web/src/components/home/home-text.ts).
- Ledger: `monthEndForecast`, `comingUp` and `nextPay` in
  [ledger/forecast.ts](../web/src/ledger/forecast.ts); the glance's figures in
  [ledger/glance.ts](../web/src/ledger/glance.ts); `useRecent` in
  [ledger/useLedger.ts](../web/src/ledger/useLedger.ts).
- Shared: `budgetPace` in [shared/budgets.ts](../shared/budgets.ts); `periodDay`,
  `addDays` and `weekStartOf` in [shared/period.ts](../shared/period.ts). The month end is
  the last day of the person's month (Month view, The month start day).

**Flow.** The phone glance's figures come from the month's totals and its entries from a
search of the 7 days, both with the changes still to send on top, so an entry made offline
moves them all at once. Where the device doesn't hold every day (History offline), it says
so instead of showing a zero or a biggest spend it can't know.

**Invariants.**

- Today is the person's own day (`toDateInput(new Date())`), never UTC's.
- The three answers show together, once the balances and the month's totals are in; when
  the totals can't be had, the month end shows alone with Try again.
- Money is whole cents: the month-end parts are sums of whole-cent amounts (bounded as in
  Repeating bills and month end); "running fast" compares exact whole numbers.
- Coming up and the calendar list only listed items on listed accounts, as the month-end
  sum counts them; transfers are in Coming up but never in the sum or the dots. Income,
  transfers and bills still to come never count as spending.
- A computer's latest entries ask for 8 at most (`GET /api/search?limit=8&rowsOnly=1`, a
  list of its own in the cache, `recentTransactionsKey`), once per month shown, never more
  pages; changes still to send are drawn on top. They stay in one place in the layout, so
  other parts appearing never read them again.

**Tests.** [Home.test.tsx](../web/src/components/home/Home.test.tsx),
[getting-started.test.ts](../web/src/components/home/getting-started.test.ts),
[home-text.test.ts](../web/src/components/home/home-text.test.ts),
[scheduled-home.test.tsx](../web/src/components/home/scheduled-home.test.tsx),
[glance.test.tsx](../web/src/components/home/glance.test.tsx),
[recent-desktop.test.tsx](../web/src/components/home/recent-desktop.test.tsx),
[glance.test.ts](../web/src/ledger/glance.test.ts) and
[forecast.test.ts](../web/src/ledger/forecast.test.ts).

## Budgets

**What it is.** An optional monthly amount on a top-level spending category, its
subcategories counting toward it, set from this month on and the same every month until
changed; earlier months keep what they had. Set, changed or taken away from the category's
sheet or Plan's pane on a computer, with Carry over (defaulting to the "Carry over, for new
budgets" setting), which adds last month's leftover or takes away what it overspent. Home
and Plan list each budget with what's left. A connector can also set an overall or
category limit for one financial month, which overrides the regular plan for that month
only; the app uses the same limits on Home and Plan
([migrations/0018_budget_extensions.sql](../migrations/0018_budget_extensions.sql)).

**Owner.** [ledger/ledger.ts](../web/src/ledger/ledger.ts): `setBudget` goes through
`change()` like every change. Budgets ride in a month's totals (`MonthSummary.budgets`), so
they're kept, counted once and refreshed exactly as the totals are (see Month view).
[ledger/summary.ts](../web/src/ledger/summary.ts) shows a `setBudget` in the months it
applies to; [ledger/budgets.ts](../web/src/ledger/budgets.ts) (`budgetLines`) works out
what's left from the spending as shown, subcategories rolled up by the categories as they
are now. The sum (`budgetFigures`) and the month-to-month chain (`monthBudgets`) are in
[shared/budgets.ts](../shared/budgets.ts), used by the Worker, the app and the test
stand-in alike.

**Parts.**

- UI: Plan's budgets in [components/plan/PlanPage.tsx](../web/src/components/plan/PlanPage.tsx);
  the fields in [CategoryForm.tsx](../web/src/components/categories/CategoryForm.tsx) and the
  row's amount in [CategoriesPage.tsx](../web/src/components/categories/CategoriesPage.tsx);
  `readBudget` in [category-text.ts](../web/src/components/categories/category-text.ts);
  Home's in [HomeBudgets.tsx](../web/src/components/home/HomeBudgets.tsx).
- API: `setBudget` in [worker/ledger/changes.ts](../worker/ledger/changes.ts); the budgets
  of `GET /api/summary` in [worker/ledger/summary.ts](../worker/ledger/summary.ts); table
  `budgets` ([migrations/0005_budgets.sql](../migrations/0005_budgets.sql)).
- Shared: `MonthBudget` and the change shape in [shared/api.ts](../shared/api.ts); the rule,
  limits, sums and `budgetPace` in [shared/budgets.ts](../shared/budgets.ts). A budget's
  month is the person's (The month start day).

**Flow.** `setBudget { categoryId, fromMonth, amountCents | null, carryOver }` saves a row
for that category and month (null: none from then on, kept as its own row so earlier months
keep theirs) and removes the category's rows for later months. The app always sends this
month. A month's totals read the budget rows up to that month on categories now at the top
level and, when there are any, their spending by month and top-level category from the
first budget on, in the same D1 batch as the totals; `monthBudgets` walks month by month,
each leftover going into the next while Carry over is on. The answer gives each budget's
amount, Carry over and `lastMonthLeftCents`; the app works out carried, available and left
with the same `budgetFigures`. A change to an earlier month's spending moves this month's
carried figure only when the totals are next fetched, once nothing is left to send; that is
expected, not a fault.

**Invariants.**

- Only on a top-level spending category of the person's: someone else's or a missing one
  is 404; a subcategory, an income category, or setting (not taking away) one on an
  archived category is 409. A database trigger holds owner, top level, spending and not
  archived too, so a budget can still be taken away from an archived category.
- A budgeted category moved under another keeps its rows but its budget is set aside (not
  listed, its spending counting toward its new parent) until it's back at the top level;
  meanwhile it can't be set or taken away. One on an archived category isn't shown.
- An amount is whole cents from 1 to `MAX_BUDGET_CENTS`; a month from 2000 up to this one
  (by tomorrow in UTC). A later month is answered with no budgets and its spending isn't
  read, so a chain runs from January 2000 at the earliest to this month, each step bounded
  by `MAX_BUDGET_CENTS`, and spending is bounded as in Month view: every figure is exact.
  The spending read is one grouped query scoped by the email, run only for a person with
  budgets, at most one row per month and category.
- Setting the same budget again comes out the same, on the server (a receipt) and on
  screen, and spending moves what's left once (`alreadySaved`, as for the totals).

**Tests.** [shared/budgets.test.ts](../shared/budgets.test.ts),
[ledger/budgets.test.ts](../web/src/ledger/budgets.test.ts),
[Budgets.test.tsx](../web/src/components/home/Budgets.test.tsx) and the budgets cases in
[worker/test/api.test.ts](../worker/test/api.test.ts).

## Search and changing many

**What it is.** Activity (`?activity`; the old `?search` still opens it) is the one list of
every entry, newest first, 200 at a time with Load more. Words match the payee, the note
and the category's name or its parent's, ignoring the case of A to Z; words that read as an
amount also match that exact amount. Filters narrow it by account (transfers into it too),
category (with its subcategories), days and kind (transfers left out until asked for);
`&scheduled` keeps only entries added from Scheduled. The summary counts everything found,
loaded or not. On phones and tablets it's grouped by day, and a row opens in a sheet; on a
computer it's a register read first, a row opening beside it (or in a dialog under 1200px,
`useIsWide`), with keys (J, K, Enter, X, C). Selecting (`&select`, or a long press, X,
modifier clicks or a drag) ticks rows to change their category or delete them, with Undo;
what's ticked adds up live. Leaving an entry with unsaved changes asks first (`EditorControl`
and `onDirty` in `EntryEditor.tsx`; `useLeaveGuard` in `hooks/useRoute.ts`). Offline it
searches the history on the device, found, ordered and counted as the server would, and
says which days it holds.

**Owner.** [ledger/ledger.ts](../web/src/ledger/ledger.ts): a search's results are a list
of transactions like an account's, keyed by the search (`searchTransactionsKey`), so a
change shows in them at once, a page fetched while a batch was saved gets it on top, and
they're fetched again once nothing is left to send. Whether a changed transaction still
belongs is asked of `matchesSearch`. Screens read through `useSearch(query)` in
[ledger/useLedger.ts](../web/src/ledger/useLedger.ts), which also loads the rest for
Select all (`loadAll`) and works out the figures
([ledger/search-totals.ts](../web/src/ledger/search-totals.ts)): the rows as shown plus
what the server says matches beyond the last page loaded (`rest`, `restOfLastDay`), so
nothing is counted twice and no `alreadySaved` is needed. An add still to send beyond the
last row loaded, while more are to come, isn't shown (`applyToPages`) and counts once the
server holds it. A change to many is one `change()`: `recategoriseTransactions` { ids,
categoryId } or `removeTransactions` { ids }, one request, all or nothing, counted once by
its id; [ledger/apply.ts](../web/src/ledger/apply.ts) (`oneByOne`) makes it the same change
to each transaction, so balances, lists and months' totals move at once. Undo of a move is
one `recategoriseTransactions` per category they came from; Undo of a delete adds each again
with its own id. The filters live in the address
([components/activity/address.ts](../web/src/components/activity/address.ts)), not in state.

**Parts.**

- UI: [components/activity/ActivityPage.tsx](../web/src/components/activity/ActivityPage.tsx),
  [select-gestures.ts](../web/src/components/activity/select-gestures.ts) (drag, long
  press, ranges), [Filters.tsx](../web/src/components/activity/Filters.tsx),
  [ui/FilterChoices.tsx](../web/src/components/ui/FilterChoices.tsx) (shared with the
  account register), [ChangeCategory.tsx](../web/src/components/activity/ChangeCategory.tsx),
  [EntryEditor.tsx](../web/src/components/activity/EntryEditor.tsx) (one entry, in the pane
  or the sheet) and [activity-text.ts](../web/src/components/activity/activity-text.ts)
  (words, signs, `pickedOf` for what's ticked).
- API: `GET /api/search?q=&account=&category=&from=&to=&kind=&scheduled=1&before=&limit=`
  (`searchTransactions` in [worker/ledger/read.ts](../worker/ledger/read.ts):
  `instr(lower(...))`, no pattern, so no wildcards; paged by the same cursor as
  `/api/transactions`). Every page answers `rest` and `restOfLastDay` when there's more; the
  first page of a search for days answers `elsewhere`; `rowsOnly=1` (Home) leaves the
  figures out. Each is built from the same conditions as the page, email first.
  `recategoriseTransactions` and `removeTransactions` in
  [worker/ledger/changes.ts](../worker/ledger/changes.ts) (`readBulk`), each one UPDATE or
  DELETE over the ids.
- Shared: [shared/search.ts](../shared/search.ts) (`readSearch`, `matchesSearch`,
  `searchAmount`, `MAX_SEARCH_TEXT`, the kind filter), which the Worker's SQL mirrors and the
  test stand-in uses; `SearchPage`, `SearchTotals` and the change shapes in
  [shared/api.ts](../shared/api.ts); `MAX_BULK_TRANSACTIONS` in
  [shared/ledger.ts](../shared/ledger.ts).

**Invariants.**

- Only the signed-in person's transactions are found and counted; someone else's account
  or category as a filter is answered as missing (404). Words are at most
  `MAX_SEARCH_TEXT` characters; days are real calendar days; kinds are known and each named
  once (400).
- Every figure is exact and bounded: one aggregate row per page, sums under 5e15 cents by
  `MAX_ACCOUNTS` x `MAX_TRANSACTIONS_PER_ACCOUNT` x `MAX_TRANSACTION_CENTS`. What's ticked
  sums loaded rows only (Select all loads them all), in whole cents, in the main currency;
  transfers are counted but never in Net, and an entry waiting for a rate is left out and
  said so. Another search or filter lets go of what was ticked.
- A change to many names 1 to `MAX_BULK_TRANSACTIONS` (500) transactions, each once, every
  one the person's (else 404), saved all or nothing with the rest of its batch. A move's
  category is the person's, listed, and of every transaction's kind (409); a transfer is
  never given one (400). The app refuses more than 500 first; the Worker is the authority.
  500 ids are about 9 KB, inside one request (`MAX_CHANGES_BYTES`).
- Only entries dated in the budget month shown move that month's budget in Change
  category's preview.

**Tests.** [activity-read-first.test.tsx](../web/src/components/activity/activity-read-first.test.tsx),
[Activity.test.tsx](../web/src/components/activity/Activity.test.tsx),
[ChangingMany.test.tsx](../web/src/components/activity/ChangingMany.test.tsx),
[SelectTotals.test.tsx](../web/src/components/activity/SelectTotals.test.tsx),
[ActivityKeys.test.tsx](../web/src/components/activity/ActivityKeys.test.tsx),
[activity-text.test.ts](../web/src/components/activity/activity-text.test.ts),
[amount-colours.test.tsx](../web/src/components/activity/amount-colours.test.tsx),
[amount-scale.test.tsx](../web/src/components/common/amount-scale.test.tsx),
[search-totals.test.ts](../web/src/ledger/search-totals.test.ts),
[shared/search.test.ts](../shared/search.test.ts),
[search-stand-in.test.tsx](../web/src/testing/search-stand-in.test.tsx),
[apply.test.ts](../web/src/ledger/apply.test.ts) and the search and changing-many cases in
[worker/test/api.test.ts](../worker/test/api.test.ts).

## Repeating bills and month end

**What it is.** Bills, income and transfers that repeat ("Scheduled"), monthly on a day of
the month (a shorter month's last day past its end) or weekly on a weekday, each added on
its day by the server (owner decision D8). Set up on Plan › Scheduled (`?plan=scheduled`),
with Repeat in Add, or from a transaction's sheet. An item whose amount changes adds its
entry "to check", and confirming it at a new amount updates the item. An item that was
overdue when saved, moved back or brought back asks first (D19): it stays on Home with Log
it (records it on its due day and moves on) and Skip (moves on, recording nothing), each
with Undo, then is added on its day from then on. Scheduled lists the items with what they
come to in the person's month, cards owed with no payment scheduled, and the next 30 days'
income, bills and lowest balance per account (D12). Home's month end is today's balances of
the listed accounts, less bills still due this month, plus income still due; transfers
change nothing.

**Owner.** [ledger/ledger.ts](../web/src/ledger/ledger.ts): repeating items are part of the
ledger (`Ledger.recurring`, with `amountVaries` and the server's `askFirst`), read with the
balances in one request, so the total's two halves always come from one copy and
`alreadySaved` covers a log with no second read. Every change goes through `change()`:
`addRecurring`, `updateRecurring`, `archiveRecurring`, `logRecurring` { id, due,
transaction } and `skipRecurring` { id, due }; a confirmed amount is an `updateTransaction`
with `toCheck: false` (or the new amount), with the item's `updateRecurring` in the same
change. [ledger/apply.ts](../web/src/ledger/apply.ts) makes a log into its transaction and
the move to the next date. [ledger/summary.ts](../web/src/ledger/summary.ts) counts entries
from Scheduled on top of the month's totals (`fromScheduled`).
[ledger/forecast.ts](../web/src/ledger/forecast.ts) works out the total
(`monthEndForecast`), what's due now (`dueNow`: asking first only), the next 30 days
(`nextThirtyDays`) and what will be added on return (`addedOnReturn`), each from the one
copy of the ledger. **Boundary exception, owner decision D8:** the scheduled job writes
entries on the server, outside the app's owner, through the same `applyChanges` path and
checks as the app's changes; the app sees them on its next read.

**Parts.**

- UI: [components/plan/ScheduledView.tsx](../web/src/components/plan/ScheduledView.tsx),
  [NextDays.tsx](../web/src/components/plan/NextDays.tsx),
  [ScheduleSheet.tsx](../web/src/components/plan/ScheduleSheet.tsx) and
  [scheduled-text.ts](../web/src/components/plan/scheduled-text.ts);
  [components/home/DueItems.tsx](../web/src/components/home/DueItems.tsx) and
  [recurring-text.ts](../web/src/components/home/recurring-text.ts);
  [common/scheduled-note.ts](../web/src/components/common/scheduled-note.ts); confirming in
  [activity/EntryEditor.tsx](../web/src/components/activity/EntryEditor.tsx) and
  [entry/EntrySheet.tsx](../web/src/components/entry/EntrySheet.tsx); Repeat in
  [entry/AddEntry.tsx](../web/src/components/entry/AddEntry.tsx).
- API: read with the accounts (`readLedger` in
  [worker/ledger/read.ts](../worker/ledger/read.ts)); the changes in
  [worker/ledger/changes.ts](../worker/ledger/changes.ts); the month's `fromScheduled` in
  [worker/ledger/summary.ts](../worker/ledger/summary.ts); `?scheduled=1` on `/api/search`;
  the job in [worker/ledger/post-scheduled.ts](../worker/ledger/post-scheduled.ts), run by
  the `scheduled` handler in [worker/index.ts](../worker/index.ts) every 15 minutes
  (`triggers.crons` in `wrangler.jsonc`, shared with Reminders).
- Shared: `Recurring`, `ScheduledMark`, `ScheduledInMonth` and the change shapes in
  [shared/api.ts](../shared/api.ts); schedules, `nextAfter`, `fallsOn`, `onOrAfter`,
  `dayFor`, `monthEnd` and `MAX_RECURRING` in [shared/recurring.ts](../shared/recurring.ts);
  `dayIn`, `dueThrough`, `monthlyCents`, `MAX_POSTED_PER_ITEM` and `MAX_POSTED_PER_RUN` in
  [shared/scheduled.ts](../shared/scheduled.ts), used by the Worker, the app and the test
  stand-in alike.

**Flow.** Each run works out each stored time zone's day from the run's scheduled time and
adds every occurrence whose day has begun where its person is: an entry dated that day,
marked from Scheduled, and to check when the amount changes. Missed runs are caught up from
the item's next due date, oldest first, at most `MAX_POSTED_PER_ITEM` of one item and
`MAX_POSTED_PER_RUN` a run; the rest come in later runs. Someone with no stored time zone is
left until the app sends one. Offline, each due occurrence of an item that doesn't ask first
shows in Home's Due now as projected (`addedOnReturn`), worked out the same way, never
queued, so once back the server's entry replaces it. Still due, for the month end, is every
occurrence of a listed item on a listed account not yet added, logged or skipped, from its
next due date to the month's last day.

**Invariants.**

- What an item records is checked as a transaction's is: a listed account (and for a
  transfer another listed one), a listed category of its kind, an amount of 1 cent to
  `MAX_TRANSACTION`, a payee of at most `MAX_PAYEE`. Its kind never changes.
- Its first due date comes from the app (`nextDue`) and is checked as a moved one is, on
  its schedule and within a year, but never against today.
- An occurrence is added once: the job's change id and transaction id are the first 16 hex
  characters of SHA-256 of `sched:<item>:<day>`, so a repeated, retried or overlapping run
  is stopped by the receipt, the next-due guard or the transaction's own id; a deleted
  entry is never added again. A log's transaction is saved with the move to the next date
  in one batch, only from the occurrence named (else 409).
- The job never reads an item that can't be added (its account, its transfer's other
  account or its category archived); anything else refused is left, without holding back
  the person's other items or anyone else's. Each run reads at most 200 items and adds at
  most 200 entries, for at most 40 people and 100 saves; a person whose save fails is left
  for the next run, and the run then fails so the trigger shows it. Bringing an account or
  category back makes its overdue items ask first. It logs only an error's name and
  message.
- `to_check` is set only by the job, on an item whose amount changes; the app clears it,
  never sets it. An entry's mark names one of the person's own items.
- At most `MAX_RECURRING` (200) per person, stopped ones included. The total stays exact:
  200 items due at most weekly since 2000 at most `MAX_TRANSACTION_CENTS` add about 2.8e14
  to balances of at most 5e15; one account holds under 1e14 cents, and its next 30 days'
  occurrences add no more than that.
- Someone else's item, account or category is answered as missing (404).

**Tests.** [worker/test/scheduled.test.ts](../worker/test/scheduled.test.ts),
[worker/test/migrations.test.ts](../worker/test/migrations.test.ts) (0009),
[shared/scheduled.test.ts](../shared/scheduled.test.ts),
[forecast.test.ts](../web/src/ledger/forecast.test.ts),
[scheduled-summary.test.ts](../web/src/ledger/scheduled-summary.test.ts),
[Scheduled.test.tsx](../web/src/components/plan/Scheduled.test.tsx),
[scheduled-home.test.tsx](../web/src/components/home/scheduled-home.test.tsx),
[from-scheduled.test.tsx](../web/src/components/activity/from-scheduled.test.tsx),
[Recurring.test.tsx](../web/src/components/home/Recurring.test.tsx) and the repeating cases
in [worker/test/api.test.ts](../worker/test/api.test.ts).

## MCP

**What it is.** A separate Worker (`mahnee-mcp`) that MCP clients such as Claude or Codex
connect to over Streamable HTTP at `/api/mcp`. Cloudflare Access identifies the person on
the consent page, and Mahnee's OAuth grant binds the connection to that person's ledger
and the permissions they chose. How to connect and deploy it is in [mcp.md](mcp.md).

**Owner.** No app state: the client is external. The Worker's entry is
[worker/mcp/index.ts](../worker/mcp/index.ts); every write goes through the same ledger
checks as the app's.

**Parts.**

- [worker/mcp/server.ts](../worker/mcp/server.ts) registers tools for each request against
  the grant's actual scopes; [worker/mcp/scopes.ts](../worker/mcp/scopes.ts) maps the three
  consent choices (View finances, Add expenses, Manage ledger) to eight OAuth scopes,
  including for connections made before the choices were grouped.
- Reads: [worker/mcp/reports.ts](../worker/mcp/reports.ts) (financial months, inclusive
  date ranges, category names, zero-spend months) and
  [worker/mcp/budget-tools.ts](../worker/mcp/budget-tools.ts).
- Writes: [worker/mcp/write.ts](../worker/mcp/write.ts), the shared write path, and
  [worker/mcp/import-transactions.ts](../worker/mcp/import-transactions.ts) for statement
  import.
- Connected apps at `/oauth/authorize/connections` lists each grant's permissions and
  disconnects it.

**Invariants.**

- Tools are registered from the grant's scopes on every request, never from what the
  client asks for.
- Statement import needs both Manage ledger and View finances, so rows are compared before
  saving. Edits can check a revision at commit time.

**Tests.** [worker/test/mcp.test.ts](../worker/test/mcp.test.ts).

## Export

**What it is.** Everything out as one CSV file, so leaving the app never leaves history
behind: on Settings › Import and export (`?settings=data`). Everything, this calendar
year, or picked dates (both included). The page shows server-counted totals before
downloading. A full file holds each account's opening balance (dated the day it was
added, in UTC, signed), then each repeating item still running (dated its next due date),
then every transaction oldest first, including balance adjustments with their journal ids
and archived accounts. A file of some dates starts with a line saying so and holds only
those days' transactions; import reads it as transactions only. The columns, kinds and
line formats are defined in [shared/export.ts](../shared/export.ts).

**Owner.** No feature state: nothing else shows the counts or the file, so
[components/settings/DataPage.tsx](../web/src/components/settings/DataPage.tsx) asks for
them itself (`api.getExportSummary(range)`, `api.getExport(range)`), counting again as
waiting changes are saved (`useUnsaved`).

**Parts.**

- UI: the Export card of [DataPage.tsx](../web/src/components/settings/DataPage.tsx);
  [utils/deliver-file.ts](../web/src/utils/deliver-file.ts) saves or shares the file.
- API: `GET /api/export` (`exportTransactions`) and `GET /api/export/summary`
  (`readExportSummary`) in [worker/ledger/export.ts](../worker/ledger/export.ts), each with
  optional `?from=&to=` (both or neither; `readExportRange`).
- Shared: [shared/export.ts](../shared/export.ts) writes the lines (the Worker and the test
  stand-in both use it); `readExportRange` in [shared/csv-import.ts](../shared/csv-import.ts)
  reads the range line back; `ExportSummary` in [shared/api.ts](../shared/api.ts).

**Flow.** The Worker answers at once with the header, the opening balances and the
running repeating items (at most `MAX_RECURRING`), then streams transactions
`EXPORT_PAGE_SIZE` at a time, ordered by day, time saved and id, carrying on after the last
one read. The app reads the whole answer before saving it.

**Invariants.**

- Only the signed-in person's rows; every query names their email.
- A failure part way stops the download with an error, so a cut-off file is never saved
  as the whole one.
- Amounts are written from whole cents by their digits, never through floating point, and
  as numbers (a negative opening balance stays a number). A text cell starting with `=`,
  `+`, `-`, `@`, a tab or a carriage return gets a `'` in front (no spreadsheet formulas);
  a cell with a comma, quote or line break is quoted.
- UTF-8 with a byte-order mark; lines end in CRLF.
- `Cache-Control: no-store`; nothing in it is logged or kept by the Worker or the service
  worker.
- Bounded by `MAX_ACCOUNTS` x `MAX_TRANSACTIONS_PER_ACCOUNT` rows and `MAX_RECURRING`
  repeating lines. A very long history is still subject to the Worker's per-request CPU and
  D1 query limits (one query per `EXPORT_PAGE_SIZE` transactions).
- Import reads columns by the file's header, so older files without newer columns (Time)
  still read.

**Tests.** The export cases in [worker/test/api.test.ts](../worker/test/api.test.ts),
[shared/export.test.ts](../shared/export.test.ts) and
[settings/DataPage.test.tsx](../web/src/components/settings/DataPage.test.tsx).

## Import

**What it is.** Bringing in a CSV file, started from Settings › Import and export and
opened at `?import`. Two kinds of file: a bank's, whose columns are mapped (date, one
amount column or money in and money out, payee, note), and Mahnee's own export, known by
its header. Every row is previewed before anything is saved, each in the category its
payee was last filed under, else Other; rows that look already saved are left unticked.
A bank file's rows dated on or before the account was added may already be in its opening
balance, so the person is asked whether to keep the balance (the opening balance changes
by what they come to) or add them as new activity. An export adds missing accounts and
categories, offers changed opening balances unticked, and sets its repeating items up
again; an export of some dates is transactions only. Recent imports can be undone.

**Owner.** [ledger/ledger.ts](../web/src/ledger/ledger.ts): every change goes through
`change()` (accounts, opening balances, categories, transactions in the file's order, then
repeating items), so it shows at once, works offline and goes through the outbox in
batches, each change counted once by its id. `transactionsSince` reads an account's
transactions back to the file's first day, with changes still to send on top (offline,
from the device's history). `loadedLedger` waits for accounts and categories when an
export is picked before they've loaded. Recent imports are owned there too
(`useImports()`, `applyToImports`, `fetchImports`), with a device copy. What the page
works out before saving is its own:
[components/import/import-plan.ts](../web/src/components/import/import-plan.ts)
(`planBankFile`, `planExport`, `markSaved`, `importChanges`).

**Parts.**

- UI: [components/import/ImportPage.tsx](../web/src/components/import/ImportPage.tsx);
  Import, Recent imports and the remembered banks on
  [components/settings/DataPage.tsx](../web/src/components/settings/DataPage.tsx);
  [handed-file.ts](../web/src/components/import/handed-file.ts) passes the chosen file to
  the page once and lets it go on signing out;
  [remembered-mapping.ts](../web/src/components/import/remembered-mapping.ts) keeps column
  mappings per email and account in `localStorage`, dropped on signing out.
- API: `addImport`, `addTransaction`'s `importId` and `undoImport` in
  [worker/ledger/changes.ts](../worker/ledger/changes.ts); `GET /api/imports`
  ([worker/ledger/imports.ts](../worker/ledger/imports.ts), at most `MAX_RECENT_IMPORTS`);
  `GET /api/payee-categories?account=`
  ([worker/ledger/payees.ts](../worker/ledger/payees.ts), the latest category per kind and
  lower-cased payee, that account's first, at most `MAX_PAYEE_CATEGORIES`).
- Shared: [shared/csv-import.ts](../shared/csv-import.ts) parses the file, days, amounts in
  whole cents, bank rows by mapping (`suggestMapping` for plainly named columns), export
  lines (undoing the export's formula guard), and duplicates (`looksSaved`).

**Invariants.**

- Nothing is saved until Import, and then only the ticked rows; the Worker checks every
  change as any other.
- At most `MAX_IMPORT_ROWS` rows, refused before the preview; the app checks a 16 MiB file
  size before reading the file into memory.
- New transaction ids are never the file's: one random prefix per import and a rising
  count, so same-day rows keep the file's order.
- A row duplicates at most one saved or waiting transaction (same account, day, amount and
  direction, payee trimmed and case-insensitive), so two alike in a file are both new
  against one saved, and importing the same file twice adds nothing. A repeating line
  matches at most one running item with the same account, kind, amount, schedule, day and
  payee.
- Amounts are read by their digits into whole cents, at most `MAX_TRANSACTION`.
- Each import that adds a transaction is recorded: `addImport` goes first in the same
  ordered changes, then each `addTransaction` with `importId`, so the 0007 trigger always
  finds it; the server dates it. Keeping the balance sends `updateAccount` with the new
  `openingCents` and `importId` last, so a batch refused before it drops it with the
  entries; it may change only the opening balance of the account the file went into, and
  only once (400 or 409 otherwise). What it changed by is kept on the import.
- Undo sends `undoImport` through the outbox: the server deletes every transaction naming
  that import, wherever it is now, puts back any opening balance it changed, and marks it
  undone, in one batch. Accounts, categories and repeating items it added stay. Undoing
  twice changes nothing; the receipt counts a resend once. The entries leave balances once
  the server has done it, since a device can't know every entry an import added.
- An entry naming an import that isn't the person's, or none, is refused 404; one undone, 409.

**Tests.** [shared/csv-import.test.ts](../shared/csv-import.test.ts),
[Import.test.tsx](../web/src/components/import/Import.test.tsx),
[settings/DataPage.test.tsx](../web/src/components/settings/DataPage.test.tsx) and the
payee categories and imports cases in [worker/test/api.test.ts](../worker/test/api.test.ts).

## Exchange rates

**What it is.** Today's rate between two currencies, or an earlier day's, for previews in
Add and an entry's editor.

**Owner.** [hooks/useRate.ts](../web/src/hooks/useRate.ts) fetches and shares a rate
through the query cache, keyed by the pair, the rate source and the day. Today's is kept
on the device (tagged with the account); offline the last one kept is shown, marked
`fromDevice`.

**Parts.**

- API: [worker/routes/rates.ts](../worker/routes/rates.ts) serves `/api/rates`;
  [worker/currency/exchange-rates.ts](../worker/currency/exchange-rates.ts) fetches from
  Wise (with `WISE_TOKEN`) and the ECB (through Frankfurter), the preferred source first,
  cached by Cloudflare for 4 hours.
- Shared: [shared/rates.ts](../shared/rates.ts) converts in whole cents (`toCents`,
  `convertCents`) and states the limits (`MAX_AMOUNT`, `MAX_AMOUNT_CENTS`, `MIN_RATE`,
  `MAX_RATE`).

**Invariants.**

- A conversion is one multiplication and one rounding, in cents, the same in the app's
  preview and on the server.
- An amount asked about is at most `MAX_AMOUNT`; a rate outside `MIN_RATE` to `MAX_RATE`
  is never used.
- A service answering that it has no rate for a pair is not down: with every service
  answering so and no copy kept, it's `NoRate`.
- An earlier day's rate is the ECB's for that day (the working day before, on a weekend),
  else Wise's, else the closest earlier day either has within `MAX_EARLIER_DAYS`, else
  today's. Its `rate_at` is always the day it's really from. A service that is down is an
  error, never quietly another day's rate.

**Tests.** [worker/currency/exchange-rates.test.ts](../worker/currency/exchange-rates.test.ts)
and the rate cases in [worker/test/api.test.ts](../worker/test/api.test.ts).

## Home currency

**What it is.** Settings › Money › Main currency: the currency every amount is kept and
shown in, one of `HOME_CURRENCIES` in `shared/rates.ts` (the ECB's, so each converts
without Wise). Changing it saves at once; the server then converts every amount in the
background while the app stays usable, totals marked conversion pending
([common/ConversionPending.tsx](../web/src/components/common/ConversionPending.tsx)). It
needs a connection.

**Owner.** The profile ([profile/ProfileContext.tsx](../web/src/profile/ProfileContext.tsx)):
the setting saves through `change()`, and `Profile.conversion` says what's converting, or
the last change refused. While converting it polls `GET /api/me` every 2 seconds, one at a
time; progress-only answers go to `useConversionProgress()`, not the profile, so screens
aren't redrawn. Once done, the ledger ([ledger/ledger.ts](../web/src/ledger/ledger.ts))
drops every month's kept totals, fetches everything again and sends changes kept meanwhile.
`useCurrency()` is the currency amounts are shown in: `currencyNow` in `shared/api.ts`, the
old one until conversion is done.

**Flow.**

- `PATCH /api/me` with `settings.currency` saves a `conversions` row (409 while one is under
  way) and queues the first step on `mahnee-reconvert`
  ([worker/currency/convert-queue.ts](../worker/currency/convert-queue.ts)).
- Each step ([worker/currency/convert.ts](../worker/currency/convert.ts)) converts a page of
  up to `PAGE` transactions over at most `MAX_PAGE_DAYS`, each at its own day's rate
  (`getRateOn`), into `conversion_staged`, checking each against its limit. It first fetches
  the page's days as ranges (`prefetchRatesOn` in
  [exchange-rates.ts](../worker/currency/exchange-rates.ts)), each range one request and one
  cache entry, giving each day exactly what a single-day lookup would; a range that fails or
  is incomplete keeps nothing, and those days are asked one at a time. A step makes at most
  `MAX_RATE_REQUESTS` requests and cache calls (within the free plan's subrequest limit);
  a page needing more stops and the next step carries on.
- The last step converts opening balances, budgets and scheduled items at the switch day's
  rate and swaps everything in at once, accounts' `currency` too. Any amount past its limit
  refuses the whole change: the currency goes back, nothing converted, and the profile names
  the limit.
- A failed step is retried by the queue (backing off, 8 tries); then
  `mahnee-reconvert-dlq` gives the currency back, nothing converted. A step 2 minutes
  overdue is requeued when the profile is read, at most 3 times in a row. The swap checks
  every transaction was converted, else starts over (at most 3 times, `start_overs`).
- While converting, `POST /api/changes` answers 503 `converting` (the outbox keeps the
  changes), and the nightly job skips the person.
- Every change the app sends names the currency it was typed in (`currencies`, from
  `currencyNow`; the outbox and `web/public/sw.js` keep it). One typed in a currency since
  left is converted on saving ([worker/currency/typed-in.ts](../worker/currency/typed-in.ts)).

**Invariants.**

- Every amount keeps what it was typed as (`original_currency`, `original_cents`, `rate`,
  `rate_source`, `rate_at`); converting again starts from that, and one typed in the new
  currency is plain again, so changing back restores the exact amounts. Changing an amount
  outside a conversion makes it typed in the home currency (triggers in 0011).
- Amounts never show in two currencies at once, and limits stay as they are
  (`MAX_TRANSACTION_CENTS` each); a converted amount above zero is at least a cent. A day no
  service has a rate for is converted at today's, which `rate_at` shows.
- Only an error's name and message, or the limit that refused a change, are logged.

**Tests.** [worker/test/currency.test.ts](../worker/test/currency.test.ts), the 0011 cases
in [worker/test/migrations.test.ts](../worker/test/migrations.test.ts),
[settings/HomeCurrency.test.tsx](../web/src/components/settings/HomeCurrency.test.tsx) and
the `currencies` cases in [offline/outbox.test.ts](../web/src/offline/outbox.test.ts).

## Other currencies

**What it is.** Settings › Money › Other currencies: up to 8 currencies, in the person's
order, that Add offers besides the home one. An entry typed in one is saved converted, with
what was typed kept and shown beside it; totals stay in the home currency. Travel sense
(on unless turned off) opens Add in the currency of the device's time zone's country, or
of today's last two entries, when it's in the list.

**Owner.** The list and the switch are settings (the profile, `rememberSettings`). Entries
change through the ledger: `changeTyped(currency, changes, shown)` in
[ledger/ledger.ts](../web/src/ledger/ledger.ts) queues each change with its typed currency
and, on the device only, `shown` (the amount at the device's rate), which screens and
totals draw until it's saved; `addAgain` puts deleted entries back as typed. Travel sense
is [entry/travel-sense.ts](../web/src/components/entry/travel-sense.ts), on the device
alone.

**Flow.**

- `PATCH /api/me` with `settings.otherCurrencies` / `travelSense`, checked by
  `shared/settings.ts`.
- `POST /api/changes` with `currencies[i]` other than the home one: amounts are converted
  by [worker/currency/typed-in.ts](../worker/currency/typed-in.ts) (an entry at its day's
  rate) and saved with `original_*`; a currency outside `ENTRY_CURRENCIES` refuses the
  batch (400). An amount sent in the home currency clears `original_*`.
  `GET /api/transactions` and search answer `original`.
- `web/public/sw.js` sends `change` and `currency`; `shown` never leaves the device.

**Invariants.**

- One conversion path: the server converts on saving; the app's figure is a preview.
- Offline with no rate for the pair on the device, a one-off entry still saves as typed,
  marked pending (`original.pending`, the device's alone) and counted as 0 in every total
  until saved; the server converts it at the entry's own day's rate, including when an
  earlier change in the same request created or moved it. A repeating entry, or any entry
  online, needs a rate. Edited or undone offline it stays pending. The server refuses (400,
  kept for Review) a pair no service has a rate for; a service that's down is 503, tried
  again. History is never read while the currency amounts are in isn't known.
- What was typed is kept (currency, cents, rate, source, when). A typed figure may exceed
  `MAX_TRANSACTION` up to `MAX_TYPED_CENTS`, but the converted amount must fit
  `MAX_TRANSACTION_CENTS`; totals sum only converted amounts, so they stay exact.
- Travel sense never picks a currency outside the person's list.
- The home currency is never in the list: refused when saved, and dropped in the swap of a
  home-currency change that makes it the main one.

**Tests.** [worker/test/other-currencies.test.ts](../worker/test/other-currencies.test.ts),
the 0012 cases in [worker/test/migrations.test.ts](../worker/test/migrations.test.ts) and
[entry/other-currencies.test.tsx](../web/src/components/entry/other-currencies.test.tsx).

## Offline start and installing

**What it is.** The app installs and opens offline or on a bad connection, showing what
this device last loaded with the changes made since on top. A freshness label always says
how fresh the figures are (up to date, from this device and how old, offline with changes
waiting, saving, saved, signed out). Changes made offline are kept on the device and saved
once the connection is back, even with the app closed where the browser has Background
Sync.

**Owner.**

- [offline/cache.ts](../web/src/offline/cache.ts): device copies tagged with the signed-in
  account and when each was kept (`readCacheEntry`), and the marks the service worker and
  sign-in leave on the page.
- [ledger/ledger.ts](../web/src/ledger/ledger.ts): which of the ledger and months' totals
  are shown from the device copy, and when the server last confirmed each (`dataAge`, read
  through `useDataAge`); a fresh answer clears it, and months shown from the device are
  fetched again once the ledger comes fresh.
- [offline/outbox.ts](../web/src/offline/outbox.ts): each person's unsaved changes
  (`outbox:<email>`), each write in one transaction (`editOutbox`), the send lock the app
  and the service worker share (`mahnee-outbox:<email>`, Web Locks or turns within the
  page), how a queue is split into requests, which failures are kept, and which changes are
  held with a refused one (`heldWith`).
- [ledger/history.ts](../web/src/ledger/history.ts): each account's transaction history on
  the device, read offline by `fetchTransactionPage` and `transactionsSince`. `syncHistory`
  downloads what's missing after the balances come fresh (not while converting), each
  account newest first, keeping how far it got (`coverage`) so a stopped download resumes;
  it checks for new entries at the top at most every `LOOK_AGAIN_MS`. Changes saved here are
  recorded (`recordSaved`, timestamped, so an older page never undoes them). The server
  keeps no record of deletions, so each account is checked again in full every `RECHECK_MS`,
  when its amounts are in another home currency, and after an import is undone. One tab
  downloads at a time. Reads report how much of the asked days they hold (`onDevice`;
  `missingBefore` for an import). Stored in
  [offline/history-store.ts](../web/src/offline/history-store.ts): its own IndexedDB
  database keyed by [email, id]; coverage by [email, account], which only moves forward.
- [offline/storage.ts](../web/src/offline/storage.ts): once installed, asks the browser
  once not to clear what's kept when space runs low.
- [pwa/install.ts](../web/src/pwa/install.ts): the browser's install prompt, used by
  [use-install-action.tsx](../web/src/components/common/use-install-action.tsx).

**Parts.**

- [web/public/sw.js](../web/public/sw.js) keeps the page, built files, manifests, icons and
  web fonts, never anything from `/api`. On background sync (`mahnee-outbox`, registered
  when a send fails or the app is offline) it sends the signed-in account's outbox under
  the same lock, as that account, one transaction at a time, halving to find a refused
  change and marking what's held with it, as the app does. It can't import app code, so
  the names and limits it shares with `offline/cache.ts`, `offline/outbox.ts` and
  `shared/api.ts` are copied in it, each naming its twin.
- [web/build/precache.ts](../web/build/precache.ts) writes `precache.json`, every built
  file needed offline, lazily loaded pages included.
- UI: [components/common/Freshness.tsx](../web/src/components/common/Freshness.tsx) with
  [freshness-text.ts](../web/src/components/common/freshness-text.ts) and
  `components/common/useSaveTiming.ts`;
  [components/shell/OfflineNotice.tsx](../web/src/components/shell/OfflineNotice.tsx)
  (offline, sign in again, can't keep changes, refused ones to review).
- Start-up and icons: [web/index.html](../web/index.html) paints a first screen in the
  saved theme before the app loads, removed by
  [pwa/launch-screen.ts](../web/src/pwa/launch-screen.ts);
  [web/build/launch-images.ts](../web/build/launch-images.ts) makes iPhone launch images.
  Each accent has its own manifest and icons; [pwa/install-icons.ts](../web/src/pwa/install-icons.ts)
  says which, and `showAccent` in [theme/appearance.ts](../web/src/theme/appearance.ts)
  points the page at them. [tools/icons/make-icons.js](../tools/icons/make-icons.js) makes
  every icon from [web/public/icon.svg](../web/public/icon.svg).

**Flow.** A page load waits up to 3 seconds for the network; offline, slower, a 5xx or a
non-page answer opens the kept page, marked as opened from the device. When Access
redirects to sign in and a page is kept, it opens marked signed out (`OPENED_SIGNED_OUT`),
showing the last account's saved profile, with Sign in offered once online; Sign in carries
`SIGN_IN_PARAM` so the service worker lets Access answer, and `dropSignInMark` removes it
after. With nothing kept, a sign-in redirect and any 4xx go to the browser; `/cdn-cgi/` is
never handled. Opened from the device, the profile waits 2 seconds on `/api/me`, then shows
the last account's saved copy
([ProfileContext](../web/src/profile/ProfileContext.tsx)).

**Invariants.**

- Nothing kept on the device is shown before the signed-in account is known, and one
  account never sees another's. The last account is assumed only offline or when opened
  from the device; if the server then names someone else, their copies are dropped (their
  unsaved changes kept for them, unread and unsent) and the app reloads.
- Signing out drops everything kept for the account, unsaved changes too, after asking when
  any wait ([useConfirmSignOut.tsx](../web/src/components/common/useConfirmSignOut.tsx)). It
  decides only once the outbox and unsent preferences have been read (`deviceChangesRead`,
  `readUnsent`), asking anyway after 2 s; it never signs out unasked while changes may wait.
- The device history is read for the signed-in email alone, written only while that email
  is signed in, and deleted with the device's copies; at most
  `MAX_TRANSACTIONS_PER_ACCOUNT` per account. Offline, a part is never counted as if it
  were all.
- The app and the service worker read a failed send the same way: no answer, non-JSON,
  401, 429, 5xx and `account_mismatch` are kept; any other 4xx drops the rest.
- Every write names the account it was made as (`X-Expected-Account`, from `writeAs` in
  [api.ts](../web/src/api.ts)); the server refuses one for another account (409
  `account_mismatch`) before changing anything. With `REQUIRE_EXPECTED_ACCOUNT=true`, a
  write naming no account is refused (503 `client_update_required`).
- The kept page is replaced only once every file it and `precache.json` name is kept, so
  a stopped update leaves the old page whole; the newest two pages' files are kept for a
  tab still on the older one.

**Tests.** [cache.test.ts](../web/src/offline/cache.test.ts),
[shell.test.ts](../web/src/offline/shell.test.ts),
[sw.test.ts](../web/src/offline/sw.test.ts),
[outbox.test.ts](../web/src/offline/outbox.test.ts),
[start.test.tsx](../web/src/offline/start.test.tsx),
[history.test.tsx](../web/src/offline/history.test.tsx),
[history-store.test.ts](../web/src/offline/history-store.test.ts),
[first-read.test.tsx](../web/src/offline/first-read.test.tsx),
[storage.test.ts](../web/src/offline/storage.test.ts),
[Freshness.test.tsx](../web/src/components/common/Freshness.test.tsx),
[freshness-text.test.ts](../web/src/components/common/freshness-text.test.ts),
[useSaveTiming.test.ts](../web/src/components/common/useSaveTiming.test.ts),
[AppLogo.test.tsx](../web/src/components/common/AppLogo.test.tsx),
[icons.test.ts](../web/src/pwa/icons.test.ts),
[install-icons.test.tsx](../web/src/pwa/install-icons.test.tsx),
[launch-screen.test.ts](../web/src/pwa/launch-screen.test.ts) and
[web/build/precache.test.ts](../web/build/precache.test.ts).

## Pages, layouts and Back

**What it is.** Which page shows, the layouts for phones, tablets and computers, and what
Back does. Four places, Home, Activity, Plan and Accounts, are always a tap away: a tab bar
with Add on phones and tablets, a sidebar on computers. Settings, its sections, Import, the
first run and a few sub-pages cover the places.

**Owner.**

- [hooks/useRoute.ts](../web/src/hooks/useRoute.ts): pages come from the query string
  through `navigate()` (`{ replace: true }` for the places). A fresh start at the app's own
  address opens on the start page chosen in Settings (`openStartScreen`), kept on the
  device per account (`START_SCREEN_KEY`, gone on sign-out or another account). A sub-page
  goes back up with `goUp` (Back when it came from there, else straight there);
  `closeSettings` returns to the page Settings was opened over. Each new page adds its view
  to `Route`, and `placeOf` says which place it belongs to.
- [hooks/useShortcuts.ts](../web/src/hooks/useShortcuts.ts): keyboard shortcuts. None fires
  while typing in a text-like field (except Esc), with Ctrl, Cmd or Alt held, or while a
  dialog is open.
- [hooks/useBreakpoints.ts](../web/src/hooks/useBreakpoints.ts): `useIsMobile` (under
  768px) and `useIsDesktop` (1024px and up).
- [hooks/useBackDismiss.ts](../web/src/hooks/useBackDismiss.ts): Back closes the top sheet
  on phones. A sheet's history step shares its page's `visit`; a page address changed while
  a sheet is open belongs to the page, so Back after picking a filter from a sheet leaves
  the page rather than restoring the old filter.
- `hooks/useKeepScroll.ts` (called by `AppLayout`): a page opens at the top unless it is
  being come back to (a place's link, Back or Forward, `goUp`), when it opens where it was
  left on that visit, else its last visit; a reload keeps its place (sessionStorage).

**Addresses.** Each is a query string read by `readRoute`.

| Page                      | Address                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Home                      | none, or `?month=2026-10`                                                                                                      |
| Activity                  | `?activity`, with `&q=`, `&account=`, `&category=`, `&kind=`, `&scheduled`, `&from=`, `&to=`, `&day=`, `&dates=all`, `&select` |
| Plan                      | `?plan`, with `&month=`                                                                                                        |
| Scheduled                 | `?plan=scheduled`                                                                                                              |
| A category over 12 months | `?plan&category=<id>` (`expenses` or `income` for all)                                                                         |
| Accounts                  | `?accounts`                                                                                                                    |
| One account               | `?account=<id>`                                                                                                                |
| Settings                  | `?settings`, `?settings=<section>`, with `&setting=<key>`                                                                      |
| Importing a file          | `?import`                                                                                                                      |

Activity's filters are read and written in `components/activity/address.ts`: a day wins
over from and to, and those over all months; a part that makes no sense is dropped and the
address put right in place; each filter is written back only when not at its default. A
filter change replaces Activity's history entry. A page named first wins over the
parameters after it. `?search` and `?categories` are old addresses replaced in place, so
`search` and `categories` are reserved names.

**Parts.**

- [components/shell/AppLayout.tsx](../web/src/components/shell/AppLayout.tsx): the page in
  its one `main` region, the places ([TabBar.tsx](../web/src/components/shell/TabBar.tsx),
  [Sidebar.tsx](../web/src/components/shell/Sidebar.tsx),
  [places.ts](../web/src/components/shell/places.ts)), Add, and the notices; `--tabbar-h`
  is the tab bar's height, which the page's end and the notices keep clear of.
- [ResponsiveDialog](../web/src/components/ui/ResponsiveDialog.tsx): a sheet on phones, a
  dialog elsewhere.
- [Skeleton](../web/src/components/ui/Skeleton.tsx): placeholders in the shape of what will
  replace them, in a region marked busy.
- The look: colours, light and dark, in [theme/tokens.css](../web/src/theme/tokens.css);
  Mantine restyled in [theme/theme.ts](../web/src/theme/theme.ts); the shared parts in
  `components/ui/` ([MonthNavigation](../web/src/components/ui/MonthNavigation.tsx),
  [FormActions](../web/src/components/ui/FormActions.tsx) and others).

**Invariants.**

- Sheets and dialogs never push history entries themselves; they open through
  `ResponsiveDialog` or `useBackDismiss`, so Back closes the top one first.
- Moving between places replaces the page in history; only sub-pages (an account, Settings
  and its sections, Import) push, and go back up with `goUp` or `closeSettings`.
- One Add, the tab bar's or the sidebar's, shown once the accounts are known and unusable
  while every account is archived; on a running account's page it opens on that account.
- Until a page's data arrives it shows placeholders, never an empty or zero state that then
  changes; a copy in memory or on the device draws at once.
- Every CSS variable the app uses is defined; the old `--sf-` colour names are gone (only
  `--sf-safe-bottom` and `--sf-keyboard` keep the prefix).

**Tests.** [App.test.tsx](../web/src/App.test.tsx),
[Shell.test.tsx](../web/src/components/shell/Shell.test.tsx),
[brand-home.test.tsx](../web/src/components/shell/brand-home.test.tsx),
[Loading.test.tsx](../web/src/components/shell/Loading.test.tsx),
[routes.test.tsx](../web/src/hooks/routes.test.tsx),
[shortcuts.test.tsx](../web/src/hooks/shortcuts.test.tsx),
[filter-back.test.tsx](../web/src/components/activity/filter-back.test.tsx),
[isolation.test.tsx](../web/src/testing/isolation.test.tsx),
[theme/paper-ledger.test.tsx](../web/src/theme/paper-ledger.test.tsx),
[theme/tokens-used.test.ts](../web/src/theme/tokens-used.test.ts) and
[components/ui/parts.test.tsx](../web/src/components/ui/parts.test.tsx).
