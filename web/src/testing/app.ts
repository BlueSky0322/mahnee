// Rendering the whole app in a test (jsdom), against a small in-memory stand-in for the
// API. Screen tests drive it the way a person would: by what's on screen.

// IndexedDB, for the offline cache
import 'fake-indexeddb/auto';
// Labels found in one pass rather than one walk of the page per element
import './labels';
import type { BoundFunctions, queries } from '@testing-library/react';
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { clearToasts } from '../utils/toasts';
import { onlineManager } from '@tanstack/react-query';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, onTestFinished, vi } from 'vitest';
import { navigate } from '../hooks/useRoute';
import {
  isTimeOfDay,
  isTimeZone,
  readSettingChanges,
  whyNotOtherCurrencies,
} from '@shared/settings';
import type {
  Settings,
  Account,
  Category,
  ChangesBody,
  ExportRange,
  ImportRecord,
  LedgerChange,
  MonthSummary,
  MonthTrend,
  Original,
  Profile,
  ProfilePatch,
  Recurring,
  ScheduledInMonth,
  SearchPage,
  Transaction,
  TransactionPage,
} from '@shared/api';
import {
  DEFAULT_SETTINGS,
  EXPECTED_ACCOUNT_HEADER,
  RESPONSE_ACCOUNT_HEADER,
  MAX_CHANGES,
  MAX_FILE_NAME,
  MAX_PICTURE_BYTES,
  PICTURE_CHOICES,
  PICTURE_PATH,
  PICTURE_TYPES,
  MAX_PAYEE_CATEGORIES,
  MAX_RECENT_IMPORTS,
  PENDING_CHANGES_HEADER,
  isConverting,
  isRowId,
  readPendingIds,
} from '@shared/api';
import {
  MAX_CATEGORIES,
  MAX_CATEGORY_NAME,
  OTHER_EXPENSE_ID,
  categoriesOrDefaults,
  tidyUpFrom,
  isCategoryKind,
  nextPosition,
  otherOf,
  readCategoryName,
  reorder,
  siblingsOf,
  whyNotDelete,
  whyNotUnder,
} from '@shared/categories';
import {
  DEFAULT_CURRENCY,
  FIRST_DAY,
  MAX_ACCOUNTS,
  MAX_ACCOUNT_NAME,
  MAX_BULK_TRANSACTIONS,
  MAX_NOTE,
  MAX_PAYEE,
  MAX_TRANSACTION,
  MAX_TRANSACTION_CENTS,
  MAX_TRANSACTIONS_PER_ACCOUNT,
  balanceEffect,
  fitsOpeningCents,
  fitsTransactionCents,
  isAccountKind,
  isEntryDay,
  isOnAccount,
  isTransactionKind,
  readAccountName,
  readOptionalText,
  whyNotBetween,
  whyNotInCategory,
  whyNotOnAccount,
} from '@shared/ledger';
import {
  CSV_BOM,
  EXPORT_COLUMNS,
  csvLine,
  exportCells,
  exportFileName,
  openingCells,
  rangeCells,
  repeatingLines,
} from '@shared/export';
import { MAX_IMPORT_ROWS } from '@shared/csv-import';
import {
  MAX_PUSH_DEVICES,
  type PushSubscriptionBody,
  readPushSubscription,
  toBase64Url,
} from '@shared/push';
import type { BudgetRow } from '@shared/budgets';
import {
  BUDGET_RANGE,
  OVERALL_BUDGET_ID,
  fitsBudgetCents,
  isBudgetMonth,
  monthBudgets,
  whyNoBudget,
} from '@shared/budgets';
import { MAX_AMOUNT, MAX_TYPED_CENTS, convertCents, isEntryCurrency, rateDay } from '@shared/rates';
import {
  MAX_RECURRING,
  fallsOn,
  isCalendarDay,
  isSchedule,
  isScheduleDay,
  latestDue,
  nextAfter,
  scheduleDayRange,
} from '@shared/recurring';
import { matchesSearch, readSearch } from '@shared/search';
import { dayIn } from '@shared/scheduled';
import { trendMonths } from '@shared/trend';
import { isPeriodMonth, monthStartDayOf, periodMonthOf, periodOf } from '@shared/period';
import { Root } from '../Root';
import { queryClient } from '../query-client';
import { clearCache } from '../offline/cache';
import { profileSettled } from '../profile/ProfileContext';
import { backLanded } from '../hooks/useBackDismiss';

// Keep each renderApp's routes and providers in its own module graph. The harness
// resets modules to simulate a fresh page, while tests can still use the first renderApp.
vi.mock('../components/shell/lazy-pages', async () => {
  const [{ default: SettingsPage }, { default: ImportPage }] = await Promise.all([
    import('../components/settings/SettingsPage'),
    import('../components/import/ImportPage'),
  ]);
  return { SettingsPage, ImportPage };
});

// The whole app renders in each test, which takes a while when every test file runs at
// once: wait longer than the default second for things to appear
configure({ asyncUtilTimeout: 4000 });

/**
 * The screen tests run at, as [width, height]: a computer, a smaller laptop (too narrow
 * for Activity's editor beside the register), a tablet upright and on its side, a phone,
 * and a short phone (an iPhone SE's 375x667)
 */
const SIZES = {
  'desktop': [1280, 800],
  'laptop': [1100, 720],
  'tablet': [820, 1180],
  'tablet-landscape': [960, 600],
  'phone': [390, 844],
  'short-phone': [375, 667],
} as const;
let screenSize: keyof typeof SIZES = 'desktop';

/** A computer's layout, with the sidebar: 1024px wide and up */
const onComputer = () => SIZES[screenSize][0] >= 1024;

/** Whether a width or height query, say "(min-width: 64em)", holds at the screen's size */
function matchesWidth(query: string) {
  const m = /\((min|max)-(width|height):\s*([\d.]+)(em|px)\)/.exec(query);
  if (m == null) return false;
  const px = Number(m[3]) * (m[4] === 'em' ? 16 : 1);
  const size = SIZES[screenSize][m[2] === 'width' ? 0 : 1];
  return m[1] === 'min' ? size >= px : size <= px;
}

/** What each width or height query the app watches is told when the screen changes size */
type Watcher = { query: string; listener: (e: { matches: boolean; media: string }) => void };
let watchers: Watcher[] = [];

/**
 * The window changes size (a zoom, a resized window, the browser's bars), as `size` is:
 * every query the app watches is told whether it holds now
 */
export function resizeScreen(size: keyof typeof SIZES) {
  screenSize = size;
  vi.stubGlobal('innerWidth', SIZES[size][0]);
  vi.stubGlobal('innerHeight', SIZES[size][1]);
  act(() => {
    for (const w of [...watchers]) w.listener({ matches: matchesWidth(w.query), media: w.query });
    window.dispatchEvent(new Event('resize'));
  });
}

// What jsdom doesn't have, and the app (or Mantine) uses
function stubBrowser() {
  watchers = [];
  window.matchMedia = ((query: string) => ({
    matches: matchesWidth(query),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: (_type: string, listener: Watcher['listener']) => {
      watchers.push({ query, listener });
    },
    removeEventListener: (_type: string, listener: Watcher['listener']) => {
      watchers = watchers.filter((w) => w.listener !== listener);
    },
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.scrollTo = () => {};
  // As current Chromium does: it answers a Promise, which must never be taken for a cleanup
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- what Chromium answers
  Element.prototype.scrollIntoView = () => Promise.resolve();
}

/**
 * An account as the stand-in keeps it: as listed, but for its balance, which is worked
 * out, and with when it was added (ms; 0 unless a test says), which only the export shows
 */
type FakeAccount = Omit<Account, 'balanceCents'> & { createdAt?: number };

/** The data the stand-in server holds; tests set it up and read it back */
export interface FakeServer {
  /**
   * Signed out (the sign-in expired) or down: every request is turned away. Unreachable:
   * no request gets there at all, as with no connection.
   */
  health: 'up' | 'signedOut' | 'down' | 'unreachable';
  me: Profile;
  /**
   * 1 `from` is `rate` `to`: today's by `${from}${to}`, an earlier day's by
   * `${from}${to}@2026-10-12`. Asked about a day with none, it's the closest of the 7 days
   * before it, else today's, as the real one does.
   */
  rates: Map<string, number>;
  /**
   * The person's accounts as the server keeps them, in the order they were added; a
   * balance is worked out from the opening balance and the transactions, as the real
   * server does
   */
  accounts: FakeAccount[];
  /** The person's transactions as the server keeps them */
  transactions: Transaction[];
  /**
   * The person's categories as the server keeps them: none until their first change,
   * which saves the defaults (shared/categories.ts) with it
   */
  categories: Category[];
  /** The person's repeating items, stopped ones too, in the order they were set up */
  recurring: Recurring[];
  /**
   * The person's budgets as the server keeps them: an amount from a month on (none when
   * null), one row per category and month it was set in
   */
  budgets: BudgetRow[];
  /**
   * The person's imports as the server keeps them, undone ones too (undoneAt), in the order
   * recorded
   */
  imports: (Omit<ImportRecord, 'openingChanged'> & {
    undoneAt: number | null;
    /** How much it changed its account's opening balance (imports.opening_change_cents; 0 unless said) */
    openingChangeCents?: number;
    /** Whether it changed it already: only once */
    openingChanged?: boolean;
  })[];
  /** The import each transaction came in with, by transaction id (transactions.import_id) */
  importIds: Map<string, string>;
  /** Saved change ids and the change each was, as the real server keeps receipts */
  receipts: Map<string, string>;
  /**
   * The next save of the profile, or of ledger changes, answers with this status (and a
   * general explanation), or with this status and explanation
   */
  failNext: Partial<
    Record<
      'profile' | 'changes' | 'payeeCategories' | 'picture',
      number | { status: number; error: string }
    >
  >;
  /** Each picture sent to PUT /api/me/picture and kept, as sent */
  uploads: Blob[];
  /**
   * The next ledger changes are saved, but the answer never reaches the app, as when the
   * connection drops on the way back
   */
  loseNext: { changes?: boolean };
  /**
   * Paths answered 500 for as long as they're listed, as when one part of the server is
   * down and the rest still answers
   */
  pathsDown: Set<string>;
  /** Answers being held back until a test releases them (see holdNext) */
  held: { method: string; path: string; release: Promise<void> }[];
  /**
   * The next page of transactions or of a search names where it carries on from as the
   * server did before entries had times (day, time saved, id), as a page kept from before
   * the change does; the server then refuses it, as the real one does
   */
  oldCursorNext?: boolean;
  /**
   * The server's VAPID public key, as GET /api/push answers it; null when reminders aren't
   * set up on the server
   */
  pushKey: string | null;
  /** Every device subscribed for reminders, whoever's (one device, one account) */
  pushSubscriptions: (PushSubscriptionBody & { email: string })[];
}

/**
 * Holds back the answer to the next `method` request for `path`: it's worked out when
 * the request arrives (so it shows the server as it was then) and delivered once
 * `release` is called. For putting answers in a different order than their requests.
 */
export function holdNext(server: FakeServer, method: string, path: string) {
  let release = () => {};
  server.held.push({ method, path, release: new Promise<void>((r) => (release = r)) });
  return { release };
}

const EMAIL = 'ryan@example.com';

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

/**
 * The rate from `from` into `to` at `at`, as the real server finds it: that day's when
 * there's one (from the ECB), else the closest earlier day's within a week, else today's
 * (from Wise); null when there's none
 */
function rateOn(server: FakeServer, from: string, to: string, at?: number) {
  const day = at == null ? null : rateDay(at);
  // That day's, else the closest of the 7 before it, said to be from the day it is
  for (let earlier = 0; day != null && earlier <= 7; earlier++) {
    const asked = rateDay(Date.parse(`${day}T12:00:00Z`) - earlier * 24 * 60 * 60 * 1000);
    const onDay = server.rates.get(`${from}${to}@${asked}`);
    if (onDay != null) {
      return {
        rate: onDay,
        source: 'frankfurter' as const,
        at: Date.parse(`${asked}T12:00:00Z`),
        day: asked,
      };
    }
  }
  const rate = server.rates.get(`${from}${to}`);
  return rate == null
    ? null
    : { rate, source: 'wise' as const, at: Date.now(), day: undefined as string | undefined };
}

/** Requests the app has made that the stand-in server hasn't answered yet */
let unanswered = 0;

function serve(server: FakeServer) {
  const answer = answerNow(server);
  const respond = (input: RequestInfo | URL, init?: RequestInit) => {
    const viewer = server.me.email;
    const method = init?.method ?? 'GET';
    const response = answer(input, init).then((res) => {
      if (method === 'GET' && res.ok) res.headers.set(RESPONSE_ACCOUNT_HEADER, viewer);
      return res;
    });
    const path = new URL(input instanceof Request ? input.url : input, 'http://app').pathname;
    const at = server.held.findIndex((h) => h.method === method && h.path === path);
    if (at < 0) return response;
    const [{ release }] = server.held.splice(at, 1);
    return release.then(() => response);
  };
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const response = respond(input, init);
    // Counted alongside, so the app gets its answer exactly as before
    unanswered++;
    void response.then(
      () => unanswered--,
      () => unanswered--,
    );
    return response;
  };
}

const realSetTimeout = setTimeout;

/**
 * Waits until the app has nothing under way: no request unanswered, nothing loading or
 * saving, for a few turns in a row (work often waits on the device's storage between
 * requests). Gives up after a few seconds, for an answer a test never releases.
 */
export async function settle() {
  if (vi.isFakeTimers() && setTimeout !== realSetTimeout) return;
  const giveUpAt = vi.getRealSystemTime() + 3000;
  for (let quiet = 0; quiet < 5 && vi.getRealSystemTime() < giveUpAt; ) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    const busy = unanswered > 0 || queryClient.isFetching() > 0 || queryClient.isMutating() > 0;
    quiet = busy ? 0 : quiet + 1;
  }
}

function answerNow(server: FakeServer) {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input, 'http://app');
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null;
    const path = url.pathname;

    if (server.health === 'unreachable') return Promise.reject(new TypeError('Failed to fetch'));
    if (path === '/cdn-cgi/access/logout') return json({ ok: true });
    if (server.health === 'signedOut') return json({ error: 'Signed out' }, 401);
    if (server.health === 'down') return json({ error: 'Internal error' }, 500);
    // A write made as someone else than who's signed in now changes nothing
    const expected = (init?.headers as Record<string, string> | undefined)?.[
      EXPECTED_ACCOUNT_HEADER
    ];
    if (
      !(method === 'GET' && path === '/api/me') &&
      expected != null &&
      expected !== server.me.email
    ) {
      return json({ error: 'Signed in as someone else.', code: 'account_mismatch' }, 409);
    }
    if (server.pathsDown.has(path)) return json({ error: 'Internal error' }, 500);
    if (path === '/api/me' && method === 'GET') return json(server.me);
    if (path === '/api/push' && method === 'GET') return json({ publicKey: server.pushKey });
    if (path === '/api/push/subscription') return pushSubscription(server, method, body);
    const failing = (kind: keyof FakeServer['failNext']) => {
      const failure = server.failNext[kind];
      delete server.failNext[kind];
      if (failure == null) return null;
      return typeof failure === 'number'
        ? json({ error: 'Something went wrong. Try again in a moment.' }, failure)
        : json({ error: failure.error }, failure.status);
    };
    if (path === '/api/me' && method === 'PATCH') {
      const failure = failing('profile');
      if (failure) return failure;
      const patch = body as ProfilePatch;
      const settings = 'settings' in patch ? readSettingsPatch(server, patch.settings) : {};
      if (Array.isArray(settings)) return json({ error: settings[1] }, settings[0]);
      if ('picture' in patch && !(PICTURE_CHOICES as readonly unknown[]).includes(patch.picture)) {
        return json({ error: 'Pick the Google picture or the initial' }, 400);
      }
      // A new home currency starts converting, as the real one's queue does; a test
      // finishes it (finishConversion). Refused while one is under way.
      let conversion = server.me.conversion;
      if (settings.currency != null) {
        if (isConverting(server.me)) {
          return json({ error: `Wait until your amounts are in ${conversion!.to}` }, 409);
        }
        if (settings.currency === server.me.settings.currency) delete settings.currency;
        else {
          conversion = {
            from: server.me.settings.currency,
            to: settings.currency,
            since: Date.now(),
            refused: null,
            // Nothing worked out yet, of every entry, as the real one says
            progress: { done: 0, total: server.transactions.length },
          };
        }
      }
      server.me = {
        ...server.me,
        ...('displayName' in patch ? { displayName: patch.displayName ?? null } : {}),
        settings: { ...server.me.settings, ...settings },
        conversion,
      };
      // The chosen picture goes; the Google one shows if asked for and kept, as the real one
      if (patch.picture != null) {
        const google = patch.picture === 'google' && server.me.googlePicture;
        server.me.picture = google ? { source: 'google', version: Date.now() } : null;
      }
      return json(server.me);
    }
    // The picture as the real one takes it: its bytes alone, of a picture type, small enough
    if (path === PICTURE_PATH && method === 'PUT') {
      const failure = failing('picture');
      if (failure) return failure;
      const picture = init?.body;
      if (!(picture instanceof Blob) || picture.size === 0) {
        return json({ error: 'No picture was sent' }, 400);
      }
      if (picture.size > MAX_PICTURE_BYTES)
        return json({ error: 'That picture is too large' }, 413);
      if (!(PICTURE_TYPES as readonly string[]).includes(picture.type)) {
        return json({ error: 'Only JPEG, PNG and WebP pictures' }, 415);
      }
      server.uploads.push(picture);
      server.me = { ...server.me, picture: { source: 'upload', version: Date.now() } };
      return json(server.me);
    }
    // A read of balances or totals names the changes the app may have had saved already;
    // the answer says which of them it holds, as the real one does in the same batch
    const pending = readPendingIds(
      (init?.headers as Record<string, string> | undefined)?.[PENDING_CHANGES_HEADER],
    );
    const alreadySaved = () =>
      pending != null && pending.length > 0
        ? { alreadySaved: pending.filter((id) => server.receipts.has(id)) }
        : {};
    if (
      (path === '/api/accounts' || path === '/api/summary' || path === '/api/summary/trend') &&
      pending == null
    ) {
      return json({ error: `Name up to ${MAX_CHANGES} change ids` }, 400);
    }
    if (path === '/api/accounts' && method === 'GET') {
      const accounts = [...server.accounts]
        .sort((a, b) => a.position - b.position)
        .map((a) => ({
          ...a,
          archivedAt: a.archivedAt ?? null,
          createdAt: a.createdAt ?? 0,
          balanceCents: balanceOf(server, a),
        }));
      const categories = [...server.categories].sort(
        (a, b) => a.position - b.position || (a.id < b.id ? -1 : 1),
      );
      // Repeating items only for someone who has any, as the real one answers
      const recurring = server.recurring.length > 0 ? { recurring: server.recurring } : {};
      return json({ accounts, categories, ...recurring, ...alreadySaved() });
    }
    if (path === '/api/transactions' && method === 'GET') {
      const page = listTransactions(server, url.searchParams);
      return Array.isArray(page) ? json({ error: page[1] }, page[0]) : json(page);
    }
    if (path === '/api/search' && method === 'GET') {
      const page = searchTransactions(server, url.searchParams);
      return Array.isArray(page) ? json({ error: page[1] }, page[0]) : json(page);
    }
    if (path === '/api/summary' && method === 'GET') {
      const month = url.searchParams.get('month');
      return isPeriodMonth(month)
        ? json({ ...summarize(server, month), ...alreadySaved() })
        : json({ error: 'Give a month from 2000, like 2026-11' }, 400);
    }
    if (path === '/api/summary/trend' && method === 'GET') {
      const month = url.searchParams.get('month');
      return isPeriodMonth(month)
        ? json({ ...trendOf(server, month), ...alreadySaved() })
        : json({ error: 'Give a month from 2000, like 2026-11' }, 400);
    }
    if ((path === '/api/export/summary' || path === '/api/export') && method === 'GET') {
      const range = exportRange(url.searchParams);
      if (range === 'refused') {
        return json({ error: 'Give from and to as days, from on or before to' }, 400);
      }
      if (path === '/api/export') return exportFile(server, range);
      const inRange = server.transactions.filter(
        (t) => range == null || (t.date >= range.from && t.date <= range.to),
      );
      const days = inRange.map((t) => t.date).sort();
      return json({
        transactions: days.length,
        firstDate: days[0] ?? null,
        lastDate: days.at(-1) ?? null,
        // A file of some dates holds the accounts and categories its entries use
        accounts:
          range == null
            ? server.accounts.length
            : new Set(inRange.flatMap((t) => [t.accountId, t.toAccountId ?? t.accountId])).size,
        categories:
          range == null
            ? server.categories.length
            : new Set(inRange.flatMap((t) => (t.categoryId == null ? [] : [t.categoryId]))).size,
      });
    }
    if (path === '/api/imports' && method === 'GET') {
      const imports = server.imports
        .filter((i) => i.undoneAt == null)
        .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
        .slice(0, MAX_RECENT_IMPORTS)
        .map(({ undoneAt: _undone, openingChangeCents, openingChanged: _once, ...i }) => ({
          ...i,
          openingChanged: (openingChangeCents ?? 0) !== 0,
        }));
      return json({ imports });
    }
    if (path === '/api/payee-categories' && method === 'GET') {
      const failure = failing('payeeCategories');
      if (failure) return failure;
      const filed = payeeCategories(server, url.searchParams.get('account'));
      return Array.isArray(filed) ? json({ error: filed[1] }, filed[0]) : json(filed);
    }
    if (path === '/api/changes' && method === 'POST') {
      const failure = failing('changes');
      if (failure) return failure;
      // Writes wait while amounts convert, as the real one's do
      if (isConverting(server.me)) {
        return json(
          {
            error: `Converting your amounts to ${server.me.conversion!.to}. Your changes are kept and saved once it's done.`,
            code: 'converting',
          },
          503,
        );
      }
      // A typed currency is one the app can convert, as the real one checks
      const { currencies } = body as Partial<ChangesBody>;
      if (
        currencies !== undefined &&
        (!Array.isArray(currencies) || !currencies.every((c) => c === null || isEntryCurrency(c)))
      ) {
        return json({ error: 'Send the currency each change was typed in, one each' }, 400);
      }
      let typed: ReturnType<typeof typedInHome>;
      try {
        typed = typedInHome(server, body as Partial<ChangesBody>);
      } catch (err) {
        if (err instanceof TypedTooLarge) return json({ error: err.message }, 400);
        throw err;
      }
      // No rate for a pair is refused, as the real one does when every service answers
      // without one (a service down is the real one's 503)
      if ('missing' in typed) {
        return json(
          { error: `No rate for ${typed.missing} to ${server.me.settings.currency} is available` },
          400,
        );
      }
      const refusal = saveChanges(server, typed.body);
      if (refusal != null) return json({ error: refusal[1] }, refusal[0]);
      for (const [id, original] of typed.originals) {
        const saved = server.transactions.find((t) => t.id === id);
        if (saved == null) continue;
        if (original == null) delete saved.original;
        else saved.original = original;
      }
      if (server.loseNext.changes) {
        server.loseNext.changes = false;
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      return json({ ok: true });
    }
    if (path === '/api/rates') {
      const [from, to] = [url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? ''];
      const at = url.searchParams.get('at');
      const found = rateOn(server, from, to, at == null ? undefined : Number(at));
      return found == null
        ? json({ error: 'No rate' }, 503)
        : json({
            from,
            to,
            rate: found.rate,
            source: found.source,
            fetchedAt: found.at,
            ...(found.day != null && { day: found.day }),
          });
    }
    return json({ error: `No stand-in for ${method} ${path}` }, 404);
  };
}

/**
 * An account's balance as the real server works it out: opening, plus income and
 * transfers in, less spending and transfers out
 */
const balanceOf = (server: FakeServer, account: Pick<Account, 'id' | 'openingCents'>) =>
  server.transactions.reduce((sum, t) => sum + balanceEffect(t, account.id), account.openingCents);

/** The day the person's month starts on, as the real one reads it (worker/ledger/period-sql.ts) */
const monthStartOf = (server: FakeServer) => monthStartDayOf(server.me.settings, server.recurring);

/**
 * GET /api/summary as the real one (worker/ledger/summary.ts) sums a month, the person's
 * own from their month start day: spending and income only (never a transfer), by each
 * category's own id with how many transactions make it and a lone one's payee, largest
 * first then by id; spending by day, oldest first; and Tidy up, spending from the first day
 * of the month before in Other or under it
 */
function summarize(server: FakeServer, month: string): MonthSummary {
  const start = monthStartOf(server);
  const { firstDay, lastDay } = periodOf(month, start);
  const inMonth = (t: Transaction) => t.date >= firstDay && t.date <= lastDay;
  const totals = (kind: 'expense' | 'income') => {
    const byId = new Map<string, Transaction[]>();
    for (const t of server.transactions) {
      if (t.kind !== kind || !inMonth(t) || t.categoryId == null) continue;
      byId.set(t.categoryId, [...(byId.get(t.categoryId) ?? []), t]);
    }
    return [...byId]
      .map(([categoryId, list]) => ({
        categoryId,
        cents: list.reduce((all, t) => all + t.amountCents, 0),
        entries: list.length,
        ...(list.length === 1 && list[0].payee != null && { payee: list[0].payee }),
      }))
      .sort((a, b) => b.cents - a.cents || (a.categoryId < b.categoryId ? -1 : 1));
  };
  const spentOn = new Map<string, number>();
  for (const t of server.transactions) {
    if (t.kind !== 'expense' || !inMonth(t)) continue;
    spentOn.set(t.date, (spentOn.get(t.date) ?? 0) + t.amountCents);
  }
  const spentByDay = [...spentOn]
    .map(([date, cents]) => ({ date, cents }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const from = tidyUpFrom(month, start);
  const categoryIds = [
    OTHER_EXPENSE_ID,
    ...server.categories
      .filter((c) => c.parentId === OTHER_EXPENSE_ID)
      .map((c) => c.id)
      .sort(),
  ];
  const tidyUp = {
    from,
    entries: server.transactions.filter(
      (t) =>
        t.kind === 'expense' &&
        t.categoryId != null &&
        categoryIds.includes(t.categoryId) &&
        t.date >= from &&
        t.date <= lastDay,
    ).length,
    categoryIds,
  };
  const sum = (list: { cents: number }[]) => list.reduce((all, t) => all + t.cents, 0);
  const spentByCategory = totals('expense');
  const incomeByCategory = totals('income');
  const [spentCents, incomeCents] = [sum(spentByCategory), sum(incomeByCategory)];
  // Budgets as the real one reads them: on categories at the top level now, in their
  // order, with each earlier month's spending under its top-level category
  const byId = new Map(server.categories.map((c) => [c.id, c]));
  const topOf = (id: string | null) => {
    const c = id == null ? undefined : byId.get(id);
    return c == null ? null : c.parentId ?? c.id;
  };
  const rows = server.budgets
    .filter((b) => {
      if (b.categoryId === OVERALL_BUDGET_ID) return true;
      const c = byId.get(b.categoryId);
      return c != null && whyNoBudget(c) == null;
    })
    .sort((a, b) => {
      return (
        (byId.get(a.categoryId)?.position ?? -1) - (byId.get(b.categoryId)?.position ?? -1) ||
        a.categoryId.localeCompare(b.categoryId)
      );
    });
  const spentIn = (m: string, categoryId: string) =>
    server.transactions
      .filter(
        (t) =>
          t.kind === 'expense' &&
          periodMonthOf(t.date, start) === m &&
          (categoryId === OVERALL_BUDGET_ID || topOf(t.categoryId) === categoryId),
      )
      .reduce((all, t) => all + t.amountCents, 0);
  // A month still to come has none, as the real one says
  const budgets = isBudgetMonth(month, Date.now(), start, server.me.settings.timeZone)
    ? monthBudgets(month, rows, spentIn)
    : [];
  // Entries from Scheduled by item, by the day of each item's first, then the order set up
  const position = (id: string) => server.recurring.findIndex((r) => r.id === id);
  const scheduledIn = server.transactions
    .filter((t) => t.scheduled != null && inMonth(t))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt - b.createdAt));
  const fromScheduled: ScheduledInMonth[] = [];
  for (const t of scheduledIn) {
    const { recurringId, toCheck } = t.scheduled!;
    let item = fromScheduled.find((s) => s.recurringId === recurringId);
    if (item == null) {
      item = { recurringId, entries: 0, firstDate: t.date, toCheck: [] };
      fromScheduled.push(item);
    }
    item.entries++;
    if (toCheck) item.toCheck.push({ id: t.id, date: t.date, amountCents: t.amountCents });
  }
  fromScheduled.sort(
    (a, b) =>
      (a.firstDate < b.firstDate ? -1 : a.firstDate > b.firstDate ? 1 : 0) ||
      position(a.recurringId) - position(b.recurringId),
  );
  return {
    month,
    firstDay,
    lastDay,
    incomeCents,
    spentCents,
    leftCents: incomeCents - spentCents,
    spentByCategory,
    incomeByCategory,
    spentByDay,
    tidyUp,
    ...(budgets.length > 0 && { budgets }),
    ...(fromScheduled.length > 0 && { fromScheduled }),
  };
}

/**
 * GET /api/summary/trend as the real one (worker/ledger/trend.ts) answers: the 12 months
 * ending at `month`, oldest first, each summed as GET /api/summary sums a month, without
 * its budgets, days or Tidy up
 */
function trendOf(server: FakeServer, month: string): MonthTrend {
  return {
    month,
    months: trendMonths(month).map((m) => {
      const {
        budgets: _budgets,
        spentByDay: _days,
        tidyUp: _tidyUp,
        ...totals
      } = summarize(server, m);
      return totals;
    }),
  };
}

/**
 * GET /api/export as the real one (worker/ledger/export.ts) writes it: under a header
 * line, each account's opening balance in the person's order, then each repeating item
 * still running in the order set up, then every transaction, oldest first (by day, time
 * saved, then id), with names as they are
 */
function exportFile(server: FakeServer, range: ExportRange | null = null) {
  const names = {
    accounts: new Map(server.accounts.map((a) => [a.id, a])),
    categories: new Map(server.categories.map((c) => [c.id, c])),
  };
  const openings = [...server.accounts]
    .sort((a, b) => a.position - b.position)
    .map((a) => csvLine(openingCells({ ...a, createdAt: a.createdAt ?? 0 })));
  const lines = [...server.transactions]
    .filter((t) => range == null || (t.date >= range.from && t.date <= range.to))
    .sort((a, b) => -newestFirst(a, b))
    .map((t) => csvLine(exportCells(t, names)));
  // A file of some dates says so, and has no opening balances or repeating items
  const start =
    range == null
      ? openings.join('') + repeatingLines(server.recurring, names)
      : csvLine(rangeCells(range));
  return Promise.resolve(
    new Response(CSV_BOM + csvLine(EXPORT_COLUMNS) + start + lines.join(''), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${exportFileName(rateDay(Date.now()), range)}"`,
        'Cache-Control': 'no-store',
      },
    }),
  );
}

/** The days an export asks for, as the real one reads them: null for everything */
function exportRange(params: URLSearchParams): ExportRange | null | 'refused' {
  const from = params.get('from');
  const to = params.get('to');
  if (from == null && to == null) return null;
  if (!isCalendarDay(from) || !isCalendarDay(to) || from < FIRST_DAY || from > to) {
    return 'refused';
  }
  return { from, to };
}

/**
 * GET /api/payee-categories as the real one (worker/ledger/payees.ts) answers: each
 * payee's latest category per kind, compared ignoring case, the account's own first, then
 * newest first; someone else's account is answered as one that doesn't exist
 */
function payeeCategories(
  server: FakeServer,
  account: string | null,
):
  | { payees: { payee: string; kind: 'expense' | 'income'; categoryId: string }[] }
  | [number, string] {
  if (account == null) return [400, 'Ask for an account'];
  if (!server.accounts.some((a) => a.id === account)) return [404, 'Account not found'];
  const latest = new Map<string, Transaction>();
  const filed = server.transactions
    .filter((t) => t.kind !== 'transfer' && t.payee != null && t.categoryId != null)
    .sort((a, b) =>
      a.accountId === account && b.accountId !== account
        ? -1
        : b.accountId === account && a.accountId !== account
          ? 1
          : newestFirst(a, b),
    );
  for (const t of filed) {
    const key = `${t.kind}|${t.payee!.toLowerCase()}`;
    if (!latest.has(key)) latest.set(key, t);
  }
  return {
    payees: [...latest.values()]
      .sort(newestFirst)
      .slice(0, MAX_PAYEE_CATEGORIES)
      .map((t) => ({
        payee: t.payee!,
        kind: t.kind as 'expense' | 'income',
        categoryId: t.categoryId!,
      })),
  };
}

/**
 * Newest first, as the real server lists them: by day, then time of day (none after any),
 * time saved, then id
 */
const newestFirst = (a: Transaction, b: Transaction) =>
  b.date.localeCompare(a.date) ||
  (b.time ?? '').localeCompare(a.time ?? '') ||
  b.createdAt - a.createdAt ||
  b.id.localeCompare(a.id);

const cursorOf = (t: Transaction) => `${t.date}_${t.time ?? ''}_${t.createdAt}_${t.id}`;

/** Where a page carries on from, as the server writes it, or as it did before (oldCursorNext) */
function nextCursor(server: FakeServer, t: Transaction) {
  if (!server.oldCursorNext) return cursorOf(t);
  server.oldCursorNext = false;
  return `${t.date}_${t.createdAt}_${t.id}`;
}

/** A place to carry on from, as the real one writes it (day, time of day or none, saved, id) */
const CURSOR = /^\d{4}-\d{2}-\d{2}_((?:[01]\d|2[0-3]):[0-5]\d|)_\d{1,15}_[0-9a-f]{16}$/;

/** A transaction as the server answers with it: no time is null */
const answered = (t: Transaction): Transaction => ({ ...t, time: t.time ?? null });

/**
 * GET /api/transactions as the real one (worker/ledger/read.ts) answers: an account's
 * (transfers into it too) or a month's, newest first, 50 to a page unless asked (at most 200), carrying on after a
 * cursor; someone else's account is answered as one that doesn't exist
 */
function listTransactions(
  server: FakeServer,
  params: URLSearchParams,
): { transactions: Transaction[]; nextBefore: string | null } | [number, string] {
  const account = params.get('account');
  const month = params.get('month');
  if ((account == null) === (month == null)) return [400, 'Ask for an account or a month'];
  const limit = Number(params.get('limit') ?? 50);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) return [400, 'Ask for 1-200'];
  if (account != null && !server.accounts.some((a) => a.id === account)) {
    return [404, 'Account not found'];
  }
  if (month != null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return [400, 'Give a month'];
  const before = params.get('before');
  if (before != null && !CURSOR.test(before)) {
    return [400, 'Unknown place to carry on from'];
  }
  const all = server.transactions
    .filter((t) =>
      account != null
        ? isOnAccount(t, account)
        : t.kind !== 'adjustment' && t.date.startsWith(`${month}-`),
    )
    .sort(newestFirst);
  const after = before == null ? all : all.filter((t) => isOlderThan(t, before));
  const transactions = after.slice(0, limit);
  return {
    transactions: transactions.map(answered),
    nextBefore:
      after.length > limit ? nextCursor(server, transactions[transactions.length - 1]) : null,
  };
}

/**
 * GET /api/search as the real one (worker/ledger/read.ts) answers: what shared/search.ts
 * finds on every account, newest first, 50 to a page unless asked (at most 200), carrying
 * on after a cursor, with what matches beyond the page (rest, and the part of it on the
 * page's last day) and, on the first page of a search for days, how many match outside
 * them; someone else's account or category is answered as one that doesn't exist
 */
function searchTransactions(
  server: FakeServer,
  params: URLSearchParams,
): SearchPage | TransactionPage | [number, string] {
  const query = readSearch(params);
  if ('error' in query) return [400, query.error];
  const limit = Number(params.get('limit') ?? 50);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) return [400, 'Ask for 1-200'];
  const before = params.get('before');
  if (before != null && !CURSOR.test(before)) {
    return [400, 'Unknown place to carry on from'];
  }
  if (query.account != null && !server.accounts.some((a) => a.id === query.account)) {
    return [404, 'Account not found'];
  }
  const categories = categoriesOrDefaults(server.categories);
  if (query.category != null && !categories.some((c) => c.id === query.category)) {
    return [404, 'Category not found'];
  }
  const all = server.transactions
    .filter((t) => matchesSearch(t, query, categories))
    .sort(newestFirst);
  const after = before == null ? all : all.filter((t) => isOlderThan(t, before));
  const transactions = after.slice(0, limit);
  const last = after.length > limit ? transactions[transactions.length - 1] : null;
  const page = {
    transactions: transactions.map(answered),
    nextBefore: last != null ? nextCursor(server, last) : null,
  };
  if (params.get('rowsOnly') === '1') return page;
  const sum = (rows: Transaction[]) => ({
    entries: rows.length,
    spentCents: rows.reduce((n, t) => n + (t.kind === 'expense' ? t.amountCents : 0), 0),
    receivedCents: rows.reduce((n, t) => n + (t.kind === 'income' ? t.amountCents : 0), 0),
  });
  const beyond = after.slice(limit);
  const days = query.from != null || query.to != null;
  const elsewhere = () =>
    server.transactions.filter(
      (t) =>
        matchesSearch(t, { ...query, from: null, to: null }, categories) &&
        !matchesSearch(t, query, categories),
    ).length;
  return {
    ...page,
    rest: sum(beyond),
    restOfLastDay:
      last == null ? null : { date: last.date, ...sum(beyond.filter((t) => t.date === last.date)) },
    ...(before == null && days && { elsewhere: elsewhere() }),
    ...(before == null && { anywhere: server.transactions.length > 0 }),
  };
}

/** Whether `t` comes after the transaction a cursor names, newest first */
function isOlderThan(t: Transaction, cursor: string) {
  const [date, time, createdAt, id] = cursor.split('_');
  const named = {
    date,
    time: time === '' ? null : time,
    createdAt: Number(createdAt),
    id,
  } as Transaction;
  return newestFirst(named, t) < 0;
}

/**
 * POST /api/changes as the real one (worker/ledger/changes.ts) saves a batch: checked in
 * order, all or nothing, a change id saved before counted once. Answers the refusal's
 * status and explanation, or null once saved.
 */
function saveChanges(server: FakeServer, body: Partial<ChangesBody>): [number, string] | null {
  const { changes, ids } = body;
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > MAX_CHANGES) {
    return [400, `Send 1-${MAX_CHANGES} changes`];
  }
  if (
    !Array.isArray(ids) ||
    ids.length !== changes.length ||
    !ids.every(isRowId) ||
    new Set(ids).size !== ids.length
  ) {
    return [400, 'Send one id of its own for each change'];
  }
  const prints = changes.map((c) => JSON.stringify(c));
  if (ids.some((id, i) => server.receipts.has(id) && server.receipts.get(id) !== prints[i])) {
    return [409, 'That change was saved differently before'];
  }
  // Worked out on a copy, kept only if every change can be saved; a person with no
  // categories saved has the defaults saved with their first change
  const accounts = server.accounts.map((a) => ({ ...a }));
  const categories = categoriesOrDefaults(server.categories);
  const transactions = server.transactions.map((t) => ({ ...t }));
  const recurring = server.recurring.map((r) => ({ ...r }));
  let budgets = server.budgets.map((b) => ({ ...b }));
  const imports = server.imports.map((i) => ({ ...i }));
  const importIds = new Map(server.importIds);
  // The person's own today, as the real one reads it for whether an item asks first
  const today =
    dayIn(server.me.settings.timeZone ?? 'UTC', Date.now()) ??
    new Date().toISOString().slice(0, 10);
  const nameError = `Give the account a name of up to ${MAX_ACCOUNT_NAME} characters`;
  const openingError = `An opening balance can be up to ${MAX_TRANSACTION.toLocaleString('en')} either way`;
  for (const [i, change] of changes.entries()) {
    if (server.receipts.has(ids[i])) continue;
    if (
      change.op === 'addCategory' ||
      change.op === 'updateCategory' ||
      change.op === 'archiveCategory'
    ) {
      const refusal = saveCategoryChange(categories, change);
      if (refusal != null) return refusal;
      continue;
    }
    if (change.op === 'deleteCategory') {
      // As the real one: its entries and items to its kind's Other, its budgets gone
      const category = categories.find((c) => c.id === change.id);
      if (category == null) return [404, 'Category not found'];
      const reason = whyNotDelete(categories, category.id);
      if (reason != null) return [409, reason];
      const other = otherOf(category.kind);
      categories.splice(categories.indexOf(category), 1);
      for (const t of transactions) if (t.categoryId === category.id) t.categoryId = other;
      for (const r of recurring) if (r.categoryId === category.id) r.categoryId = other;
      budgets = budgets.filter((b) => b.categoryId !== category.id);
      continue;
    }
    if (change.op === 'adjustBalance') {
      const account = accounts.find((a) => a.id === change.accountId);
      if (account == null || account.archived) return [409, 'Account is unavailable'];
      if (account.currency !== change.currency) return [409, 'The account currency changed'];
      const current = transactions.reduce(
        (sum, t) => sum + balanceEffect(t, account.id),
        account.openingCents,
      );
      const amountCents = change.deltaCents ?? change.targetBalanceCents! - current;
      if (amountCents !== 0) {
        const id = 'j' + change.id;
        if (transactions.some((t) => t.id === id)) return [409, 'Adjustment already exists'];
        transactions.push({
          id,
          kind: 'adjustment',
          accountId: account.id,
          toAccountId: null,
          categoryId: null,
          amountCents,
          date: change.date ?? today,
          time: null,
          payee: null,
          note: null,
          createdAt: Date.now(),
        });
        if (change.importId) importIds.set(id, change.importId);
      }
      continue;
    }
    if (change.op === 'addImport') {
      const { id, fileName, accountId, addedCount, skippedCount } = change.import;
      if (!isRowId(id)) return [400, 'Invalid import id'];
      if (imports.some((i) => i.id === id)) return [409, 'That import is already recorded'];
      const name = typeof fileName === 'string' ? fileName.trim() : '';
      if (name.length < 1 || name.length > MAX_FILE_NAME) {
        return [400, `Give the file a name of up to ${MAX_FILE_NAME} characters`];
      }
      if (accountId != null && !accounts.some((a) => a.id === accountId)) {
        return [404, 'Account not found'];
      }
      const counts = [addedCount, skippedCount];
      if (!counts.every((n) => Number.isInteger(n) && n >= 0 && n <= MAX_IMPORT_ROWS)) {
        return [400, `A count is a whole number from 0 to ${MAX_IMPORT_ROWS.toLocaleString('en')}`];
      }
      imports.push({
        id,
        fileName: name,
        accountId,
        addedCount,
        skippedCount,
        createdAt: Date.now(),
        openingChangeCents: 0,
        undoneAt: null,
      });
      continue;
    }
    if (change.op === 'undoImport') {
      const record = imports.find((i) => i.id === change.id);
      if (record == null) return [404, 'Import not found'];
      // Undone already: nothing more goes
      if (record.undoneAt != null) continue;
      record.undoneAt = Date.now();
      // The opening balance it changed goes back by as much, within its limit
      const into = accounts.find((a) => a.id === record.accountId);
      const changedBy = record.openingChangeCents ?? 0;
      if (into != null && changedBy !== 0) {
        into.openingCents = Math.max(
          -MAX_TRANSACTION_CENTS,
          Math.min(MAX_TRANSACTION_CENTS, into.openingCents - changedBy),
        );
      }
      for (let at = transactions.length - 1; at >= 0; at--) {
        if (importIds.get(transactions[at].id) === change.id) {
          importIds.delete(transactions[at].id);
          transactions.splice(at, 1);
        }
      }
      continue;
    }
    if (
      change.op === 'addTransaction' ||
      change.op === 'updateTransaction' ||
      change.op === 'removeTransaction'
    ) {
      // An entry names one of the person's imports, recorded before it and not undone
      const importId = change.op === 'addTransaction' ? change.importId : undefined;
      if (importId !== undefined) {
        const record = imports.find((i) => i.id === importId);
        if (record == null) return [404, 'Import not found'];
        if (record.undoneAt != null) return [409, 'That import was undone'];
      }
      const plain =
        change.op === 'addTransaction'
          ? { op: change.op, transaction: change.transaction }
          : change;
      const refusal = saveTransactionChange(accounts, categories, transactions, plain, recurring);
      if (refusal != null) return refusal;
      if (importId !== undefined && change.op === 'addTransaction') {
        importIds.set(change.transaction.id, importId);
      }
      if (change.op === 'removeTransaction') importIds.delete(change.id);
      continue;
    }
    if (change.op === 'recategoriseTransactions' || change.op === 'removeTransactions') {
      const refusal = saveBulkChange(categories, transactions, change);
      if (refusal != null) return refusal;
      continue;
    }
    if (change.op === 'setBudget') {
      const refusal = checkBudget(
        categories,
        change,
        monthStartOf(server),
        server.me.settings.timeZone,
      );
      if (refusal != null) return refusal;
      const { categoryId, fromMonth, amountCents, carryOver } = change;
      const oneMonth = change.period === 'one_month';
      budgets = budgets.filter(
        (b) =>
          b.categoryId !== categoryId ||
          (b.period === 'one_month') !== oneMonth ||
          (change.period != null ? b.fromMonth !== fromMonth : b.fromMonth < fromMonth),
      );
      if (!oneMonth || amountCents != null)
        budgets.push({
          categoryId,
          fromMonth,
          amountCents,
          carryOver: amountCents != null && carryOver,
          ...(oneMonth && { period: 'one_month' }),
        });
      continue;
    }
    if (
      change.op === 'addRecurring' ||
      change.op === 'updateRecurring' ||
      change.op === 'archiveRecurring' ||
      change.op === 'logRecurring' ||
      change.op === 'skipRecurring'
    ) {
      const refusal = saveRecurringChange(
        accounts,
        categories,
        transactions,
        recurring,
        change,
        today,
      );
      if (refusal != null) return refusal;
      continue;
    }
    if (change.op === 'addAccount') {
      const { id, name, kind, openingCents } = change.account;
      if (!isRowId(id)) return [400, 'Invalid account id'];
      if (accounts.some((a) => a.id === id)) return [409, 'That account already exists'];
      const checked = readAccountName(name);
      if (checked == null) return [400, nameError];
      if (!isAccountKind(kind)) return [400, 'Unknown kind of account'];
      if (!fitsOpeningCents(openingCents)) return [400, openingError];
      if (accounts.length >= MAX_ACCOUNTS) {
        return [409, `You can have up to ${MAX_ACCOUNTS} accounts, archived ones included`];
      }
      const position = accounts.reduce((last, a) => Math.max(last, a.position + 1), 0);
      accounts.push({
        id,
        name: checked,
        kind,
        currency: DEFAULT_CURRENCY,
        openingCents,
        position,
        archived: false,
        createdAt: Date.now(),
      });
      continue;
    }
    if (change.op !== 'updateAccount' && change.op !== 'archiveAccount') {
      return [400, 'Unknown change'];
    }
    const account = accounts.find((a) => a.id === change.id);
    if (account == null) return [404, 'Account not found'];
    // Part of an import: only the opening balance of the account its file went into, the
    // change kept on the import for its Undo, as the real one does
    if (change.op === 'updateAccount' && 'importId' in change) {
      const record = imports.find((i) => i.id === change.importId);
      if (record == null) return [404, 'Import not found'];
      if (record.undoneAt != null) return [409, 'That import was undone'];
      if (change.openingCents == null || change.name != null || 'kind' in change) {
        return [400, 'An import changes only an opening balance'];
      }
      if (record.accountId !== account.id) {
        return [409, "An import changes only its own account's opening balance"];
      }
      if (record.openingChanged === true) {
        return [409, 'That import changed the opening balance already'];
      }
      record.openingChanged = true;
      if (!fitsOpeningCents(change.openingCents)) return [400, openingError];
      record.openingChangeCents =
        (record.openingChangeCents ?? 0) + change.openingCents - account.openingCents;
    }
    if (change.op === 'archiveAccount') {
      if (typeof change.archived !== 'boolean') return [400, 'Say whether it is archived'];
      // As the real one: the day it was first archived, kept while archived; none once back
      account.archivedAt = change.archived
        ? account.archived
          ? account.archivedAt ?? null
          : Date.now()
        : null;
      account.archived = change.archived;
      // Brought back after its items' days passed: they ask first, as the real one does
      if (!change.archived) {
        for (const r of recurring) {
          const on = r.accountId === account.id || r.toAccountId === account.id;
          if (on && !r.archived && r.nextDue <= today) r.askFirst = true;
        }
      }
      continue;
    }
    if (change.name == null && !('kind' in change) && change.openingCents == null) {
      return [400, 'Nothing to change'];
    }
    if (change.name != null) {
      const checked = readAccountName(change.name);
      if (checked == null) return [400, nameError];
      account.name = checked;
    }
    if ('kind' in change) {
      if (!isAccountKind(change.kind)) return [400, 'Unknown kind of account'];
      account.kind = change.kind;
    }
    if (change.openingCents != null) {
      if (!fitsOpeningCents(change.openingCents)) return [400, openingError];
      account.openingCents = change.openingCents;
    }
  }
  if (ids.some((id) => !server.receipts.has(id))) {
    server.accounts = accounts;
    server.categories = categories;
    server.transactions = transactions;
    server.recurring = recurring;
    server.budgets = budgets;
    server.imports = imports;
    server.importIds = importIds;
    settingsAfterChanges(server);
  }
  ids.forEach((id, i) => server.receipts.set(id, prints[i]));
  return null;
}

/**
 * As the real server does with the same changes: an archived default account goes back
 * to the last one used, and a month on payday goes back to its day once its pay stops or
 * is no longer monthly
 */
function settingsAfterChanges(server: FakeServer) {
  const settings = server.me.settings;
  const account = server.accounts.find((a) => a.id === settings.defaultAccountId);
  if (account?.archived) settings.defaultAccountId = null;
  const pay = server.recurring.find((r) => r.id === settings.monthStartPayId);
  if (settings.monthStartMode === 'payday' && (pay?.archived || pay?.schedule !== 'monthly')) {
    settings.monthStartMode = 'date';
  }
}

/**
 * Settings checked as the real server checks them: each on its own, then the account and
 * pay they name among the person's own; the changes, or the refusal
 */
function readSettingsPatch(server: FakeServer, raw: unknown): Partial<Settings> | [number, string] {
  const changes = readSettingChanges(raw);
  if ('error' in changes) return [400, changes.error];
  if (changes.otherCurrencies != null) {
    const why = whyNotOtherCurrencies(
      changes.otherCurrencies,
      changes.currency ?? server.me.settings.currency,
    );
    if (why != null) return [400, why];
  }
  if (changes.defaultAccountId != null) {
    const account = server.accounts.find((a) => a.id === changes.defaultAccountId);
    if (account == null) return [404, 'Account not found'];
    if (account.archived) return [400, 'That account is archived'];
  }
  const saved = server.me.settings;
  const mode = changes.monthStartMode ?? saved.monthStartMode;
  const payId =
    changes.monthStartPayId !== undefined ? changes.monthStartPayId : saved.monthStartPayId;
  if (mode === 'payday' && payId == null) return [400, 'Pick the pay the month starts on'];
  if (payId != null && (changes.monthStartPayId != null || mode === 'payday')) {
    const pay = server.recurring.find((r) => r.id === payId);
    if (pay == null) return [404, 'Repeating item not found'];
    if (pay.kind !== 'income') return [400, 'The month can start only on income'];
    if (pay.schedule !== 'monthly') return [400, 'The month can start only on a monthly pay'];
    if (pay.archived) return [400, 'That pay no longer repeats'];
  }
  return changes;
}

/**
 * One category change, made to `categories` as the real server checks and saves it, or
 * the refusal's status and explanation
 */
function saveCategoryChange(
  categories: Category[],
  change: Extract<LedgerChange, { op: 'addCategory' | 'updateCategory' | 'archiveCategory' }>,
): [number, string] | null {
  const nameError = `Give the category a name of up to ${MAX_CATEGORY_NAME} characters`;
  const find = (id: unknown) => categories.find((c) => c.id === id);
  if (change.op === 'addCategory') {
    const { id, name, kind, parentId } = change.category;
    if (!isRowId(id)) return [400, 'Invalid category id'];
    if (find(id) != null) return [409, 'That category already exists'];
    const checked = readCategoryName(name);
    if (checked == null) return [400, nameError];
    if (!isCategoryKind(kind)) return [400, 'Unknown kind of category'];
    if (parentId != null && find(parentId) == null) return [404, 'Category not found'];
    const reason = whyNotUnder(categories, { id, kind }, parentId);
    if (reason != null) return [409, reason];
    if (categories.length >= MAX_CATEGORIES) {
      return [409, `You can have up to ${MAX_CATEGORIES} categories, archived ones included`];
    }
    const position = nextPosition(siblingsOf(categories, kind, parentId));
    categories.push({ id, name: checked, kind, parentId, position, archived: false });
    return null;
  }
  const category = find(change.id);
  if (category == null) return [404, 'Category not found'];
  if (change.op === 'archiveCategory') {
    if (typeof change.archived !== 'boolean') return [400, 'Say whether it is archived'];
    category.archived = change.archived;
    return null;
  }
  if (change.name === undefined && change.parentId === undefined && change.position == null) {
    return [400, 'Nothing to change'];
  }
  if (change.name !== undefined) {
    const checked = readCategoryName(change.name);
    if (checked == null) return [400, nameError];
    category.name = checked;
  }
  if (change.parentId !== undefined && change.parentId !== category.parentId) {
    if (change.parentId != null && find(change.parentId) == null) {
      return [404, 'Category not found'];
    }
    const reason = whyNotUnder(categories, category, change.parentId);
    if (reason != null) return [409, reason];
    category.position = nextPosition(siblingsOf(categories, category.kind, change.parentId));
    category.parentId = change.parentId;
  }
  if (change.position != null) {
    if (!Number.isSafeInteger(change.position) || change.position < 0) {
      return [400, 'Give a place from 0'];
    }
    const siblings = siblingsOf(categories, category.kind, category.parentId);
    const order = reorder(siblings, category.id, change.position);
    for (const sibling of siblings) sibling.position = order.indexOf(sibling.id);
  }
  return null;
}

/**
 * One transaction change, made to `transactions` as the real server checks and saves it,
 * or the refusal's status and explanation
 */
function saveTransactionChange(
  accounts: FakeAccount[],
  categories: Category[],
  transactions: Transaction[],
  change: Extract<
    LedgerChange,
    { op: 'addTransaction' | 'updateTransaction' | 'removeTransaction' }
  >,
  recurring: Recurring[] = [],
): [number, string] | null {
  const at = transactions.findIndex(
    (t) => t.id === (change.op === 'addTransaction' ? change.transaction.id : change.id),
  );
  if (change.op === 'removeTransaction') {
    if (at < 0) return [404, 'Transaction not found'];
    transactions.splice(at, 1);
    return null;
  }
  if (change.op === 'addTransaction' && at >= 0) return [409, 'That transaction already exists'];
  if (change.op === 'updateTransaction' && at < 0) return [404, 'Transaction not found'];
  const {
    op: _op,
    toCheck,
    ...given
  } = change.op === 'addTransaction'
    ? { op: '', toCheck: undefined, ...change.transaction }
    : change;
  if (Object.keys(given).length === 1 && toCheck === undefined) return [400, 'Nothing to change'];
  // What it was typed as is the server's to keep, never sent
  if ('original' in given) return [400, 'Unknown field original'];
  if (toCheck !== undefined && toCheck !== false) {
    return [400, 'An amount is checked, never unchecked'];
  }
  const before = at >= 0 ? transactions[at] : null;
  const next = {
    // Spending and income go nowhere else, whether or not it's said
    toAccountId: null,
    ...before,
    ...given,
    createdAt: before?.createdAt ?? Date.now(),
  } as Transaction;
  // Confirmed, or given what the bill came to: nothing left to check
  if (before?.scheduled != null && (toCheck === false || 'amountCents' in given)) {
    next.scheduled = { ...before.scheduled, toCheck: false };
  }
  // Brought back from Scheduled: only for one of the person's own items
  if (before == null && next.scheduled != null) {
    if (!recurring.some((r) => r.id === next.scheduled!.recurringId)) {
      return [404, 'Repeating item not found'];
    }
  }
  if (!isRowId(next.id)) return [400, 'Invalid transaction id'];
  if ('time' in given && given.time !== null && !isTimeOfDay(given.time)) {
    return [400, 'Invalid time'];
  }
  if (!isTransactionKind(next.kind)) return [400, 'Unknown kind of transaction'];
  const usable = (id: string) => {
    const account = accounts.find((a) => a.id === id);
    if (account == null) return [404, 'Account not found'] as [number, string];
    const reason = whyNotOnAccount(account);
    return reason == null ? null : ([409, reason] as [number, string]);
  };
  if (before == null || 'accountId' in given) {
    const refusal = usable(next.accountId);
    if (refusal != null) return refusal;
  }
  if (before == null || 'kind' in given || 'accountId' in given || 'toAccountId' in given) {
    if (next.kind !== 'transfer') {
      if (next.toAccountId != null) return [400, 'Only a transfer goes to another account'];
    } else {
      if (next.toAccountId == null) return [400, 'Pick the account it goes to'];
      if (before == null || 'toAccountId' in given) {
        const refusal = usable(next.toAccountId);
        if (refusal != null) return refusal;
      }
      const reason = whyNotBetween(next.accountId, next.toAccountId);
      if (reason != null) return [400, reason];
    }
  }
  // Every account it's newly on needs room for it, transactions on either side counted
  const sides = (t: Transaction | null) => [t?.accountId, t?.toAccountId].filter((a) => a != null);
  for (const id of sides(next).filter((a) => !sides(before).includes(a))) {
    const held = transactions.filter(
      (t) => t.kind !== 'adjustment' && isOnAccount(t, id) && t.id !== next.id,
    );
    if (held.length >= MAX_TRANSACTIONS_PER_ACCOUNT) {
      return [
        409,
        `An account can hold up to ${MAX_TRANSACTIONS_PER_ACCOUNT.toLocaleString('en')} transactions`,
      ];
    }
  }
  if (before == null || 'kind' in given || 'categoryId' in given) {
    if (next.kind === 'transfer') {
      if (next.categoryId != null) return [400, 'A transfer has no category'];
    } else {
      if (next.categoryId == null) return [400, 'Pick a category'];
      const category = categories.find((c) => c.id === next.categoryId);
      if (category == null) return [404, 'Category not found'];
      const reason = whyNotInCategory(category, next.kind);
      if (reason != null) return [409, reason];
    }
  }
  if (!fitsTransactionCents(next.amountCents)) {
    return [400, `An amount is more than 0 and up to ${MAX_TRANSACTION.toLocaleString('en')}`];
  }
  if (!isEntryDay(next.date)) return [400, 'Give a day from 2000 up to a year from today'];
  const payee = readOptionalText(next.payee, MAX_PAYEE);
  if (payee === undefined) return [400, `A payee can be up to ${MAX_PAYEE} characters`];
  const note = readOptionalText(next.note, MAX_NOTE);
  if (note === undefined) return [400, `A note can be up to ${MAX_NOTE} characters`];
  const saved = { ...next, payee, note };
  if (before == null) transactions.push(saved);
  else transactions[at] = saved;
  return null;
}

/** Why a budget can't be set as the real server checks it, or null when it can */
function checkBudget(
  categories: Category[],
  change: Extract<LedgerChange, { op: 'setBudget' }>,
  monthStart: number,
  budgetTimeZone?: string | null,
): [number, string] | null {
  const allowed = ['op', 'categoryId', 'fromMonth', 'amountCents', 'carryOver', 'period'];
  const extra = Object.keys(change).find((k) => !allowed.includes(k));
  if (extra != null) return [400, `Unknown field ${extra}`];
  const category = categories.find((c) => c.id === change.categoryId);
  if (category == null && change.categoryId !== OVERALL_BUDGET_ID)
    return [404, 'Category not found'];
  const reason = category == null ? null : whyNoBudget(category);
  if (reason != null) return [409, reason];
  if (!isBudgetMonth(change.fromMonth, Date.now(), monthStart, budgetTimeZone)) {
    return [400, 'Give a month from 2000 up to this one'];
  }
  if (change.amountCents !== null && !fitsBudgetCents(change.amountCents)) {
    return [400, BUDGET_RANGE];
  }
  if (typeof change.carryOver !== 'boolean') return [400, 'Say whether it carries over'];
  if (
    change.period !== undefined &&
    change.period !== 'one_month' &&
    change.period !== 'every_month'
  )
    return [400, 'Choose an ongoing budget or a one-month budget'];
  if (change.period === 'one_month' && change.carryOver)
    return [400, 'A one-month budget cannot carry over'];
  if (change.amountCents !== null && category?.archived) {
    return [409, `${category.name} is archived`];
  }
  return null;
}

/**
 * A change to many transactions, made to `transactions` as the real server checks and
 * saves it (all of them or none), or the refusal's status and explanation
 */
function saveBulkChange(
  categories: Category[],
  transactions: Transaction[],
  change: Extract<LedgerChange, { op: 'recategoriseTransactions' | 'removeTransactions' }>,
): [number, string] | null {
  const allowed = change.op === 'removeTransactions' ? ['op', 'ids'] : ['op', 'ids', 'categoryId'];
  const extra = Object.keys(change).find((k) => !allowed.includes(k));
  if (extra != null) return [400, `Unknown field ${extra}`];
  const { ids } = change as { ids: unknown };
  if (!Array.isArray(ids)) return [400, 'Name the transactions as a list of ids'];
  if (ids.length === 0) return [400, 'Name at least one transaction'];
  if (ids.length > MAX_BULK_TRANSACTIONS) {
    return [400, `Change up to ${MAX_BULK_TRANSACTIONS} transactions at once`];
  }
  if (new Set(ids).size !== ids.length) return [400, 'Name each transaction once'];
  const named = ids.map((id) => transactions.find((t) => t.id === id));
  if (named.some((t) => t == null)) return [404, 'Transaction not found'];
  if (change.op === 'removeTransactions') {
    for (const t of named) transactions.splice(transactions.indexOf(t!), 1);
    return null;
  }
  const category = categories.find((c) => c.id === change.categoryId);
  if (category == null) return [404, 'Category not found'];
  for (const t of named) {
    if (t!.kind === 'transfer') return [400, 'A transfer has no category'];
    const reason = whyNotInCategory(category, t!.kind);
    if (reason != null) return [409, reason];
  }
  for (const t of named) t!.categoryId = category.id;
  return null;
}

/**
 * A change to a repeating item, made to `recurring` (and, logging one, to `transactions`) as
 * the real server checks and saves it, or the refusal's status and explanation
 */
function saveRecurringChange(
  accounts: FakeAccount[],
  categories: Category[],
  transactions: Transaction[],
  recurring: Recurring[],
  change: Extract<
    LedgerChange,
    {
      op:
        | 'addRecurring'
        | 'updateRecurring'
        | 'archiveRecurring'
        | 'logRecurring'
        | 'skipRecurring';
    }
  >,
  today: string,
): [number, string] | null {
  const varies = (v: unknown) => v === undefined || typeof v === 'boolean';
  const amountError = `An amount is more than 0 and up to ${MAX_TRANSACTION.toLocaleString('en')}`;
  /** What it would record, checked as a transaction would be */
  const checkAsTransaction = (
    r: Omit<Recurring, 'startDate' | 'nextDue' | 'archived' | 'schedule' | 'day'>,
  ) => {
    const { amountVaries: _varies, askFirst: _ask, ...fields } = r;
    return saveTransactionChange(accounts, categories, [], {
      op: 'addTransaction',
      transaction: { ...fields, note: null, date: rateDay(Date.now()) },
    });
  };
  if (change.op === 'addRecurring') {
    const r = change.recurring;
    if (!isRowId(r.id)) return [400, 'Invalid repeating item id'];
    if (recurring.some((found) => found.id === r.id)) {
      return [409, 'That repeating item already exists'];
    }
    if (!varies(r.amountVaries)) return [400, 'Say whether the amount changes'];
    const refusal = checkAsTransaction(r);
    if (refusal != null) return refusal;
    if (!isSchedule(r.schedule)) return [400, 'Repeat monthly or weekly'];
    if (!isScheduleDay(r.schedule, r.day)) return [400, scheduleDayRange(r.schedule)];
    if (!isEntryDay(r.startDate)) return [400, 'Give a day from 2000 up to a year from today'];
    if (recurring.length >= MAX_RECURRING) {
      return [409, `You can have up to ${MAX_RECURRING} repeating items, stopped ones included`];
    }
    // Given, it's checked as a moved one is, and never against today; else worked out
    const given = 'nextDue' in r;
    if (given && !isNextDue(r.schedule, r.day, r.nextDue)) {
      return [400, 'Next due has to fall on its schedule'];
    }
    if (given && r.nextDue! > latestDue()) return [400, 'Next due has to be within a year'];
    const payee = readOptionalText(r.payee, MAX_PAYEE) ?? null;
    const nextDue = given ? r.nextDue! : nextAfter(r.schedule, r.day, r.startDate);
    recurring.push({
      ...r,
      payee,
      nextDue,
      archived: false,
      amountVaries: r.amountVaries ?? false,
      // Its day passed by the time it's saved: it asks first (D19)
      askFirst: nextDue <= today,
    });
    return null;
  }
  const saved = recurring.find((r) => r.id === change.id);
  if (saved == null) return [404, 'Repeating item not found'];
  if (change.op === 'archiveRecurring') {
    if (typeof change.archived !== 'boolean') return [400, 'Say whether it is archived'];
    saved.archived = change.archived;
    // Brought back with its day passed: it asks first
    if (!change.archived && saved.nextDue <= today) saved.askFirst = true;
    return null;
  }
  if (change.op === 'updateRecurring') {
    const { op: _op, id: _id, ...fields } = change;
    if ('kind' in fields) return [400, "A kind can't be changed"];
    if (Object.keys(fields).length === 0) return [400, 'Nothing to change'];
    if (!varies(fields.amountVaries)) return [400, 'Say whether the amount changes'];
    const next = { ...saved, ...fields };
    if (!fitsTransactionCents(next.amountCents)) return [400, amountError];
    const refusal = checkAsTransaction(next);
    if (refusal != null) return refusal;
    if (!isSchedule(next.schedule)) return [400, 'Repeat monthly or weekly'];
    if (!isScheduleDay(next.schedule, next.day)) return [400, scheduleDayRange(next.schedule)];
    if (('schedule' in fields || 'day' in fields) && !('nextDue' in fields)) {
      return [400, 'Say when it is next due'];
    }
    if (!isNextDue(next.schedule, next.day, next.nextDue)) {
      return [400, 'Next due has to fall on its schedule'];
    }
    if (next.nextDue > latestDue()) return [400, 'Next due has to be within a year'];
    Object.assign(saved, next, { payee: readOptionalText(next.payee, MAX_PAYEE) ?? null });
    // Moved back to a day passed (Undo of Log it or Skip): it asks again
    if ('nextDue' in fields) saved.askFirst = next.nextDue <= today;
    return null;
  }
  if (saved.archived) return [409, 'That no longer repeats'];
  const account = accounts.find((a) => a.id === saved.accountId);
  if (account?.archived) return [409, `${account.name} is archived`];
  if (change.due !== saved.nextDue) return [409, 'That was logged or skipped already'];
  if (change.op === 'logRecurring') {
    if (change.transaction.date !== change.due) {
      return [400, 'A repeating item is logged on the day it was due'];
    }
    // From Scheduled, this occurrence's; Log it is the person's own doing, nothing to check
    const refusal = saveTransactionChange(
      accounts,
      categories,
      transactions,
      {
        op: 'addTransaction',
        transaction: {
          ...change.transaction,
          scheduled: { recurringId: saved.id, due: change.due, toCheck: false },
        },
      },
      recurring,
    );
    if (refusal != null) return refusal;
  }
  saved.nextDue = nextAfter(saved.schedule, saved.day, saved.nextDue);
  // Logged or skipped past today, it stops asking first
  if (saved.nextDue > today) saved.askFirst = false;
  return null;
}

/** Whether `nextDue` is a calendar day from 2000 on the schedule, as the real server checks */
const isNextDue = (schedule: Recurring['schedule'], day: number, nextDue: unknown) =>
  isCalendarDay(nextDue) && nextDue >= '2000-01-01' && fallsOn(schedule, day, nextDue);

const deviceTimeZone = () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return isTimeZone(zone) ? zone : null;
};

/** An amount typed in another currency past MAX_TYPED_CENTS, refused as the real one does */
class TypedTooLarge extends Error {
  constructor(currency: string) {
    super(`An amount typed in ${currency} can be up to ${MAX_AMOUNT.toLocaleString('en')}`);
  }
}

/**
 * Changes typed in a home currency the person has since left, with their amounts converted
 * into the home currency at their rate, as the real one does (worker/currency/typed-in.ts):
 * an entry's on its day, anything else today's. Names the currency when a rate can't be had.
 */
function typedInHome(
  server: FakeServer,
  body: Partial<ChangesBody>,
): { body: Partial<ChangesBody>; originals: Map<string, Original | null> } | { missing: string } {
  const { changes, currencies } = body;
  // What each entry saved was typed as: null for one whose amount was typed in the home
  // currency, which lets go of what it was before
  const originals = new Map<string, Original | null>();
  if (!Array.isArray(changes)) return { body, originals };
  const home = server.me.settings.currency;
  const converted: LedgerChange[] = [];
  for (const [i, change] of changes.entries()) {
    const from = Array.isArray(currencies) ? currencies[i] : null;
    if (from == null || from === home) {
      if (change.op === 'updateTransaction' && change.amountCents != null) {
        originals.set(change.id, null);
      }
      converted.push(change);
      continue;
    }
    const at = (day?: string) => (day == null ? undefined : Date.parse(`${day}T12:00:00Z`));
    let used: Omit<Original, 'currency' | 'cents'> | null = null;
    const convert = (cents: number, day?: string) => {
      if (Math.abs(cents) > MAX_TYPED_CENTS) throw new TypedTooLarge(from);
      const found = rateOn(server, from, home, at(day));
      if (found == null) return null;
      used = {
        rate: found.rate,
        source: found.source,
        at: found.at,
        ...(found.day != null && { day: found.day }),
      };
      const out = cents < 0 ? -convertCents(-cents, found.rate) : convertCents(cents, found.rate);
      return cents > 0 ? Math.max(1, out) : out;
    };
    const typed = (id: string, cents: number) => {
      if (used != null) originals.set(id, { currency: from, cents, ...used });
    };
    let next: LedgerChange | null = change;
    if (change.op === 'addTransaction' || change.op === 'logRecurring') {
      const cents = convert(change.transaction.amountCents, change.transaction.date);
      typed(change.transaction.id, change.transaction.amountCents);
      next =
        cents == null
          ? null
          : { ...change, transaction: { ...change.transaction, amountCents: cents } };
    } else if (change.op === 'updateTransaction' && change.amountCents != null) {
      const day = change.date ?? server.transactions.find((t) => t.id === change.id)?.date;
      const cents = convert(change.amountCents, day);
      typed(change.id, change.amountCents);
      next = cents == null ? null : { ...change, amountCents: cents };
    } else if (change.op === 'addAccount') {
      const cents = convert(change.account.openingCents);
      next =
        cents == null ? null : { ...change, account: { ...change.account, openingCents: cents } };
    } else if (
      (change.op === 'updateAccount' && change.openingCents != null) ||
      ((change.op === 'setBudget' || change.op === 'updateRecurring') && change.amountCents != null)
    ) {
      const field = change.op === 'updateAccount' ? 'openingCents' : 'amountCents';
      const cents = convert((change as unknown as Record<string, number>)[field]);
      next = cents == null ? null : { ...change, [field]: cents };
    } else if (change.op === 'addRecurring') {
      const cents = convert(change.recurring.amountCents);
      next =
        cents == null
          ? null
          : { ...change, recurring: { ...change.recurring, amountCents: cents } };
    }
    if (next == null) return { missing: from };
    converted.push(next);
  }
  return { body: { ...body, changes: converted }, originals };
}

/**
 * Finishes the conversion under way, as the real one's last step does: every amount at its
 * rate (an entry's on its day, the rest today's; 1 without one), the accounts in the new
 * currency, and writes no longer wait
 */
export function finishConversion(server: FakeServer) {
  const conversion = server.me.conversion;
  if (conversion == null || conversion.refused != null) throw new Error('Nothing converting');
  const { from, to } = conversion;
  const rate = (day?: string) =>
    rateOn(server, from, to, day == null ? undefined : Date.parse(`${day}T12:00:00Z`))?.rate ?? 1;
  const up = (cents: number, r: number) => Math.max(1, convertCents(cents, r));
  for (const t of server.transactions) t.amountCents = up(t.amountCents, rate(t.date));
  for (const a of server.accounts) {
    const r = rate();
    a.openingCents =
      a.openingCents < 0 ? -convertCents(-a.openingCents, r) : convertCents(a.openingCents, r);
    a.currency = to;
  }
  for (const r of server.recurring) r.amountCents = up(r.amountCents, rate());
  for (const b of server.budgets)
    if (b.amountCents != null) b.amountCents = up(b.amountCents, rate());
  // The new main currency is no longer one of the others, as the real swap does
  const others = server.me.settings.otherCurrencies.filter((c) => c !== to);
  server.me = {
    ...server.me,
    settings: { ...server.me.settings, otherCurrencies: others },
    conversion: null,
  };
}

/** A fresh server with the signed-in account */
export function fakeServer(): FakeServer {
  return {
    health: 'up',
    // With this device's time zone saved, so the app has none to send at start
    me: {
      email: EMAIL,
      displayName: 'Ryan',
      settings: { ...DEFAULT_SETTINGS, timeZone: deviceTimeZone() },
      conversion: null,
      picture: null,
      googlePicture: false,
    },
    rates: new Map(),
    accounts: [],
    transactions: [],
    categories: [],
    recurring: [],
    budgets: [],
    imports: [],
    importIds: new Map(),
    receipts: new Map(),
    failNext: {},
    uploads: [],
    loseNext: {},
    pathsDown: new Set(),
    held: [],
    // Shaped as a key is: a P-256 point, base64url
    pushKey: `B${'Q'.repeat(86)}`,
    pushSubscriptions: [],
  };
}

/**
 * The offline notice at each screen size, which names the device by its width as the
 * layout does: a phone under 768px, a computer from 1024px, and in between a device
 */
export const OFFLINE_NOTICE = {
  phone: 'Offline. Your changes are kept on this phone.',
  tablet: 'Offline. Your changes are kept on this device.',
  desktop: 'Offline. Your changes are kept on this computer.',
} as const;

/**
 * The button that opens a new entry: Add in the tab bar on phones and tablets, New entry
 * in the sidebar on computers
 */
export const addButton = () =>
  screen.findByRole('button', { name: onComputer() ? 'New entry' : 'Add' });

/** Queries scoped to one element, as `within` gives them */
export type Within = BoundFunctions<typeof queries>;

/** Add's form, once it's open: full screen on phones and tablets, a dialog on computers */
export const addForm = async () =>
  within(await screen.findByRole('form', { name: 'Add a transaction' }));

const KEY_NAMES: Record<string, string> = {
  '.': 'Decimal point',
  '+': 'Plus',
  '-': 'Minus',
  '*': 'Times',
  '=': 'Work it out',
};

/**
 * Types an amount or a sum ("8", "12.5+3") into Add: on its keypad on phones and tablets,
 * in its Amount field on computers
 */
export async function typeAmount(form: Within, text: string) {
  const user = userEvent.setup();
  const keypad = form.queryByRole('group', { name: 'Keypad' });
  if (keypad == null) {
    await user.type(form.getByRole('textbox', { name: 'Amount' }), text);
    return;
  }
  for (const c of text) {
    await user.click(within(keypad).getByRole('button', { name: KEY_NAMES[c] ?? c }));
  }
}

/** Add's Save button, whatever it says ("Save RM 8.00", "Move RM 8.00", "Type an amount") */
export const addSaveButton = (form: Within) =>
  form.getByRole('button', {
    name: /^(Save( |$)|Move |Type an amount|The total is below zero|Up to |Pick a day from 2000)/,
  });

/**
 * Adds an entry with Add: opens it, lets `choose` pick what's wanted (which way, the
 * account, the category), types `amount` and saves; returns once Add has closed
 */
export async function addEntry(amount: string, choose?: (form: Within) => Promise<void>) {
  const user = userEvent.setup();
  await user.click(await addButton());
  const form = await addForm();
  await choose?.(form);
  await typeAmount(form, amount);
  await user.click(addSaveButton(form));
  await waitFor(() => expect(screen.queryByRole('form', { name: 'Add a transaction' })).toBeNull());
}

// Add's payee, note, day and Repeat at any size: on a phone the note is typed in the card
// and the others are rows that open their own sheets; on tablets and computers the payee
// is typed in the card and the others open under Today, Repeat and Note.

/** A phone's row for one of Date, Repeat or Payee, if this is a phone's Add */
const phoneRow = (form: Within, name: 'Date' | 'Repeat') =>
  form.queryByRole('button', { name: new RegExp(`^${name} `) });

/** A phone's sheet for Date, Repeat or Payee, as it's open now; a computer's Payee panel */
const phoneSheet = (name: 'Date' | 'Repeat' | 'Payee') =>
  within(screen.getByRole('dialog', { name }));

/** Add's Payee: a phone's cell ("Payee Optional"), or a tablet's or computer's button */
const payeeButton = (form: Within) => form.getByRole('button', { name: /^Payee( |$)/ });

/** Types into Add's payee, in the picker Payee opens, taken back to the entry with Enter */
export async function typePayee(form: Within, text: string) {
  const user = userEvent.setup();
  await user.click(payeeButton(form));
  await user.type(phoneSheet('Payee').getByRole('textbox', { name: 'Payee' }), `${text}{Enter}`);
}

/** Add's payee as its Payee button says it ('' for none) */
export function payeeShown(form: Within): string {
  const shown = payeeButton(form)
    .getAttribute('aria-label')!
    .replace(/^Payee ?/, '');
  return shown === 'Optional' ? '' : shown;
}

/** Types into Add's note, in the card under From and For */
export async function typeNote(form: Within, text: string) {
  await userEvent.setup().type(form.getByRole('textbox', { name: 'Note' }), text);
}

/** The day's button on tablets and computers: Today, Yesterday, a day, or Day for none */
const dayButton = (form: Within) =>
  form.getByRole('button', {
    name: /^(Today|Yesterday|Day|[A-Z][a-z]{2}, [^,]+)(, \d{1,2}:\d{2} [AP]M)?$/,
  });

/** Opens Add's day (a phone's Date sheet, or the field under Today) and gives its field */
export async function openDay(form: Within): Promise<HTMLInputElement> {
  const user = userEvent.setup();
  const row = phoneRow(form, 'Date');
  if (row != null) {
    await user.click(row);
    return phoneSheet('Date').getByLabelText<HTMLInputElement>('Date');
  }
  const shown = form.queryByLabelText<HTMLInputElement>('Date');
  if (shown != null) return shown;
  await user.click(dayButton(form));
  return screen.findByLabelText<HTMLInputElement>('Date');
}

/** Picks Add's day as typed (2026-08-17), and goes back to the entry from a phone's sheet */
export async function pickDay(form: Within, day: string) {
  const user = userEvent.setup();
  const field = await openDay(form);
  await user.clear(field);
  await user.type(field, day);
  await closeDay();
}

/** Goes back to the entry from a phone's Date sheet; elsewhere the day stays open under Today */
export async function closeDay() {
  const sheet = screen.queryByRole('dialog', { name: 'Date' });
  if (sheet == null) return;
  await userEvent.setup().click(within(sheet).getByRole('button', { name: 'Entry' }));
}

/** The day as Add shows it: "Today", "Yesterday", "Mon, 17 Aug" ("Pick a day" on a phone) */
export function dayShown(form: Within): string {
  const row = phoneRow(form, 'Date');
  if (row != null) return row.getAttribute('aria-label')!.slice('Date '.length);
  return dayButton(form).textContent ?? '';
}

/** Sets Add's Repeat: on a phone's sheet, or the choices under Repeat */
export async function pickRepeat(form: Within, choice: 'Never' | 'Monthly' | 'Weekly') {
  const user = userEvent.setup();
  const row = phoneRow(form, 'Repeat');
  if (row != null) {
    await user.click(row);
    await user.click(phoneSheet('Repeat').getByRole('radio', { name: choice }));
    return;
  }
  await user.click(form.getByRole('button', { name: /^(Repeat|Monthly|Weekly)$/ }));
  await user.click(
    await screen.findByRole('radio', { name: choice === 'Never' ? "Doesn't repeat" : choice }),
  );
}

/** Add's Repeat as it shows: Never, Monthly or Weekly */
export function repeatShown(form: Within): string {
  const row = phoneRow(form, 'Repeat');
  if (row != null) return row.getAttribute('aria-label')!.slice('Repeat '.length);
  const shown = form.getByRole('button', { name: /^(Repeat|Monthly|Weekly)$/ }).textContent;
  return shown === 'Repeat' ? 'Never' : shown ?? '';
}

/** A top-level category on the left of a phone's For sheet, which shows what it holds */
const parentTab = (name: string) => screen.queryByRole('tab', { name });

/**
 * Picks a category from For's list by its full name ("Food › Coffee"): straight from the list
 * on tablets and computers (or a phone's recent row), on a phone through its category on the
 * left, then its row on the right; the category itself is picked by tapping it on the left,
 * again if the first tap showed what it holds
 */
export async function pickCategory(fullName: string) {
  const user = userEvent.setup();
  const [parent, child] = fullName.split(' › ');
  await waitFor(() =>
    expect(
      screen.queryAllByRole('button', { name: fullName }).length > 0 || parentTab(parent) != null,
    ).toBe(true),
  );
  const listed = screen.queryAllByRole('button', { name: fullName });
  if (listed.length > 0) {
    await user.click(listed[0]);
    return;
  }
  const panel = () => screen.queryByRole('tabpanel', { name: parent });
  if (child == null || panel() == null) await user.click(parentTab(parent)!);
  if (child != null) {
    await user.click(
      within(screen.getByRole('tabpanel', { name: parent })).getByRole('button', { name: child }),
    );
  } else if (parentTab(parent) != null) {
    await user.click(parentTab(parent)!);
  }
}

/** The button that opens a new entry, if it's there now */
export const queryAddButton = () =>
  screen.queryByRole('button', { name: onComputer() ? 'New entry' : 'Add' });

/**
 * Goes to one of the places (Activity, Overview, Plan, Me) in the tab bar or sidebar;
 * Accounts is a section of Me, opened from there
 */
export async function goToPlace(name: 'Activity' | 'Overview' | 'Plan' | 'Me' | 'Accounts') {
  const places = await screen.findByRole('navigation', { name: 'Main' });
  const user = userEvent.setup();
  if (name !== 'Accounts') {
    await user.click(within(places).getByRole('link', { name }));
    return;
  }
  await user.click(within(places).getByRole('link', { name: 'Me' }));
  // A phone's index links to it; a computer's sections are down the left
  const section = await screen.findByRole('link', { name: /^Accounts/ });
  await user.click(section);
  await screen.findByRole('heading', { name: 'Accounts', level: 1 });
}

/** Opens Me (Settings): its place in the tab bar or sidebar, or the first run's initial */
export async function openSettings() {
  const user = userEvent.setup();
  // The places, once the accounts are in; the first run's initial before there are any
  const way = await waitFor(() => {
    const places = screen.queryByRole('navigation', { name: 'Main' });
    const initial = screen.queryByRole('link', { name: 'You and settings' });
    if (places == null && initial == null) throw new Error('No way to Me yet');
    return places != null ? 'places' : 'initial';
  });
  if (way === 'places') await goToPlace('Me');
  else await user.click(screen.getByRole('link', { name: 'You and settings' }));
  // A phone's index, or a computer's Settings open on My account: both search settings
  await screen.findByRole('searchbox', { name: 'Search settings' });
}

/** Renders the app at `path`, talking to `server` */
export function renderApp(
  server: FakeServer,
  path = '/?overview',
  { size = 'desktop' }: { size?: typeof screenSize } = {},
) {
  screenSize = size;
  vi.stubGlobal('innerWidth', SIZES[size][0]);
  vi.stubGlobal('innerHeight', SIZES[size][1]);
  vi.stubGlobal('fetch', vi.fn(serve(server)));
  window.history.replaceState(null, '', path);
  return render(createElement(Root));
}

/**
 * Closes the app and opens it again at `path`, as reloading the page does: nothing the
 * page held in memory survives, only what the browser keeps (IndexedDB, localStorage)
 */
export async function reloadApp(
  server: FakeServer,
  path = '/?overview',
  options: { size?: typeof screenSize } = {},
) {
  cleanup();
  await settle();
  // Vitest's module reset keeps evaluated mocks. The new app supplies a fresh route graph.
  vi.doUnmock('../components/shell/lazy-pages');
  vi.resetModules();
  const page = await import('./app');
  // The page opened here is closed with the test, like the first
  onTestFinished(() => page.closeApp());
  return page.renderApp(server, path, options);
}

/** Lets what the app set going finish, and empties what it kept, for the next test */
export async function closeApp() {
  cleanup();
  // Back the app takes as it closes (to take off the step an open sheet or selecting kept in
  // the history) lands now, not on the next test's address; a second at most, should the
  // history have nowhere to go back to
  await Promise.race([backLanded(), new Promise((resolve) => setTimeout(resolve, 1000))]);
  // What the test set going finishes now, rather than landing in the next test as its data
  await settle();
  // Settings saves the app set going, kept on the device or on their way, finish too
  await profileSettled();
  queryClient.clear();
  // Messages still showing (an Undo) are kept outside the page; none is left for the next test
  clearToasts();
  // The device's cache, and whose it is, start empty for the next test
  await clearCache();
}

/**
 * A device subscribing for reminders, or letting go, as the real server answers: kept for
 * the account signed in, taken from whoever had it, at most MAX_PUSH_DEVICES each; a
 * server without its keys refuses with 503
 */
function pushSubscription(server: FakeServer, method: string, body: unknown) {
  const email = server.me.email;
  if (method === 'DELETE') {
    const endpoint = (body as { endpoint?: unknown } | null)?.endpoint;
    if (typeof endpoint !== 'string') return json({ error: 'Invalid subscription' }, 400);
    server.pushSubscriptions = server.pushSubscriptions.filter(
      (s) => !(s.email === email && s.endpoint === endpoint),
    );
    return json({ ok: true });
  }
  if (method !== 'PUT') return json({ error: 'Not found' }, 404);
  if (server.pushKey == null) {
    return json({ error: "Reminders aren't ready on the server yet." }, 503);
  }
  const read = readPushSubscription(body);
  if ('error' in read) return json({ error: read.error }, 400);
  const others = server.pushSubscriptions.filter((s) => s.endpoint !== read.endpoint);
  const mine = others.filter((s) => s.email === email);
  const dropped = mine.slice(0, Math.max(0, mine.length + 1 - MAX_PUSH_DEVICES));
  server.pushSubscriptions = [
    ...others.filter((s) => !dropped.includes(s)),
    { email, endpoint: read.endpoint, keys: read.keys },
  ];
  return json({ ok: true });
}

/** Where the stand-in browser's push subscription goes: a push service's address */
export const PUSH_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/this-device';

/**
 * The browser's notifications and push, as the app reaches them: whether it has them at all
 * (an iPhone has them only once the app is on its Home Screen), the permission it holds and
 * what it answers when asked, and its subscription. Read back what it was asked.
 */
export function stubPush({
  supported = true,
  iphone = false,
  permission = 'default',
  answer = 'granted',
  subscribed = false,
}: {
  supported?: boolean;
  iphone?: boolean;
  permission?: NotificationPermission;
  answer?: NotificationPermission;
  subscribed?: boolean;
} = {}) {
  const subscriptionOf = () => {
    const sub = {
      endpoint: PUSH_ENDPOINT,
      // A point's shape (65 bytes, uncompressed) and a 16-byte secret, as a browser's are
      toJSON: () => ({
        endpoint: PUSH_ENDPOINT,
        keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) },
      }),
      unsubscribe: () => {
        browser.subscription = null;
        return Promise.resolve(true);
      },
    };
    return sub;
  };
  const browser = {
    permission,
    /** How many times the person was asked */
    asked: 0,
    /** The server keys each subscription was made with */
    subscribedWith: [] as string[],
    subscription: null as ReturnType<typeof subscriptionOf> | null,
  };
  if (subscribed) browser.subscription = subscriptionOf();
  if (iphone) {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
    );
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
  }
  if (!supported) {
    vi.stubGlobal('Notification', undefined);
    vi.stubGlobal('PushManager', undefined);
    return browser;
  }
  vi.stubGlobal(
    'Notification',
    Object.assign(function Notification() {}, {
      get permission() {
        return browser.permission;
      },
      requestPermission: () => {
        browser.asked++;
        browser.permission = answer;
        return Promise.resolve(answer);
      },
    }),
  );
  vi.stubGlobal('PushManager', function PushManager() {});
  const registration = {
    pushManager: {
      getSubscription: () => Promise.resolve(browser.subscription),
      subscribe: ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => {
        if (browser.permission !== 'granted') {
          return Promise.reject(new DOMException('Not allowed', 'NotAllowedError'));
        }
        browser.subscribedWith.push(toBase64Url(applicationServerKey));
        browser.subscription = subscriptionOf();
        return Promise.resolve(browser.subscription);
      },
    },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      ready: Promise.resolve(registration),
      getRegistration: () => Promise.resolve(registration),
    },
  });
  onTestFinished(() => {
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  });
  return browser;
}

/** Call in a screen test's file: a browser to render into, emptied between tests */
export function setupAppTests() {
  beforeEach(() => {
    stubBrowser();
    // What the app tries again, it tries again straight away
    queryClient.setDefaultOptions({
      ...queryClient.getDefaultOptions(),
      queries: { ...queryClient.getDefaultOptions().queries, retryDelay: 0 },
    });
    localStorage.clear();
    sessionStorage.clear();
    // Online, whatever a test before went through: the query cache only hears the
    // connection come back while the app is open
    onlineManager.setOnline(true);
  });
  afterEach(async () => {
    await closeApp();
    vi.unstubAllGlobals();
  });
}

/**
 * Starts selecting on Activity: Select on a computer; on a phone or tablet, which start it
 * with a long press on a row, through the address the long press writes, nothing ticked
 */
export async function startSelecting() {
  const select = screen.queryByRole('button', { name: 'Select' });
  if (select != null) {
    await userEvent.setup().click(select);
    return;
  }
  const search = window.location.search === '' ? '?activity' : window.location.search;
  act(() => navigate(`${search}&select`, { replace: true }));
  await screen.findByRole('button', { name: 'Done' });
}

/** Waits until Activity has stopped selecting: its Done is gone */
export const selectingStopped = () =>
  waitFor(() => expect(screen.queryByRole('button', { name: 'Done' })).toBeNull());
