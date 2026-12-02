import { useEffect, useRef, useState } from 'react';
import { isRowId } from '@shared/api';
import { isMonth } from '@shared/ledger';
import { addMonths, thisMonth } from '../utils/date-input';

/**
 * The sections of Me (Settings), each at ?settings=<section>; the index is plain ?settings.
 * Accounts is at its own address, ?accounts, and each account at ?account=<id>.
 */
export const SETTINGS_SECTIONS = [
  'account',
  'accounts',
  'money',
  'adding',
  'look',
  'budgets',
  'categories',
  'data',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** The page that's open; each page the app gains adds its own view here */
export type Route =
  /** month: an earlier month Overview or Plan shows (2026-10); null for this month */
  | { view: 'overview'; month: string | null }
  /**
   * The app's first screen. query: the address's filters and month, Activity's to read
   * (components/activity/address.ts); select: a phone opens selecting, with no tab bar
   */
  | { view: 'activity'; query: string; select: boolean }
  /**
   * half: Budgets (?plan) or Scheduled (?plan=scheduled); category: the one open
   * (?plan&category=<id>), a page of its own on phones and tablets, beside the table on a
   * computer
   */
  | {
      view: 'plan';
      month: string | null;
      half: 'budgets' | 'scheduled';
      category: string | null;
    }
  /** Accounts and one account: sections of Me */
  | { view: 'accounts' }
  | { view: 'account'; id: string }
  /** Me. section: null for the index, and for a section that has no page yet */
  | { view: 'settings'; section: SettingsSection | null }
  | { view: 'import' };

/** Places that are always a tap away: the tab bar's and the sidebar's */
export type Place = 'activity' | 'overview' | 'plan' | 'me';

/** The place a page belongs to, marked as open in the tab bar and sidebar; null for none */
export function placeOf(route: Route): Place | null {
  if (route.view === 'settings' || route.view === 'accounts' || route.view === 'account') {
    return 'me';
  }
  if (route.view === 'import') return null;
  return route.view;
}

/**
 * A month named in the address (?month=2026-10); null for none. The person's month can be
 * named for the calendar month after this one (from the 16th on, shared/period.ts), so any
 * up to that one is read; the page shows this month for one that isn't earlier.
 */
function readMonth(params: URLSearchParams) {
  const month = params.get('month');
  return isMonth(month) && month <= addMonths(thisMonth(), 1) ? month : null;
}

const isSection = (value: string | null): value is SettingsSection =>
  (SETTINGS_SECTIONS as readonly (string | null)[]).includes(value);

/**
 * Older addresses, and what each became: ?search is Activity, ?categories a section of
 * Settings. The rest of the address is kept.
 */
const ALIASES: Record<string, [string, string]> = {
  search: ['activity', ''],
  categories: ['settings', 'categories'],
};

/** A query string as the app writes it: a part with no value is written bare (?activity) */
const writeSearch = (parts: [string, string][]) => {
  const text = parts
    .map(([k, v]) =>
      v === '' ? encodeURIComponent(k) : `${encodeURIComponent(k)}=${encodeURIComponent(v)}`,
    )
    .join('&');
  return text ? `?${text}` : '';
};

/** Puts what an older address became in its place, so Back never lands on it */
function replaceAlias() {
  const parts = [...new URLSearchParams(window.location.search)];
  if (!parts.some(([k]) => k in ALIASES)) return;
  const search = writeSearch(parts.map(([k, v]) => ALIASES[k] ?? [k, v]));
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}`);
}

// Any address that names no other page is Activity, the first screen. A page named first wins
// over the filters after it: ?activity&account=<id> is Activity, narrowed to that account.
function readRoute(): Route {
  replaceAlias();
  const params = new URLSearchParams(window.location.search);
  if (params.has('settings')) {
    const section = params.get('settings');
    // Accounts is a section of Me with an address of its own
    if (section === 'accounts') return { view: 'accounts' };
    return { view: 'settings', section: isSection(section) ? section : null };
  }
  if (params.has('import')) return { view: 'import' };
  if (params.has('activity')) {
    return { view: 'activity', query: params.toString(), select: params.has('select') };
  }
  if (params.has('plan')) {
    return {
      view: 'plan',
      month: readMonth(params),
      half: params.get('plan') === 'scheduled' ? 'scheduled' : 'budgets',
      category: readCategory(params.get('category')),
    };
  }
  if (params.has('overview')) return { view: 'overview', month: readMonth(params) };
  if (params.has('accounts')) return { view: 'accounts' };
  const account = params.get('account');
  if (account) return { view: 'account', id: account };
  // A month named alone (?month=2026-10) is how Overview's earlier months were addressed when
  // it was Home, the first screen; Activity names its own months after ?activity
  if (params.has('month') && [...params.keys()].length === 1) {
    return { view: 'overview', month: readMonth(params) };
  }
  // Activity reads its filters and month from the address itself
  // (components/activity/address.ts)
  return { view: 'activity', query: params.toString(), select: params.has('select') };
}

/**
 * What ?plan&category= names in place of a category for every expense, or all income, over
 * 12 months (Overview's "Expenses so far" and "Income" open them). A category's id is 16
 * hexadecimal digits, so neither can be one.
 */
export const ALL_EXPENSES = 'expenses';
export const ALL_INCOME = 'income';

export const isAll = (category: string): category is typeof ALL_EXPENSES | typeof ALL_INCOME =>
  category === ALL_EXPENSES || category === ALL_INCOME;

/** The category an address opens: all of them, or one by its id; any other text opens none */
const readCategory = (category: string | null) =>
  category != null && (isAll(category) || isRowId(category)) ? category : null;

/** Sent each time navigate() changes the address */
export const ROUTE_CHANGE = 'routechange';

/**
 * A page with changes not saved can stop the app moving off it: given the address asked
 * for and how to go there anyway, it answers true when it has taken over (to ask first)
 */
export type LeaveGuard = (search: string, go: () => void) => boolean;
let leaveGuard: LeaveGuard | null = null;

/** Sets the page's guard while it's drawn; null for none */
export function useLeaveGuard(guard: LeaveGuard | null) {
  const latest = useRef(guard);
  latest.current = guard;
  useEffect(() => {
    const mine: LeaveGuard = (search, go) => latest.current?.(search, go) ?? false;
    leaveGuard = mine;
    return () => {
      if (leaveGuard === mine) leaveGuard = null;
    };
  }, []);
}

/**
 * Set when the page about to show is one the person is coming back to (its place's tab,
 * Back, or going up to it): it opens where it was left, rather than at the top
 */
let comingBack = false;

/** Whether the page now showing was come back to; asked once per page shown */
export function takeComingBack() {
  const was = comingBack;
  comingBack = false;
  return was;
}

/**
 * Opens `search`. replace: in this page's place in the history; back: the page is one
 * being come back to, so it opens where it was left (a place's tab)
 */
export function navigate(search: string, { replace = false, force = false, back = false } = {}) {
  if (!force && leaveGuard?.(search, () => navigate(search, { replace, force: true, back }))) {
    return;
  }
  comingBack = back;
  const url = `${window.location.pathname}${search}`;
  // A page opened from another remembers which, so going "up" can be Back; each visit has
  // its own name, kept when a page takes its place
  const from = replace ? cameFrom() : window.location.search;
  // In this page's place, what else the history keeps for it stays: over an open sheet's
  // step, that step stays the sheet's (hooks/useBackDismiss.ts carries the address down)
  if (replace) {
    const state: unknown = window.history.state;
    const kept = typeof state === 'object' && state != null ? state : {};
    window.history.replaceState({ ...kept, from, visit: visitOf() ?? newVisit() }, '', url);
  } else window.history.pushState({ from, visit: newVisit() }, '', url);
  window.dispatchEvent(new Event(ROUTE_CHANGE));
}

/**
 * Goes "up" to `address`: Back when this page was opened from there, so the history
 * doesn't grow, else straight there in this page's place
 */
export function goUp(address: string) {
  if (cameFrom() === address) {
    window.history.back();
    return;
  }
  navigate(address, { replace: true, back: true });
}

/** A new name for a visit: a place in the browser's history */
const newVisit = () => Math.random().toString(36).slice(2, 10);

/**
 * The name of the visit showing (one place in the browser's history), naming it first if it
 * has none (the page the app opened on)
 */
export function nameVisit(): string {
  const named = visitOf();
  if (named != null) return named;
  const visit = newVisit();
  const state: unknown = window.history.state;
  const kept = typeof state === 'object' && state != null ? state : {};
  window.history.replaceState({ ...kept, visit }, '', window.location.href);
  return visit;
}

/** The name of the visit showing, or of the one `state` is from, if it has one */
export const visitOf = (state: unknown = window.history.state): string | null => {
  const visit =
    typeof state === 'object' && state != null ? (state as { visit?: unknown }).visit : null;
  return typeof visit === 'string' ? visit : null;
};

/** The address this page was opened from in the app, if it was */
const cameFrom = (): string | null => {
  const state: unknown = window.history.state;
  const from =
    typeof state === 'object' && state != null ? (state as { from?: unknown }).from : null;
  return typeof from === 'string' ? from : null;
};

// Pages are picked from the query string, as navigate() sets it
export function useRoute(): Route {
  const [route, setRoute] = useState(readRoute);

  useEffect(() => {
    const update = () => setRoute(readRoute());
    // Back and Forward come back to a page, which opens where it was left
    const traverse = () => {
      comingBack = true;
      update();
    };
    window.addEventListener('popstate', traverse);
    window.addEventListener(ROUTE_CHANGE, update);
    return () => {
      window.removeEventListener('popstate', traverse);
      window.removeEventListener(ROUTE_CHANGE, update);
    };
  }, []);

  return route;
}
