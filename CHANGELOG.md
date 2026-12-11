# Changelog

Notable changes to Mahnee, newest first, by the day they reached `main` (UTC).

<!--
For agents:
- Add one line under today's date, starting a `## YYYY-MM-DD` heading at the top if needed.
- Format: `- <Kind>: <what changed, in plain words> [#<PR>]`, with the link defined at the end.
- Kinds: Added, Changed, Fixed, Removed, Security. Start an incompatible change with
  **Breaking:** and say how to migrate.
- Keep it to one short line. Skip tests, formatting and internal refactors.
- Never invent references, versions or dates.
-->

## 2026-12-11

- Fixed: on Activity, each day's total is green when the day came out ahead and in spending's colour when it didn't [#117]

## 2026-12-08

- Changed: Plan › Scheduled lists each item in three columns, soonest first: its next day and how often, its name with account and category, and its amount [#116]
- Changed: Activity shows this month's scheduled items still to come in one row, with their days and total; a tap lists them [#116]
- Changed: changing an entry picks its category the way Add does: on a phone, Add's lists in a sheet over the entry; on a computer, Add's search with its list, Enter taking the one marked [#115]
- Added: an entry can be set to repeat as it's changed, making a scheduled item with the entry as its first; an entry Scheduled added says so and links to Scheduled [#115]
- Added: changing an entry offers the payees used before as the payee is typed, when Suggest as you type is on [#115]

## 2026-12-07

- Fixed: on a phone, Add's keys type as the finger goes down, so a tap that moves a little is no longer lost, a key tapped right after picking a category counts, and the history's download waits while an entry is typed [#114]

## 2026-12-04

- Added: Claude, Codex and other connected clients with Manage ledger can delete a category once you agree, moving its entries to Other [#113]
- Added: a category can be deleted, not only archived; its entries and scheduled items move to Other and its budget is removed [#112]
- Changed: Overview shows the ring and the day-by-day calendar first, the month's figures and budgets under them; the ring lists its five largest categories with the rest behind Show all [#111]
- Changed: days picked on the calendar read as one band with filled ends, and show as a bar a day against the median with what they came to; a bar tapped says its day, tapped again opens it [#111]
- Changed: Account to use is offered only with two or more running accounts [#111]
- Fixed: on a computer before the first account, Me's way back is a line in its sections, not a floating Back [#111]
- Added: an entry can be added or moved to any day up to a year ahead, not only up to today [#110]
- Added: Duplicate, in an entry's editor and for what's ticked on Activity, copies entries to today or their own day, with Undo [#110]
- Changed: on a phone, an entry's Delete, Duplicate and Save stay at the foot of its sheet, and keyboard keys are no longer shown on phones and touch screens [#110]
- Fixed: on a phone, sheets such as the month picker fit what they hold instead of filling the screen, with their rounded top [#110]

## 2026-12-03

- Changed: Overview's top is titled Overview like Activity's, with its month under it; tapping the month on either page opens a picker to go straight to any month [#109]
- Added: on Overview, hold and drag across the calendar's days on a phone, or drag or Shift-click on a computer, to see what they came to and open their entries [#109]
- Changed: Where it went shows Expenses or Income, names the bigger slices beside the ring, and a tap on a slice or category says what it came to, with its 12 months a tap away [#109]
- Fixed: a category made while adding an entry is listed straight away, before the entry is saved [#108]
- Changed: on a phone or tablet, Activity's heading, month and income, expenses and net stay at the top as the list scrolls, lined up with the entries, and the headings of Me, Overview and Plan stay too [#108]
- Changed: on a phone or tablet, Activity has no Select button; a long press on an entry selects [#108]
- Changed: Accounts sits under Your data in Me, and the places run Me, Plan, Overview, Activity [#108]
- Fixed: on a phone, Back closes what's open first, and returns from a day, category or card to the page it was opened from [#108]
- Changed: Overview is the month in figures: where it will land, a ring and list of where the spending went with each category's share and usual, the day-by-day calendar and budgets, on every screen size [#107]
- Changed: what's due to log or skip, and Tidy up, are at the top of Activity over this month's entries [#107]
- Removed: Getting started, Coming up, the phone's shorter glance and the Overview shows setting [#107]
- Changed: the places run Me, Overview, Plan, Activity, with Activity at the end of the tab bar and sidebar [#106]

## 2026-12-02

- Changed: the app opens on Activity, which shows one month at a time with arrows to move between months, or a swipe on a phone or tablet; typing words searches every month, grouped by month [#105]
- Changed: Home is now Overview, without the latest entries or search; the places are Activity, Overview, Plan and Me [#105]
- Changed: Settings is Me, a place in the tab bar and sidebar, and Accounts lives in Me [#105]
- Removed: the Open the app on setting; the app always opens on Activity [#105]
- Changed: on a phone or tablet, selecting on Activity shows what's ticked as income, expenses and net at the top; the bar at the foot keeps only Delete and Change category [#104]
- Changed: on a phone, a category with nothing under it is picked with one tap; one with subcategories shows them, and a second tap picks it [#102]
- Changed: on a phone or tablet, selecting on Activity keeps the day layout, adding a tick to each row [#102]
- Changed: on a phone or tablet, Activity shows income, expenses and net at the top, with search and filters behind an icon in the header [#102]

## 2026-12-01

- Changed: wherever entries are listed, each day's or group's total is larger than the amounts under it, and the summary above leads both [#98]
- Changed: entries on Activity, Home, an account's page and Scheduled no longer start with a lettered tile; each row starts with its name [#96]

## 2026-11-30

- Changed: on a computer, Activity opens as a plain list to read; clicking an entry opens it, and Select (or X, Shift-click or a drag) ticks several to change or delete [#95]
- Changed: on tablets and computers, New entry takes the note in the card too, and Payee sits beside Today and Repeat, opening the payees used before with a search [#94]
- Changed: connecting Claude or Codex now offers three choices for viewing finances, adding expenses and managing the ledger [#93]
- Changed: on a phone, For lists the categories on the left and what the one tapped holds on the right, so nothing moves and a tap on the left never picks [#91]
- Changed: on a phone, New entry takes the note in the card, and Date, Repeat and Payee are one row of three that each open a sheet, with nothing folded on short phones [#90]
- Changed: on a phone, For shows every category as a tile and opens its subcategories in place under it, where a new one is named in a full-width field [#90]
- Fixed: on a phone, scrolling the category list no longer brings up the keyboard, and Add's sheets stay whole once the keyboard closes [#90]
- Changed: Claude and Codex show the receiving app and ledger permissions on a connection screen styled like Mahnee Settings [#89]
- Fixed: a settings save still on its way when the app closes no longer shows its theme, accent or message in the app opened next [#88]
- Fixed: each day's total lines up with the amounts under it, and every amount in Activity, an account's page, Scheduled and Home says its currency, the main one too [#87]
- Added: choose which MCP clients can edit entries, import statements, manage accounts and categories, adjust balances, or read and set budgets [#92]

## 2026-11-27

- Changed: **Breaking:** reconnect MCP clients at `/api/mcp` and choose read or expense-writing permission during sign-in [#85]
- Changed: settings save quietly a moment after you stop changing them, as one save, and a small message says when they're saved, kept offline, or couldn't be saved (with Retry) [#86]
- Added: authorize an MCP client to record expenses, with a separate write connection and safe retries [#84]
- Added: connect an MCP client to read balances, search transactions, and see spending by category for your budget month [#83]

## 2026-11-26

- Added: swipe, close or press Esc to put a message away; repeated deletes share one Undo [#82]
- Fixed: signing out locks the browser’s other tabs and survives an offline restart. Home loads recent activity faster, and groups of offline expenses sync with fewer database calls [#81]
- Fixed: backdated offline edits use the entry’s exchange rate, long queues of foreign expenses sync on reconnect, and saved totals and pending settings survive an offline restart [#80]
- Fixed: on a phone or tablet, Back after picking one of Activity's filters leaves Activity as it does on a computer, never bringing back the filter before, and Done or Back after changing a filter while selecting leaves no step behind [#77]

## 2026-11-25

- Added: drag over Activity's rows to select them on a computer (Shift-click, Ctrl- or Cmd-click and Shift with the arrows too, Esc to clear), or hold one on a phone; what's selected shows its expenses, income and net, transfers left out and said so [#76]
- Added: on a computer, Mahnee's logo and name at the top of the sidebar go to Home [#74]
- Added: a computer's Home lists the 8 latest entries beside the calendar, each opening the entry, with See all for the rest in Activity; on an earlier month, that month's last 8 [#74]
- Fixed: saving no longer shifts the page; the sync status is a small cloud and a word on one steady line ("Saving" only after a moment, then "Saved"), offline and waiting counts stay in sight, and only problems are announced [#73]

## 2026-11-23

- Fixed: changing the main currency converts a year of entries in seconds, not minutes; entries added meanwhile show at once and are saved when it finishes, the freshness line says how many wait, and totals say "conversion pending" until then; a refused change offers Try again [#72]
- Changed: Home and Plan draw the month's totals kept on the device at once on opening, an account's entries load from their own index, and the app asks the server less often after each save [#72]
- Changed: every page and section that waits on data shows grey placeholders in its own shape, after a moment and never over what's already on the device, including Settings sections, Scheduled, Import and a computer's account pane [#72]
- Changed: the installed app's icon is in your accent, not always cobalt; an app already on an iPhone keeps its old icon until added again [#71]

## 2026-11-20

- Fixed: a preference changed offline and not sent yet stays shown when the app opens online, even before the server takes it [#70]
- Fixed: Sign out pressed just after opening the app waits to see what's still unsaved on this device, and asks first, instead of signing out and losing it [#69]
- Changed: a phone's Essentials Home shows spent so far, today against the median, the week's biggest spend and the last 7 days; Getting started folds what's done [#67]
- Changed: Plan says No budget with one Set a budget for the category picked; Accounts and the first run stop repeating figures and hints [#66]
- Fixed: offline, an entry in a currency with no rate on the device saves as typed with "conversion pending", preferences are kept and sent once back, scheduled items due show as projected, and the offline notice says how to finish syncing [#65]
- Fixed: each tab opens at the top and comes back where you left it; Activity on a smaller laptop edits in a dialog with Save in view; New entry fits short phones, with a Payee field and a Note [#64]
- Added: each account's history downloads to the device in the background, so Activity, its filters and an account's entries work offline, saying which days it holds while a download isn't finished [#63]
- Changed: every list you pick from is the app's own, a list under the field on a computer and a sheet on a phone, and Repeats picks a day from a calendar or a weekday [#62]
- Fixed: a change is kept on the device the moment it's made, even while another is saving; one the server refuses waits for you to try again or discard it, and the rest still save [#60]
- Fixed: a change of home currency that pauses now and then but keeps going is no longer given back, rates are fetched fewer times, and rate days show the right day east of UTC+12 [#61]
- Fixed: importing older bank rows no longer counts them twice: the preview shows the balance before and after, and asks whether rows from before you started tracking are already in the opening balance [#59]
- Changed: New entry says when it keeps a draft ("Keep draft"), and Discard draft throws it away, with Undo [#58]
- Fixed: Search everything on Home looks through every month, and Activity's dates still narrow it [#58]
- Changed: Set a budget asks you to choose an expense category, and opens its monthly budget ready to type [#58]
- Added: a bank file's Date, Description and Amount (or Debit and Credit) columns are picked for you when their names are clear [#58]
- Changed: one tap on Add's currency opens the list of currencies, yours and today's first [#58]
- Added: Install the app on the Settings page, where the browser can install it [#58]
- Fixed: Activity asks to Save, Discard or Keep editing before changes not saved would be lost: another row, a search, leaving, or closing the sheet [#58]
- Added: a transfer with nowhere to go offers Add account, and goes on to the new account as typed [#58]
- Changed: the new logo, a hand holding a coin, in the app, the browser tab and the installed app; in the app its tile takes your accent and theme [#57]

## 2026-11-19

- Changed: the reminder settings say plainly what they do: "Heads-up before scheduled entries", and when reminders come [#56]
- Added: reminders on your phone: a daily one when nothing was added, and one the day before a scheduled entry, naming it and its amount [#55]
- Added: log an entry in another currency: pick your other currencies in Settings › Money, switch with the pill on Add, and each entry keeps what you typed and its rate [#54]
- Changed: An account's kind can be changed in Edit, a card to a bank account and back, with its balance shown as it will read [#53]

## 2026-11-18

- Added: pick your home currency in Settings › Money; every amount converts at its own day's rate, and changing back restores them exactly [#52]
- Added: Your picture in place of the initial: your Google picture once set up, or a photo chosen in My account [#51]
- Changed: Fields, small buttons, lists and dialogs match the design's lines, sizes and spacing everywhere [#50]
- Added: Scheduled shows the next 30 days: what comes in and goes out, and each account's lowest point [#49]
- Changed: Plan, each category's page and Scheduled match the design [#48]
- Changed: Activity and Add match the design; Activity leaves out transfers until you ask for them [#47]
- Changed: Accounts and each account's page match the design [#46]
- Changed: Settings matches the design, including its sidebar, search and sections [#45]
- Changed: Home matches the design; phones no longer show Coming up [#44]
- Changed: the app's spacing, icons, category colours and controls now match the design [#43]

## 2026-11-17

- Added: scheduled bills and pay are added on their day, from Scheduled, with amounts that change marked to check; Plan › Scheduled lists them by month [#42]
- Fixed: an opening balance typed as a sum is worked out exactly, as in Add [#40]
- Added: choose the day your month starts, or payday, in Settings › Money; every monthly figure and budget follows it [#39]
- Added: settings for how Add starts, the account it uses, suggestions, a time on entries, accent colours, a shorter Home and the opening page; new budgets carry over by default [#38]
- Changed: Plan shows budgets against the month, where the money went and income by category, each over 12 months, with budgets set in place on a computer; Home's Expenses so far and Income open all of either over 12 months [#37]
- Removed: Left this month and Over this month; Home's month end takes their place [#37]
- Added: Settings with search, My account, a new Categories page, and Import and export with export ranges and Undo for recent imports [#36]

## 2026-11-16

- Changed: Home is at a glance: the month end with its sum, spent and received, Tidy up, Coming up, a day-by-day calendar, budgets against the month, and a first run [#35]
- Added: Accounts shows all together, what's owed and each archived account's day, with a register and Add here on each account [#34]
- Changed: Add is a keypad that works sums out, with recent categories, a payee field, Today, Repeat and drafts [#30]
- Fixed: Mahnee no longer stops answering after one sign-in check is cut off mid-way [#31]
- Added: Activity lists every entry by day or in a register, with filters, totals and changing many at once [#28]
- Fixed: Undo reached from the keyboard right after a dialog closes now undoes, instead of opening the dialog again [#29]
- Fixed: after the accounts fail to load, opening a page no longer hides the tab bar or sidebar [#27]
- Changed: the figures always say how fresh they are, and the offline and Undo messages have the new look [#26]
- Added: Home, Activity, Plan and Accounts a tap away in a tab bar or sidebar, with Settings [#24]

## 2026-11-15

- Changed: a new look, on a paper ground in Geist with filled cobalt buttons [#22]

## 2026-11-09

- Added: repeating bills are in the export and come back on import [#21]
- Changed: a repeat set up from an old transaction starts from its next date [#21]
- Fixed: account names and Add account wrap at large text instead of being cut off [#21]
- Added: tap a category, Spent or Received on Home to see its last 12 months [#20]

## 2026-11-06

- Added: repeating bills and income, logged from Home, and what to expect at month end [#17]
- Added: a monthly budget per spending category, with what's left on Home and carry-over [#16]
- Fixed: a Mahnee export picked before the accounts loaded is now previewed [#18]
- Changed: the changelog lists changes by date, one line each [#15]
- Added: import a bank's CSV file or a Mahnee export, with duplicates left unticked [#14]
- Added: a Search page across every account, with bulk move and delete of up to 500 [#13]
- Added: Home says how old its numbers are, and a change is never counted twice [#12]

## 2026-11-05

- Added: export every account and transaction as a CSV file [#11]
- Added: a month card on Home with what's left, spent, received and spending by category [#10]
- Added: transfers between your own accounts, never counted as spending [#9]
- Added: log spending and income from a quick entry sheet, and each account's page [#8]
- Added: spending and income categories with subcategories [#7]
- Added: changes made offline are kept on the device and saved once back online [#6]
- Added: cash, bank, card and e-wallet accounts with their balances on Home [#5]
- Added: a changelog of notable changes [#4]

## 2026-11-04

- Added: sign in, a home page, light and dark, and installing the app [#2]
- Added: Access sign-in shared with Splitfoolish, one email one person [#3]
- Security: per-version preview addresses are off, since Access doesn't cover them [#3]

## 2026-11-03

- Added: working rules for branches, commits and pull requests, checked by hooks and CI [#1]

[#98]: https://github.com/BlueSky0322/mahnee/pull/98
[#95]: https://github.com/BlueSky0322/mahnee/pull/95
[#94]: https://github.com/BlueSky0322/mahnee/pull/94
[#91]: https://github.com/BlueSky0322/mahnee/pull/91
[#90]: https://github.com/BlueSky0322/mahnee/pull/90
[#88]: https://github.com/BlueSky0322/mahnee/pull/88
[#87]: https://github.com/BlueSky0322/mahnee/pull/87
[#93]: https://github.com/BlueSky0322/mahnee/pull/93
[#92]: https://github.com/BlueSky0322/mahnee/pull/92
[#86]: https://github.com/BlueSky0322/mahnee/pull/86
[#1]: https://github.com/BlueSky0322/mahnee/pull/1
[#2]: https://github.com/BlueSky0322/mahnee/pull/2
[#3]: https://github.com/BlueSky0322/mahnee/pull/3
[#4]: https://github.com/BlueSky0322/mahnee/pull/4
[#5]: https://github.com/BlueSky0322/mahnee/pull/5
[#6]: https://github.com/BlueSky0322/mahnee/pull/6
[#7]: https://github.com/BlueSky0322/mahnee/pull/7
[#8]: https://github.com/BlueSky0322/mahnee/pull/8
[#9]: https://github.com/BlueSky0322/mahnee/pull/9
[#10]: https://github.com/BlueSky0322/mahnee/pull/10
[#11]: https://github.com/BlueSky0322/mahnee/pull/11
[#12]: https://github.com/BlueSky0322/mahnee/pull/12
[#13]: https://github.com/BlueSky0322/mahnee/pull/13
[#14]: https://github.com/BlueSky0322/mahnee/pull/14
[#15]: https://github.com/BlueSky0322/mahnee/pull/15
[#16]: https://github.com/BlueSky0322/mahnee/pull/16
[#17]: https://github.com/BlueSky0322/mahnee/pull/17
[#18]: https://github.com/BlueSky0322/mahnee/pull/18
[#20]: https://github.com/BlueSky0322/mahnee/pull/20
[#21]: https://github.com/BlueSky0322/mahnee/pull/21
[#22]: https://github.com/BlueSky0322/mahnee/pull/22
[#24]: https://github.com/BlueSky0322/mahnee/pull/24
[#26]: https://github.com/BlueSky0322/mahnee/pull/26
[#27]: https://github.com/BlueSky0322/mahnee/pull/27
[#28]: https://github.com/BlueSky0322/mahnee/pull/28
[#29]: https://github.com/BlueSky0322/mahnee/pull/29
[#30]: https://github.com/BlueSky0322/mahnee/pull/30
[#31]: https://github.com/BlueSky0322/mahnee/pull/31
[#34]: https://github.com/BlueSky0322/mahnee/pull/34
[#35]: https://github.com/BlueSky0322/mahnee/pull/35
[#36]: https://github.com/BlueSky0322/mahnee/pull/36
[#37]: https://github.com/BlueSky0322/mahnee/pull/37
[#38]: https://github.com/BlueSky0322/mahnee/pull/38
[#39]: https://github.com/BlueSky0322/mahnee/pull/39
[#40]: https://github.com/BlueSky0322/mahnee/pull/40
[#42]: https://github.com/BlueSky0322/mahnee/pull/42
[#43]: https://github.com/BlueSky0322/mahnee/pull/43
[#44]: https://github.com/BlueSky0322/mahnee/pull/44
[#45]: https://github.com/BlueSky0322/mahnee/pull/45
[#46]: https://github.com/BlueSky0322/mahnee/pull/46
[#47]: https://github.com/BlueSky0322/mahnee/pull/47
[#48]: https://github.com/BlueSky0322/mahnee/pull/48
[#49]: https://github.com/BlueSky0322/mahnee/pull/49
[#50]: https://github.com/BlueSky0322/mahnee/pull/50
[#51]: https://github.com/BlueSky0322/mahnee/pull/51
[#52]: https://github.com/BlueSky0322/mahnee/pull/52
[#53]: https://github.com/BlueSky0322/mahnee/pull/53
[#54]: https://github.com/BlueSky0322/mahnee/pull/54
[#55]: https://github.com/BlueSky0322/mahnee/pull/55
[#56]: https://github.com/BlueSky0322/mahnee/pull/56
[#57]: https://github.com/BlueSky0322/mahnee/pull/57
[#58]: https://github.com/BlueSky0322/mahnee/pull/58
[#59]: https://github.com/BlueSky0322/mahnee/pull/59
[#60]: https://github.com/BlueSky0322/mahnee/pull/60
[#61]: https://github.com/BlueSky0322/mahnee/pull/61
[#62]: https://github.com/BlueSky0322/mahnee/pull/62
[#63]: https://github.com/BlueSky0322/mahnee/pull/63
[#64]: https://github.com/BlueSky0322/mahnee/pull/64
[#65]: https://github.com/BlueSky0322/mahnee/pull/65
[#66]: https://github.com/BlueSky0322/mahnee/pull/66
[#67]: https://github.com/BlueSky0322/mahnee/pull/67
[#69]: https://github.com/BlueSky0322/mahnee/pull/69
[#70]: https://github.com/BlueSky0322/mahnee/pull/70
[#71]: https://github.com/BlueSky0322/mahnee/pull/71
[#72]: https://github.com/BlueSky0322/mahnee/pull/72
[#73]: https://github.com/BlueSky0322/mahnee/pull/73
[#74]: https://github.com/BlueSky0322/mahnee/pull/74
[#76]: https://github.com/BlueSky0322/mahnee/pull/76
[#77]: https://github.com/BlueSky0322/mahnee/pull/77
[#80]: https://github.com/BlueSky0322/mahnee/pull/80
[#82]: https://github.com/BlueSky0322/mahnee/pull/82
[#83]: https://github.com/BlueSky0322/mahnee/pull/83
[#84]: https://github.com/BlueSky0322/mahnee/pull/84
[#85]: https://github.com/BlueSky0322/mahnee/pull/85
[#81]: https://github.com/BlueSky0322/mahnee/pull/81
[#89]: https://github.com/BlueSky0322/mahnee/pull/89
[#96]: https://github.com/BlueSky0322/mahnee/pull/96
[#102]: https://github.com/BlueSky0322/mahnee/pull/102
[#104]: https://github.com/BlueSky0322/mahnee/pull/104
[#105]: https://github.com/BlueSky0322/mahnee/pull/105
[#106]: https://github.com/BlueSky0322/mahnee/pull/106
[#107]: https://github.com/BlueSky0322/mahnee/pull/107
[#108]: https://github.com/BlueSky0322/mahnee/pull/108
[#109]: https://github.com/BlueSky0322/mahnee/pull/109
[#110]: https://github.com/BlueSky0322/mahnee/pull/110
[#112]: https://github.com/BlueSky0322/mahnee/pull/112
[#111]: https://github.com/BlueSky0322/mahnee/pull/111
[#113]: https://github.com/BlueSky0322/mahnee/pull/113
[#114]: https://github.com/BlueSky0322/mahnee/pull/114
[#116]: https://github.com/BlueSky0322/mahnee/pull/116
[#115]: https://github.com/BlueSky0322/mahnee/pull/115
[#117]: https://github.com/BlueSky0322/mahnee/pull/117
