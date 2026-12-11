import { Button, Popover, TextInput } from '@mantine/core';
import { useCurrency } from '../../profile/ProfileContext';
import { useNetwork } from '@mantine/hooks';
import { CloudSlash } from '@phosphor-icons/react';
import { ActivityIcon, CloseIcon, KeyboardIcon, SearchIcon } from '../ui/icons';
import MonthBar from '../common/MonthBar';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import type { Account, Category, Transaction } from '@shared/api';
import { MAX_BULK_TRANSACTIONS } from '@shared/ledger';
import { MAX_SEARCH_TEXT } from '@shared/search';
import { periodMonthOf, shiftMonth } from '@shared/period';
import { useBackDismiss } from '../../hooks/useBackDismiss';
import { useIsDesktop, useIsWide } from '../../hooks/useBreakpoints';
import { navigate, useLeaveGuard } from '../../hooks/useRoute';
import { takeSearchFocus, useShortcuts } from '../../hooks/useShortcuts';
import { addAgain, change } from '../../ledger/ledger';
import { useMonthStart } from '../../ledger/month-start';
import { holdsFrom } from '../../ledger/history';
import {
  useAccounts,
  useCategories,
  useHistoryUnavailable,
  useSearch,
} from '../../ledger/useLedger';
import type { Found as Totals } from '../../ledger/search-totals';
import { clockText, dayHeading, monthHeading, toDateInput } from '../../utils/date-input';
import { useBottomBar } from '../../utils/bottom-bars';
import { categoryColour } from '../../utils/category-colour';
import { inField } from '../../utils/fields';
import { showRefusal } from '../../utils/notify';
import MainAmount from '../common/MainAmount';
import { amountWords, leavesOutText, typedAmount } from '../common/typed-amount';
import { categoryName } from '../common/category-name';
import { scheduledNote } from '../common/scheduled-note';
import { showUndo } from '../common/undo-toast';
import { useAddEntry } from '../shell/add-entry';
import Key from '../ui/Key';
import ResponsiveDialog from '../ui/ResponsiveDialog';
import Skeleton, { Loading } from '../ui/Skeleton';
import ChangeCategory from './ChangeCategory';
import DuplicateEntries from './DuplicateEntries';
import EntryEditor, { type EditorControl, type EditorTyped } from './EntryEditor';
import FilterChips from './Filters';
import NeedsYou from './NeedsYou';
import ScheduledSoon from './ScheduledSoon';
import {
  dayTotal,
  entriesText,
  foundLine,
  SIGNS,
  listAmount,
  noMatchLine,
  onDeviceLine,
  overallParts,
  pickedOf,
  pickedParts,
  pickedSaid,
  type Picked,
  rowText,
  shortDay,
} from './activity-text';
import type { Filters } from './address';
import {
  FIRST_MONTH,
  NO_FILTERS,
  THIS_MONTH,
  asMonth,
  dayRange,
  isDefaultKinds,
  readFilters,
  searchOf,
  searchesEveryMonth,
  shownMonth,
  writeFilters,
} from './address';
import { monthSwipe, type SwipePoint } from './month-swipe';
import classes from './Activity.module.css';
import ConversionPending from '../common/ConversionPending';
import { ROW_ATTR, between, useDragSelect, useLongPress, withAll } from './select-gestures';

/** How long typing rests before it's searched for */
const TYPING_MS = 250;
/** How long a selection rests before a screen reader is told what it adds up to */
const SETTLE_MS = 400;
/** Placeholder rows while the first page loads */
const LOADING_ROWS = 5;

const TOO_MANY = `You can change up to ${MAX_BULK_TRANSACTIONS} transactions at once`;

// Activity (?activity; R-Activity, R-Desk-Activity): one of the person's months at a time,
// this one to start, on every account unless the filters (in the address,
// components/activity/address.ts) say otherwise. The month's header steps to the month
// before or after (never past this one), as a sideways swipe on a phone or tablet does.
// Words in the payee, the note, the category or the amount search every month, the found
// listed under each month's name. How many
// are found and what they came to count all of them, loaded or not (ledger/search-totals.ts).
// Phones and tablets list them by day, each day with its total; tapping one opens it in a
// sheet to change, and Select (or a long press) ticks several, with what's ticked at the
// foot. A computer shows a register to read first: a click (or Enter on the row J, K or the
// arrows moved to) opens the row beside it, or in a dialog where both don't fit (under
// 1200px). Select, X, Shift-, Ctrl- or Cmd-click, or a drag starts ticking rows, with what's
// ticked and its actions in a bar at the foot, until Done or Esc; C changes the category of
// what's ticked, or of the row the keys are on. Change category and Delete act on what's
// ticked, up to MAX_BULK_TRANSACTIONS at once, each one change through the ledger with Undo.
// With nothing yet, or nothing found, it says so.
export default function ActivityPage({ query }: { query: string }) {
  const isDesktop = useIsDesktop();
  // A computer too narrow for the editor beside the register opens it in a dialog
  const beside = useIsWide();
  const inDialog = isDesktop === true && beside !== true;
  const { online } = useNetwork();
  const { accounts } = useAccounts();
  const { categories } = useCategories();
  const addEntry = useAddEntry();
  const today = toDateInput(new Date());
  const asked = useMemo(() => readFilters(query), [query]);
  // Months are the person's (shared/period.ts)
  const start = useMonthStart();

  // An account or category the person doesn't have is left out, once that's known
  const known = accounts != null && categories != null;
  const filters: Filters = useMemo(
    () => ({
      ...asked,
      days: asMonth(asked.days, today, start),
      account:
        asked.account != null && known && !accounts.some((a) => a.id === asked.account)
          ? null
          : asked.account,
      category:
        asked.category != null && known && !categories.some((c) => c.id === asked.category)
          ? null
          : asked.category,
    }),
    [asked, known, accounts, categories, today, start],
  );
  const address = writeFilters(filters);
  // What made no sense, or lost to what wins over it, leaves the address
  // Opened at the app's own address with nothing narrowed, the address is left as it is
  useEffect(() => {
    const plain = !new URLSearchParams(window.location.search).has('activity');
    if (plain && address === '?activity') return;
    if (window.location.search !== address) navigate(address, { replace: true });
  }, [address]);
  // The filters as last drawn, so a change made later (the words, once typing rests) keeps
  // a chip picked in the meantime
  const latest = useRef(filters);
  latest.current = filters;
  const setFilters = (next: Partial<Filters>) =>
    navigate(writeFilters({ ...latest.current, ...next }), { replace: true });

  // Typing rests a moment before it's searched for, and is kept in the address
  const [searchFocused] = useState(takeSearchFocus);
  const [text, setText] = useState(filters.q);
  const typed = useRef(filters.q);
  useEffect(() => {
    if (filters.q !== typed.current) {
      typed.current = filters.q;
      setText(filters.q);
    }
  }, [filters.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === typed.current) return;
    const timer = setTimeout(() => {
      typed.current = q;
      setFilters({ q });
    }, TYPING_MS);
    return () => clearTimeout(timer);
    // Only the words start the wait; setFilters reads the latest filters through `latest`
  }, [text]);

  const search = useMemo(() => searchOf(filters, today, start), [filters, today, start]);
  const waiting = (filters.account != null || filters.category != null) && !known;
  const found = useSearch(search, { enabled: !waiting });
  const rows = found.transactions;

  // Drawn once the rows can be: until then, placeholders the size of what's to come
  const ready = rows != null && accounts != null && categories != null;
  const totals = ready ? found.totals : null;
  // Words look in every month; otherwise the month shown, or the days asked for
  const everyMonth = searchesEveryMonth(filters);
  const days = everyMonth ? { from: null, to: null } : dayRange(filters.days, today, start);
  // The month shown and whether there's one after it, while a month is what's listed
  const month =
    filters.days.kind === 'month' && !everyMonth ? shownMonth(filters.days, today, start) : null;
  const current = periodMonthOf(today, start);
  /** Steps the month shown `by` months, never past this one nor before the first */
  const goToMonth = (next: string) => {
    if (next < FIRST_MONTH || next > current) return;
    setFilters({ days: next === current ? THIS_MONTH : { kind: 'month', month: next } });
  };
  const moveMonth = (by: -1 | 1) => {
    if (month != null) goToMonth(shiftMonth(month, by));
  };
  // Offline, from a history this device doesn't hold every asked-for day of yet
  const partial = found.onDevice != null && !holdsFrom(found.onDevice, days.from);
  const unavailable = useHistoryUnavailable();
  const deviceLine = found.onDevice == null ? null : onDeviceLine(found.onDevice, days, today);
  // Entries typed offline with no rate yet count as nothing in the totals: said so
  const leavesOut = rows == null ? null : leavesOutText(rows);
  const currency = useCurrency();
  const nothingSet =
    filters.account == null &&
    filters.category == null &&
    isDefaultKinds(filters.kinds) &&
    filters.q === '';
  // Anything narrowing the list, words and days included, which a phone's search button marks
  const anySet = !nothingSet || filters.days.kind !== 'month' || filters.scheduled;
  // A phone's or tablet's search and filters wait behind the header's button, opened by it or
  // by words already searched for
  const [findOpen, setFindOpen] = useState(() => searchFocused || filters.q !== '');
  // Opened from the header's button on a phone or tablet, the search and filters hold a step
  // of their own, so Back puts them away before it leaves Activity
  const [findTapped, setFindTapped] = useState(false);
  useBackDismiss(
    findOpen && findTapped,
    () => {
      setFindOpen(false);
      setFindTapped(false);
    },
    { tablets: true },
  );
  const empty = rows != null && rows.length === 0;
  // Nothing yet only when the person has no entry at all, as the server says: a transfer
  // alone (left out until asked for) is something, so the filters show, with nothing matching
  const nothingYet =
    empty &&
    nothingSet &&
    filters.days.kind === 'month' &&
    totals?.anywhere !== true &&
    (totals?.elsewhere ?? 0) === 0;
  // A phone or tablet selecting (its own header and foot), or a computer ticking rows in
  // the register (`&select` either way)
  const selecting = !isDesktop && filters.select;
  const deskSelecting = isDesktop === true && filters.select;
  const selectMode = selecting || deskSelecting;
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState<Transaction[] | null>(null);
  const [sheet, setSheet] = useState<Transaction | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  // Not ticked any more once they're gone (deleted, or filtered out)
  const chosen = useMemo(() => (rows ?? []).filter((t) => ticked.has(t.id)), [rows, ticked]);
  // The editor open (beside the register, or in a phone's sheet), whether it has changes not
  // saved, and the entry it holds then: kept open even once a search leaves it out
  const editor = useRef<EditorControl | null>(null);
  const [dirty, setDirty] = useState(false);
  const [kept, setKept] = useState<Transaction | null>(null);
  // None is open until one is picked: a computer's register is read first
  const open =
    (rows ?? []).find((t) => t.id === openId) ??
    (kept != null && kept.id === openId ? kept : null) ??
    null;
  // The row J, K and the arrows are on, which Enter opens and X and C act on
  const [cursor, setCursor] = useState<string | null>(null);
  // What would lose those changes, asked about first: another row (null to close the
  // pane), leaving Activity, or closing the sheet
  const [ask, setAsk] = useState<Ask | null>(null);
  /** Opens a row beside the register; with changes not saved, asks first */
  const openRow = (id: string) => {
    if (open != null && id !== open.id && dirty) setAsk({ kind: 'row', id });
    else setOpenId(id);
  };
  /** A narrower computer's: the row is the one picked, and opens in a dialog */
  const openInDialog = (id: string) => {
    const row = rows?.find((t) => t.id === id);
    if (row == null) return;
    setOpenId(id);
    setSheet(row);
  };
  // J and K moved the row: a narrower computer's row takes the focus, so Enter opens it
  const [moved, setMoved] = useState(0);
  // The window growing or shrinking past where the pane fits moves the editor between the
  // pane and a dialog or sheet, one at a time, with what was typed: the editor's latest, and
  // what the next one starts from
  const typedNow = useRef<{ id: string; typed: EditorTyped; dirty: boolean } | null>(null);
  const [carried, setCarried] = useState<{ id: string; typed: EditorTyped } | null>(null);
  // Beside the register only on a computer wide enough; anywhere else the row opens over the
  // page (a dialog, or a phone's or tablet's sheet)
  const inPane = isDesktop === true && beside === true;
  const wasInPane = useRef(inPane);
  useEffect(() => {
    if (wasInPane.current === inPane) return;
    wasInPane.current = inPane;
    const typed = typedNow.current;
    if (!inPane) {
      if (open == null || typed?.id !== open.id || !typed.dirty) return;
      setCarried({ id: open.id, typed: typed.typed });
      setSheet(open);
    } else if (sheet != null) {
      if (typed?.id === sheet.id && typed.dirty) setCarried({ id: sheet.id, typed: typed.typed });
      setOpenId(sheet.id);
      setSheet(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the window crosses over
  }, [inPane]);
  const startFrom = (id: string) => (carried?.id === id ? carried.typed : undefined);
  const noteTyped = (id: string) => (typed: EditorTyped, changed: boolean) => {
    typedNow.current = { id, typed, dirty: changed };
    // Taken up once the editor has opened; a later opening starts from the entry as saved
    setCarried((now) => (now?.id === id ? null : now));
  };
  // The open entry, changed, is no longer among what's found: ask once
  const keptGone = dirty && kept != null && rows != null && !rows.some((t) => t.id === kept.id);
  useEffect(() => {
    if (keptGone) setAsk((asked) => asked ?? { kind: 'row', id: null });
  }, [keptGone]);
  // Leaving Activity asks too; its own filters don't leave it
  useLeaveGuard((search, go) => {
    if (!dirty || new URLSearchParams(search).has('activity')) return false;
    setAsk({ kind: 'leave', go });
    return true;
  });
  // Reloading or closing the tab: the browser's own question
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  /** Does what was asked about, the changes saved or not */
  const goOn = (asked: Ask) => {
    setAsk(null);
    if (asked.kind === 'row') {
      setKept(null);
      setOpenId(asked.id);
    } else if (asked.kind === 'leave') {
      setDirty(false);
      asked.go();
    } else {
      setDirty(false);
      setSheet(null);
    }
  };
  /** The pane beside the register closes, or asks first when it has changes */
  const closePane = () => {
    if (dirty) setAsk({ kind: 'row', id: null });
    else {
      setKept(null);
      setOpenId(null);
    }
  };
  /** The sheet closes, or asks first when it has changes */
  const closeSheet = () => {
    if (dirty) setAsk({ kind: 'sheet' });
    else setSheet(null);
  };

  // Where a range of rows is ticked from (Shift-click, Shift with the arrows, a drag), what
  // was ticked before it, and the row it last reached
  const range = useRef<{ anchor: string | null; base: Set<string> | null; last: string | null }>({
    anchor: null,
    base: null,
    last: null,
  });
  const order = useMemo(() => (rows ?? []).map((t) => t.id), [rows]);
  /** The row picked last, which a range is ticked from */
  const pickFrom = (id: string) => (range.current = { anchor: id, base: null, last: id });
  /** A computer starts selecting with the first row ticked, however it was ticked */
  const startTicking = () => {
    if (isDesktop && !latest.current.select) setFilters({ select: true });
  };
  const toggle = (id: string) => {
    startTicking();
    pickFrom(id);
    setTicked((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };
  /**
   * Ticks from the row picked last (or the open one) to `to`, keeping what was ticked
   * before; from the focused row `from` when the keys carry on from somewhere else
   */
  const extend = (to: string, from?: string) => {
    const now = range.current;
    if (from != null && now.last !== from) {
      now.anchor = from;
      now.base = null;
    }
    const anchor = now.anchor ?? open?.id ?? to;
    const base = now.base ?? new Set(ticked);
    range.current = { anchor, base, last: to };
    startTicking();
    setTicked(withAll(base, between(order, anchor, to)));
  };
  const clearTicked = () => {
    range.current = { anchor: null, base: null, last: null };
    setTicked(new Set());
  };
  // Another search or filter lets go of what was ticked, so the count, the totals and Select
  // all only ever speak of rows that are listed
  const searched = JSON.stringify(search);
  const lastSearched = useRef(searched);
  useEffect(() => {
    if (lastSearched.current === searched) return;
    lastSearched.current = searched;
    clearTicked();
  }, [searched]);
  const selectAll = async () => {
    const all = await found.loadAll(MAX_BULK_TRANSACTIONS);
    setTicked(new Set(all.map((t) => t.id)));
  };
  const startSelecting = (first?: string) => {
    if (first != null) pickFrom(first);
    setTicked(new Set(first == null ? [] : [first]));
    setFilters({ select: true });
  };
  // On phones and tablets, Back stops selecting before it leaves Activity
  const selectingLayer = useBackDismiss(
    selecting,
    () => {
      clearTicked();
      setFilters({ select: false });
    },
    { tablets: true },
  );
  /**
   * Done: through Back where selecting holds a step in the history, so none is left behind;
   * straight off while its step isn't the one showing (still waiting on another's Back)
   */
  const stopSelecting = () => {
    if (selectingLayer.back()) return;
    clearTicked();
    setFilters({ select: false });
  };
  // A mouse or a pen drags over rows to tick them; on a phone or tablet that starts selecting
  const { onPointerDown: dragFrom, dragging } = useDragSelect({
    order,
    selected: isDesktop || selecting ? ticked : new Set(),
    onRange: (next) => {
      setTicked(next);
      if (!latest.current.select) setFilters({ select: true });
    },
    onEnd: (anchor, base) => (range.current = { anchor, base, last: null }),
    enabled: rows != null && rows.length > 0,
  });
  // What the ticked rows add up to, and what a screen reader hears once it settles
  const picked = useMemo(() => pickedOf(chosen), [chosen]);
  const said = pickedSaid(picked, currency);
  const [announced, setAnnounced] = useState('');
  useEffect(() => {
    if (dragging) return;
    const timer = setTimeout(() => setAnnounced(said), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [said, dragging]);
  // A phone's selection bar is at the foot of the screen: messages show above it
  const selectionBar = useBottomBar<HTMLDivElement>();
  // Esc (once the app's messages are put away) stops selecting and lets what's ticked go;
  // with nothing ticked, it closes the pane. While typing in a field, Esc is the field's own
  const paneOpen = inPane && open != null;
  useShortcuts(
    {
      Escape: () => {
        if (inField(document.activeElement)) return;
        if (selectMode) stopSelecting();
        else if (ticked.size > 0) clearTicked();
        else if (paneOpen) closePane();
      },
    },
    ticked.size > 0 || selectMode || paneOpen,
  );

  // Duplicate for what's ticked: asks which days the copies go on
  const [copying, setCopying] = useState<Transaction[] | null>(null);
  const duplicate = () => {
    if (chosen.length === 0) return;
    if (chosen.length > MAX_BULK_TRANSACTIONS) return showRefusal(TOO_MANY);
    setCopying(chosen);
  };

  /** Opens Change category for `those`, unless one change can't take them */
  const changeCategory = (those: Transaction[]) => {
    if (those.length === 0) return;
    if (those.length > MAX_BULK_TRANSACTIONS) return showRefusal(TOO_MANY);
    if (those.some((t) => t.kind === 'transfer')) {
      return showRefusal('Transfers have no category. Leave them out to change the category.');
    }
    if (new Set(those.map((t) => t.kind)).size > 1) {
      return showRefusal('Pick only spending, or only income, to change their category.');
    }
    setMoving(those);
  };
  const remove = () => {
    if (chosen.length === 0) return;
    if (chosen.length > MAX_BULK_TRANSACTIONS) return showRefusal(TOO_MANY);
    const gone = chosen;
    change({ op: 'removeTransactions', ids: gone.map((t) => t.id) });
    // Everything ticked is gone: a phone or tablet stops selecting, as Done does, rather
    // than showing "0 selected" with nothing to act on; a computer stays ready to tick more
    if (selecting) stopSelecting();
    else clearTicked();
    // Undo adds each again, with its own id; deletes in a row add up in one message, whose
    // Undo adds back all of them (each a different entry, so the order doesn't matter), up
    // to as many as one change may take out
    showUndo(`Deleted ${entriesText(gone.length)}`, () => addAgain(...gone), {
      key: 'deleted-entries',
      count: gone.length,
      say: (n) => `Deleted ${entriesText(n)}`,
      max: MAX_BULK_TRANSACTIONS,
    });
  };

  // A computer's keys: J and K (or the arrows) move to the next row and the one before,
  // the first from nowhere; with the pane open, it shows the row moved to. X ticks the row,
  // C changes the category of what's ticked, or of the row
  const at = cursor ?? open?.id ?? null;
  const step = (by: number) => {
    if (rows == null || rows.length === 0) return;
    const from = rows.findIndex((t) => t.id === at);
    const next = rows[from === -1 ? 0 : Math.min(rows.length - 1, Math.max(0, from + by))];
    setCursor(next.id);
    setMoved((n) => n + 1);
    if (paneOpen) openRow(next.id);
  };
  useShortcuts(
    {
      j: () => step(1),
      k: () => step(-1),
      x: () => at != null && toggle(at),
      c: () => {
        const row = rows?.find((t) => t.id === at);
        changeCategory(chosen.length > 0 ? chosen : row == null ? [] : [row]);
      },
    },
    isDesktop && rows != null && rows.length > 0,
  );

  const sheetTitle =
    sheet == null || accounts == null || categories == null
      ? null
      : rowText(sheet, { accounts, categories, q: '', selecting: false, today }).title;
  const categoryShown =
    filters.category == null ? null : categoryName(categories ?? [], filters.category);
  const count = totals?.found.entries ?? 0;
  const paneTitle =
    open == null || accounts == null || categories == null
      ? null
      : rowText(open, { accounts, categories, q: '', selecting: false, today }).title;
  /** Every filter and the words back as Activity opens, the search put away */
  const clearAll = () => {
    setText('');
    typed.current = '';
    // The month shown stays; days another page asked for go back to the month
    setFilters({
      ...NO_FILTERS,
      q: '',
      days: filters.days.kind === 'month' ? filters.days : THIS_MONTH,
    });
    setFindOpen(false);
  };
  const selectAllOrNone = () =>
    ticked.size > 0 && ticked.size >= count ? setTicked(new Set()) : void selectAll();
  // A computer's bar of what's ticked floats at the foot of the window, as wide as the
  // register over it
  const resultsBox = useRef<HTMLElement | null>(null);
  const barSides = useSidesOf(resultsBox, deskSelecting);
  // A phone's or tablet's sideways swipe over the list moves the month, while a month is
  // listed and nothing is ticked or open over it
  const swipeFrom = useRef<SwipePoint | null>(null);
  const swipes = !isDesktop && month != null && !selecting && sheet == null && moving == null;
  const onTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    swipeFrom.current =
      swipes && e.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const from = swipeFrom.current;
    swipeFrom.current = null;
    const touch = e.changedTouches[0];
    if (from == null || touch == null || !swipes || dragging) return;
    const by = monthSwipe(from, { x: touch.clientX, y: touch.clientY }, window.innerWidth);
    if (by !== 0) moveMonth(by);
  };

  return (
    <div
      className={classes.page}
      data-layout={isDesktop ? 'register' : 'list'}
      data-dragging={dragging || undefined}
    >
      {/* A phone's or tablet's heading, month and figures stay at the top as the list scrolls */}
      <div className={isDesktop ? classes.top : `${classes.top} sf-pinned`}>
        <header className={classes.header}>
          {selecting ? (
            <>
              <h1 className={classes.selectingTitle}>{ticked.size} selected</h1>
              <Button
                variant="light"
                size="xs"
                className={classes.quiet}
                onClick={stopSelecting}
              >
                Done
              </Button>
            </>
          ) : (
            <>
              <h1 className={classes.title}>Activity</h1>
              {deskSelecting ? (
                <Button
                  variant="light"
                  size="xs"
                  className={classes.quiet}
                  onClick={stopSelecting}
                >
                  Done
                </Button>
              ) : (
                !nothingYet && (
                  <span className={classes.headerActions}>
                    {!isDesktop && (
                      <button
                        type="button"
                        className={classes.findButton}
                        aria-label={anySet ? 'Search and filters, on' : 'Search and filters'}
                        aria-expanded={findOpen}
                        data-on={anySet || undefined}
                        onClick={() => {
                          setFindTapped(!findOpen);
                          setFindOpen(!findOpen);
                        }}
                      >
                        <SearchIcon size={20} />
                        {anySet && <span className={classes.findDot} />}
                      </button>
                    )}
                    {/* A phone or tablet starts selecting with a long press on a row */}
                    {isDesktop && (
                      <Button
                        variant="light"
                        size="xs"
                        className={classes.quiet}
                        onClick={() => startSelecting()}
                      >
                        Select
                      </Button>
                    )}
                  </span>
                )
              )}
              {isDesktop && !nothingYet && <ShortcutsHelp />}
            </>
          )}
          {(isDesktop || (!selecting && !nothingYet && findOpen)) && (
            <TextInput
              type="search"
              aria-label="Search"
              className={classes.search}
              autoFocus={searchFocused}
              placeholder="Payee, note, category or amount"
              leftSection={<SearchIcon size={isDesktop ? 18 : 20} />}
              leftSectionWidth={isDesktop ? 42 : 44}
              leftSectionProps={{ className: 'sf-lead' }}
              rightSection={isDesktop ? <Key>/</Key> : undefined}
              maxLength={MAX_SEARCH_TEXT}
              value={text}
              onChange={(e) => setText(e.currentTarget.value)}
            />
          )}
        </header>

        {month != null && !nothingYet && !selecting && (
          <MonthBar
            month={month}
            onGo={goToMonth}
          />
        )}

        <div
          className={classes.chips}
          role="group"
          aria-label="Filters"
          hidden={nothingYet || (!isDesktop && !findOpen && !anySet)}
        >
          <FilterChips
            filters={filters}
            today={today}
            onlySet={selecting || (!isDesktop && !findOpen)}
            carets={!isDesktop && !selecting}
            onChange={setFilters}
          />
          {!isDesktop && !selecting && anySet && (
            <Button
              variant="subtle"
              size="compact-sm"
              className={classes.clear}
              onClick={clearAll}
            >
              Clear
            </Button>
          )}
          {isDesktop && totals != null && (
            <span className={classes.found}>
              <FoundLine
                totals={totals}
                currency={currency}
                partial={partial}
              />
            </span>
          )}
        </div>

        {!isDesktop && totals != null && count > 0 && (
          <div className={classes.foundRow}>
            {selecting ? (
              <>
                <Figures
                  label="Selected"
                  {...pickedParts(picked, currency)}
                  netCents={picked.netCents}
                />
                <span className={classes.found}>
                  {foundLine(totals.found, currency, { category: categoryShown }, partial)}
                  <ConversionPending />
                </span>
                <Button
                  variant="subtle"
                  size="compact-sm"
                  className={classes.selectAll}
                  onClick={() => void selectAll()}
                >
                  Select all {count}
                </Button>
              </>
            ) : (
              <Overall
                totals={totals}
                currency={currency}
                partial={partial}
              />
            )}
          </div>
        )}
      </div>

      {month === current && !selecting && <NeedsYou month={current} />}
      {/* Scrolls with the entries, keeping what stays pinned at the top small */}
      {month === current && !selecting && days.to != null && (
        <ScheduledSoon
          today={today}
          lastDay={days.to}
        />
      )}

      <div className={classes.body}>
        <section
          ref={resultsBox}
          className={classes.results}
          aria-label="Results"
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          {ready && deviceLine != null && (
            <p
              className={classes.muted}
              role="status"
            >
              {deviceLine}
            </p>
          )}
          {ready && leavesOut != null && (
            <p
              className={classes.muted}
              role="status"
            >
              {leavesOut}
            </p>
          )}
          {!ready || rows == null || accounts == null || categories == null ? (
            !online ? (
              <div className={classes.state}>
                <span className={classes.stateIcon}>
                  <CloudSlash size={24} />
                </span>
                <h2 className={classes.stateTitle}>Connect to search</h2>
                <p className={classes.muted}>
                  {unavailable
                    ? "This device couldn't keep your entries, so searching needs a connection."
                    : "Your entries aren't on this device yet."}
                </p>
              </div>
            ) : found.failed ? (
              <div className={classes.state}>
                <p className={classes.muted}>
                  Couldn't search. Check the connection and try again.
                </p>
                <Button
                  variant="default"
                  onClick={found.retry}
                >
                  Try again
                </Button>
              </div>
            ) : (
              <Placeholders />
            )
          ) : nothingYet ? (
            <div
              className={classes.state}
              data-state="none"
            >
              <span className={classes.stateIcon}>
                <ActivityIcon size={24} />
              </span>
              <h2 className={classes.stateTitle}>No transactions yet</h2>
              <p className={classes.muted}>
                {isDesktop
                  ? 'Entries show here, newest first. Press N to add one.'
                  : 'Entries show here, newest first.'}
              </p>
              <div className={classes.stateActions}>
                <Button
                  disabled={addEntry == null}
                  onClick={() => addEntry?.()}
                  rightSection={isDesktop ? <Key>N</Key> : undefined}
                >
                  Log your first one
                </Button>
                <Button
                  variant="default"
                  onClick={() => navigate('?import')}
                >
                  Import a bank's CSV
                </Button>
              </div>
            </div>
          ) : empty ? (
            <div
              className={classes.state}
              data-state="no-match"
            >
              <span className={classes.stateIcon}>
                <SearchIcon size={24} />
              </span>
              <h2 className={classes.stateTitle}>No transactions match</h2>
              <p className={classes.muted}>
                {noMatchLine(
                  {
                    q: filters.q,
                    category: categoryShown,
                    ...days,
                    elsewhere: totals?.elsewhere ?? null,
                  },
                  today,
                  start,
                )}
              </p>
              <div className={classes.stateActions}>
                {!(
                  filters.account == null &&
                  filters.category == null &&
                  isDefaultKinds(filters.kinds)
                ) && (
                  <Button
                    variant="default"
                    onClick={() => setFilters(NO_FILTERS)}
                  >
                    Clear filters
                  </Button>
                )}
                {(filters.days.kind === 'day' || filters.days.kind === 'range') && (
                  <Button
                    variant="default"
                    onClick={() => setFilters({ days: { kind: 'all' } })}
                  >
                    Search all months
                  </Button>
                )}
              </div>
            </div>
          ) : isDesktop ? (
            <Register
              rows={rows}
              accounts={accounts}
              categories={categories}
              today={today}
              q={filters.q}
              monthsOf={everyMonth ? start : null}
              selecting={deskSelecting}
              ticked={ticked}
              allTicked={chosen.length > 0 && chosen.length >= count}
              openId={(inPane ? open?.id : sheet?.id) ?? null}
              cursor={cursor}
              onCursor={setCursor}
              onOpen={(id) => {
                pickFrom(id);
                setCursor(id);
                if (inDialog) openInDialog(id);
                else openRow(id);
              }}
              onStep={step}
              onExtend={extend}
              onDragFrom={dragFrom}
              inDialog={inDialog}
              moved={moved}
              onToggle={toggle}
              onSelectAll={selectAllOrNone}
            />
          ) : (
            <DayList
              rows={rows}
              totals={totals}
              accounts={accounts}
              categories={categories}
              today={today}
              q={filters.q}
              monthsOf={everyMonth ? start : null}
              currency={currency}
              ticked={selecting ? ticked : null}
              onOpen={setSheet}
              onToggle={toggle}
              onLongPress={(id) => startSelecting(id)}
              onDragFrom={dragFrom}
            />
          )}
          {rows != null && rows.length > 0 && found.hasMore && (
            <Button
              variant="default"
              className={classes.loadMore}
              loading={found.loadingMore}
              onClick={found.loadMore}
            >
              Load more
            </Button>
          )}
        </section>

        {inPane && sheet == null && open != null && paneTitle != null && (
          <aside
            className={classes.pane}
            aria-label={`${paneTitle}, ${shortDay(open.date, today)}${
              open.time != null ? `, ${clockText(open.time)}` : ''
            }`}
          >
            <Button
              variant="subtle"
              color="gray"
              size="compact-sm"
              className={classes.paneClose}
              aria-label="Close"
              title="Close (Esc)"
              onClick={closePane}
            >
              <CloseIcon size={16} />
            </Button>
            <EntryEditor
              key={open.id}
              transaction={open}
              title={paneTitle}
              control={editor}
              startFrom={startFrom(open.id)}
              onTyped={noteTyped(open.id)}
              onDirty={(changed) => {
                setDirty(changed);
                // Kept open as it is while it has changes
                setKept(changed ? open : null);
                if (changed) setOpenId(open.id);
              }}
              onDeleted={() => {
                // The next one opens, or the one before at the end
                const at = (rows ?? []).findIndex((t) => t.id === open.id);
                setOpenId((rows ?? [])[at + 1]?.id ?? (rows ?? [])[at - 1]?.id ?? null);
              }}
            />
          </aside>
        )}
      </div>

      {deskSelecting && (
        <div
          ref={selectionBar}
          className={classes.deskBar}
          style={barSides ?? undefined}
          role="region"
          aria-label="Selected"
        >
          <div className={classes.barLine}>
            <strong className={classes.barCount}>{chosen.length} selected</strong>
            <Button
              size="xs"
              disabled={chosen.length === 0}
              onClick={() => changeCategory(chosen)}
            >
              Change category
            </Button>
            <Button
              size="xs"
              variant="default"
              className="sf-danger-outline"
              disabled={chosen.length === 0}
              onClick={remove}
            >
              Delete {chosen.length}
            </Button>
            <Button
              size="xs"
              variant="default"
              disabled={chosen.length === 0}
              onClick={duplicate}
            >
              Duplicate
            </Button>
            <Button
              size="xs"
              variant="subtle"
              onClick={selectAllOrNone}
            >
              Select all {count}
            </Button>
          </div>
          <div className={classes.barLine}>
            {chosen.length > 0 ? (
              <PickedTotals
                picked={picked}
                currency={currency}
              />
            ) : (
              <span className={classes.muted}>
                Tick rows, drag over them, or Shift-click to tick a range
              </span>
            )}
          </div>
        </div>
      )}

      {selecting && (
        <div
          ref={selectionBar}
          className={classes.selectionBar}
          role="region"
          aria-label="Selected"
        >
          <div className={classes.selectionActions}>
            <Button
              variant="default"
              className="sf-danger-outline"
              disabled={chosen.length === 0}
              onClick={remove}
            >
              Delete {chosen.length}
            </Button>
            <Button
              variant="default"
              disabled={chosen.length === 0}
              onClick={duplicate}
            >
              Duplicate
            </Button>
            <Button
              disabled={chosen.length === 0}
              onClick={() => changeCategory(chosen)}
            >
              Change category
            </Button>
          </div>
        </div>
      )}

      <div
        aria-live="polite"
        data-selection
        className={classes.srOnly}
      >
        {announced}
      </div>
      <DuplicateEntries
        chosen={copying}
        name={
          copying?.length === 1
            ? rowText(copying[0], {
                accounts: accounts ?? [],
                categories: categories ?? [],
                q: '',
                selecting: false,
                today,
              }).title
            : entriesText(copying?.length ?? 0)
        }
        onClose={() => setCopying(null)}
        onDone={() => {
          if (selecting) stopSelecting();
          else clearTicked();
        }}
      />
      <ChangeCategory
        chosen={moving}
        onClose={() => setMoving(null)}
        onMoved={() => {
          setMoving(null);
          clearTicked();
        }}
      />
      <ResponsiveDialog
        opened={sheet != null}
        onClose={closeSheet}
        onBack={() => {
          // Kept open to ask first
          if (dirty) {
            setAsk({ kind: 'sheet' });
            return false;
          }
          setSheet(null);
        }}
        title={sheetTitle ?? ''}
      >
        {sheet != null && (
          <EntryEditor
            key={sheet.id}
            transaction={sheet}
            control={editor}
            onDirty={setDirty}
            saveInView
            startFrom={startFrom(sheet.id)}
            onTyped={noteTyped(sheet.id)}
            onDeleted={() => setSheet(null)}
            onSaved={() => setSheet(null)}
          />
        )}
      </ResponsiveDialog>
      <ResponsiveDialog
        opened={ask != null}
        onClose={() => setAsk(null)}
        title="Save your changes?"
        width={400}
      >
        <p className={classes.leaveText}>{`${
          (ask?.kind === 'sheet' ? sheetTitle : paneTitle) ?? 'This entry'
        } has changes that are not saved.`}</p>
        <div className={classes.leaveActions}>
          <Button
            variant="default"
            onClick={() => setAsk(null)}
          >
            Keep editing
          </Button>
          <Button
            variant="default"
            className="sf-danger-outline"
            onClick={() => ask != null && goOn(ask)}
          >
            Discard
          </Button>
          <Button
            onClick={() => {
              if (ask == null) return;
              // What can't be saved stays open, saying why
              if (editor.current?.save() === true) goOn(ask);
              else setAsk(null);
            }}
          >
            Save
          </Button>
        </div>
      </ResponsiveDialog>
    </div>
  );
}

/** What changes not saved would be lost to, asked about first */
type Ask =
  | { kind: 'row'; id: string | null }
  | { kind: 'leave'; go: () => void }
  | { kind: 'sheet' };

/** "7 found · RM 92.05 spent", the amounts each in even-width figures */
function FoundLine({
  totals,
  currency,
  partial,
}: {
  totals: Totals;
  currency: string;
  partial: boolean;
}) {
  return (
    <span className="sf-tabular">
      {foundLine(totals.found, currency, null, partial)}
      <ConversionPending />
    </span>
  );
}

/**
 * A phone's and tablet's summary over the list: everything found, loaded or not, spent,
 * received and what's left, each in its kind's colour, and whether it's only what this
 * device holds
 */
function Overall({
  totals,
  currency,
  partial,
}: {
  totals: Totals;
  currency: string;
  partial: boolean;
}) {
  return (
    <Figures
      label={partial ? 'Totals on this device' : 'Totals'}
      {...overallParts(totals.found, currency)}
    />
  );
}

/**
 * Income, expenses and net side by side, each in its kind's colour, then anything the net
 * leaves out: everything found, or while selecting, what's ticked
 */
function Figures({
  label,
  income,
  expenses,
  net,
  netCents,
  notes = [],
}: {
  label: string;
  income: string;
  expenses: string;
  net: string;
  netCents: number;
  notes?: readonly string[];
}) {
  const netKind = netCents < 0 ? 'expense' : netCents > 0 ? 'income' : 'transfer';
  return (
    <>
      <dl
        role="group"
        className={`${classes.overall} sf-tabular`}
        aria-label={label}
      >
        <div>
          <dt>Income</dt>
          <dd
            className={classes.amount}
            data-kind="income"
          >
            {income}
          </dd>
        </div>
        <div>
          <dt>Expenses</dt>
          <dd
            className={classes.amount}
            data-kind="expense"
          >
            {expenses}
          </dd>
        </div>
        <div>
          <dt>Net</dt>
          <dd
            className={classes.amount}
            data-kind={netKind}
          >
            {net}
            <ConversionPending />
          </dd>
        </div>
      </dl>
      {notes.length > 0 && <p className={classes.overallNotes}>{notes.join(' · ')}</p>}
    </>
  );
}

/**
 * What the ticked rows add up to: "Expenses RM 21.80 · Income RM 50.00 · Net +RM 28.20",
 * each in its kind's colour, then what the net leaves out ("1 transfer not counted"), in a
 * row in a computer's bar.
 */
function PickedTotals({ picked, currency }: { picked: Picked; currency: string }) {
  const { expenses, income, net, notes } = pickedParts(picked, currency);
  const netKind = picked.netCents < 0 ? 'expense' : picked.netCents > 0 ? 'income' : 'transfer';
  return (
    <span className={`${classes.picked} sf-tabular`}>
      <span>
        Expenses{' '}
        <span
          className={classes.amount}
          data-kind="expense"
        >
          {expenses}
        </span>
      </span>
      <span>
        Income{' '}
        <span
          className={classes.amount}
          data-kind="income"
        >
          {income}
        </span>
      </span>
      <span>
        Net{' '}
        <span
          className={classes.amount}
          data-kind={netKind}
        >
          {net}
        </span>
        <ConversionPending />
      </span>
      {notes.map((note) => (
        <span
          key={note}
          className={classes.pickedNote}
        >
          {note}
        </span>
      ))}
    </span>
  );
}

function Placeholders() {
  return (
    <Loading
      label="Loading Activity"
      className={classes.list}
    >
      {Array.from({ length: LOADING_ROWS }, (_, i) => (
        <div
          key={i}
          className={classes.row}
        >
          <span className={classes.rowText}>
            <Skeleton
              width={i % 2 === 0 ? 110 : 80}
              height={16}
            />
            <Skeleton
              width={140}
              height={12}
            />
          </span>
          <Skeleton
            width={64}
            height={16}
          />
        </div>
      ))}
    </Loading>
  );
}

function Amount({ t, currency }: { t: Transaction; currency: string }) {
  return (
    <span
      className={`${classes.amount} sf-tabular`}
      data-kind={t.kind}
    >
      {typedAmount(t, SIGNS[t.kind]) ?? listAmount(t, currency)}
      <MainAmount
        t={t}
        currency={currency}
      />
    </span>
  );
}

function DayList({
  rows,
  totals,
  accounts,
  categories,
  today,
  q,
  monthsOf,
  currency,
  ticked,
  onOpen,
  onToggle,
  onLongPress,
  onDragFrom,
}: {
  rows: Transaction[];
  totals: Totals | null;
  accounts: Account[];
  categories: Category[];
  today: string;
  q: string;
  /** The month start day when what's found is listed under each month's name; else null */
  monthsOf: number | null;
  currency: string;
  /** What's ticked while selecting; null when not selecting */
  ticked: Set<string> | null;
  onOpen: (t: Transaction) => void;
  onToggle: (id: string) => void;
  onLongPress: (id: string) => void;
  /** A mouse or a pen pressed on the list, which may become a drag over its rows */
  onDragFrom: (e: React.PointerEvent) => void;
}) {
  const hold = useLongPress(onLongPress);

  // Grouped by day, newest first, as they come
  const days: { day: string; rows: Transaction[] }[] = [];
  for (const t of rows) {
    const last = days.at(-1);
    if (last?.day === t.date) last.rows.push(t);
    else days.push({ day: t.date, rows: [t] });
  }
  const selecting = ticked != null;

  const row = (t: Transaction) => {
    const { title, subtitle } = rowText(t, {
      accounts,
      categories,
      q,
      selecting: false,
      today,
    });
    // A tick box also says its day, as a screen reader moving box to box doesn't hear the
    // day's heading
    const said = selecting
      ? rowText(t, { accounts, categories, q, selecting, today }).subtitle
      : subtitle;
    const name = `${title}, ${said}, ${amountWords(t, listAmount(t, currency), SIGNS[t.kind], currency)}`;
    const body = (
      <>
        <span className={classes.rowText}>
          <span className={classes.rowTitle}>{title}</span>
          <span className={classes.rowSubtitle}>{subtitle}</span>
        </span>
        <Amount
          t={t}
          currency={currency}
        />
      </>
    );
    return (
      <li key={t.id}>
        {selecting ? (
          <label
            className={classes.row}
            {...{ [ROW_ATTR]: t.id }}
            // A fresh press, so the next tick is never mistaken for a long
            // press's release
            onPointerDown={hold.fresh}
          >
            <input
              type="checkbox"
              className={`sf-tick ${classes.tick}`}
              aria-label={name}
              checked={ticked.has(t.id)}
              onChange={() => {
                // The release of the long press that ticked it leaves it ticked
                if (hold.takeRelease()) return;
                onToggle(t.id);
              }}
            />
            {body}
          </label>
        ) : (
          <button
            type="button"
            className={classes.row}
            aria-label={name}
            {...{ [ROW_ATTR]: t.id }}
            {...hold.handlers(t.id)}
            onClick={() => {
              // The press that started selecting isn't also a tap
              if (hold.takeRelease()) return;
              onOpen(t);
            }}
          >
            {body}
          </button>
        )}
      </li>
    );
  };

  return (
    <div
      className={classes.days}
      onPointerDown={onDragFrom}
    >
      {days.map(({ day, rows: onDay }, i) => {
        const heading = dayHeading(day);
        const total = totals?.days.get(day);
        const figure = total == null ? null : dayTotal(total, currency);
        // The day's net in its way's colour: income's when it came out ahead, spending's when not
        const net = total == null ? 0 : total.receivedCents - total.spentCents;
        const netKind = net > 0 ? 'income' : net < 0 ? 'expense' : undefined;
        const monthOf = monthsOf == null ? null : periodMonthOf(day, monthsOf);
        const newMonth =
          monthOf != null &&
          (i === 0 || periodMonthOf(days[i - 1].day, monthsOf as number) !== monthOf);
        return (
          <div
            key={day}
            className={classes.day}
          >
            {newMonth && monthOf != null && (
              <h2 className={classes.monthTitle}>{monthHeading(monthOf)}</h2>
            )}
            <h2 className={classes.dayTitle}>
              <span>{heading}</span>
              {figure != null && (
                <span
                  className="sf-tabular"
                  data-kind={netKind}
                >
                  {figure}
                </span>
              )}
            </h2>
            <ul
              className={classes.list}
              aria-label={heading}
            >
              {onDay.map(row)}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** Where a box sits across the window, while `on`, kept as the window or the box resizes */
function useSidesOf(box: React.RefObject<HTMLElement | null>, on: boolean) {
  const [sides, setSides] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!on || el == null) return;
    const measure = () => {
      const { left, width } = el.getBoundingClientRect();
      setSides((now) => (now?.left === left && now.width === width ? now : { left, width }));
    };
    measure();
    const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    watch?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      watch?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [box, on]);
  return on ? sides : null;
}

/** The register's keys, a click away in its header rather than always on show */
const SHORTCUTS: [React.ReactNode, string][] = [
  [
    <>
      <Key>J</Key> <Key>K</Key> or <Key>↓</Key> <Key>↑</Key>
    </>,
    'Move between entries',
  ],
  [<Key key="enter">Enter</Key>, 'Open the entry'],
  [<Key key="x">X</Key>, 'Tick it, to change or delete several'],
  [<Key key="c">C</Key>, 'Change the category of it, or of what’s ticked'],
  [
    <>
      <Key>Shift</Key> or <Key>Ctrl</Key>-click
    </>,
    'Tick a range, or one',
  ],
  [<Key key="esc">Esc</Key>, 'Stop selecting, or close the entry'],
  [<Key key="slash">/</Key>, 'Search'],
  [<Key key="n">N</Key>, 'New entry'],
];

function ShortcutsHelp() {
  const [opened, setOpened] = useState(false);
  // Esc puts the list away, wherever the keyboard is
  useEffect(() => {
    if (!opened) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpened(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opened]);
  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-end"
      offset={6}
      width={340}
      returnFocus
    >
      <Popover.Target>
        <Button
          variant="subtle"
          size="xs"
          className={classes.quiet}
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts"
          aria-haspopup="dialog"
          aria-expanded={opened}
          onClick={() => setOpened((o) => !o)}
        >
          <KeyboardIcon size={18} />
        </Button>
      </Popover.Target>
      <Popover.Dropdown aria-label="Keyboard shortcuts">
        <dl className={classes.shortcuts}>
          {SHORTCUTS.map(([keys, does]) => (
            <div key={does}>
              <dt>{keys}</dt>
              <dd>{does}</dd>
            </div>
          ))}
        </dl>
      </Popover.Dropdown>
    </Popover>
  );
}

/** "Nov 30", and under it the time when one was given (none at midnight, as imports give) */
function DayCell({ t, today }: { t: Transaction; today: string }) {
  const time = t.time != null && t.time !== '00:00' ? clockText(t.time) : null;
  return (
    <td className={classes.dateCell}>
      <span className={classes.day}>{shortDay(t.date, today)}</span>
      {time != null && (
        <span className={classes.time}>
          <span className={classes.srOnly}>, </span>
          {time}
        </span>
      )}
    </td>
  );
}

function Register({
  rows,
  accounts,
  categories,
  today,
  q,
  monthsOf,
  selecting,
  ticked,
  allTicked,
  openId,
  cursor,
  onCursor,
  onOpen,
  onStep,
  inDialog,
  moved,
  onToggle,
  onExtend,
  onDragFrom,
  onSelectAll,
}: {
  rows: Transaction[];
  accounts: Account[];
  categories: Category[];
  today: string;
  q: string;
  /** The month start day when what's found is listed under each month's name; else null */
  monthsOf: number | null;
  /** Ticking rows: each with its tick box */
  selecting: boolean;
  ticked: Set<string>;
  allTicked: boolean;
  /** The row open beside the register, or in a dialog over it, if one is */
  openId: string | null;
  /** The row the keys are on */
  cursor: string | null;
  onCursor: (id: string) => void;
  onOpen: (id: string) => void;
  /** The arrows: the next row (1) or the one before (-1) */
  onStep: (by: number) => void;
  /** The row opens in a dialog, not beside the register */
  inDialog: boolean;
  /** Counts the keys' moves, after each of which the row moved to takes the focus */
  moved: number;
  onToggle: (id: string) => void;
  /** Ticks from the row picked last to `to`; from `from` when the keys moved there */
  onExtend: (to: string, from?: string) => void;
  /** A mouse or a pen pressed on a row, which may become a drag over the rows */
  onDragFrom: (e: React.PointerEvent) => void;
  onSelectAll: () => void;
}) {
  const currency = useCurrency();
  const body = useRef<HTMLTableSectionElement | null>(null);
  const opened = useRef<HTMLTableRowElement | null>(null);
  // The open row is kept in view as the keys move it: a block, so what scrolling answers (a
  // Promise, in Chromium) is never taken for the effect's cleanup
  useEffect(() => {
    opened.current?.scrollIntoView({ block: 'nearest' });
  }, [openId]);
  // The row the keys moved to takes the focus, so Enter opens it
  useEffect(() => {
    if (moved === 0 || cursor == null) return;
    const row = body.current?.querySelector<HTMLElement>(`[${ROW_ATTR}="${cursor}"]`);
    row?.querySelector('button')?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only after the keys moved
  }, [moved]);
  return (
    <div className={classes.tableWrap}>
      <table
        className={classes.table}
        aria-label="Transactions"
        data-selecting={selecting || undefined}
      >
        <colgroup>
          {selecting && <col className={classes.colTick} />}
          <col className={classes.colDate} />
          <col />
          <col className={classes.colCategory} />
          <col className={classes.colAccount} />
          <col className={classes.colAmount} />
        </colgroup>
        <thead>
          <tr>
            {selecting && (
              <th scope="col">
                <input
                  type="checkbox"
                  className={`sf-tick ${classes.tick}`}
                  aria-label="Select all"
                  checked={allTicked}
                  onChange={onSelectAll}
                />
              </th>
            )}
            <th scope="col">Date</th>
            <th scope="col">Payee and note</th>
            <th scope="col">Category</th>
            <th scope="col">Account</th>
            <th
              scope="col"
              className={classes.right}
            >
              Amount
            </th>
          </tr>
        </thead>
        <tbody
          ref={body}
          onPointerDown={onDragFrom}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            const from = (e.target as Element).closest(`[${ROW_ATTR}]`);
            const id = from?.getAttribute(ROW_ATTR);
            const at = rows.findIndex((t) => t.id === id);
            if (id == null || at === -1) return;
            e.preventDefault();
            // The arrows move as J and K do
            if (!e.shiftKey) return onStep(e.key === 'ArrowDown' ? 1 : -1);
            // Shift with the arrows ticks from the focused row to the next one
            const next = rows[at + (e.key === 'ArrowDown' ? 1 : -1)];
            if (next == null) return;
            onExtend(next.id, id);
            onCursor(next.id);
            body.current?.querySelector<HTMLElement>(`[${ROW_ATTR}="${next.id}"] button`)?.focus();
          }}
        >
          {rows.map((t, i) => {
            const { title, subtitle } = rowText(t, {
              accounts,
              categories,
              q,
              selecting: false,
              today,
            });
            // What's found in every month is listed under each month's name
            const monthOf = monthsOf == null ? null : periodMonthOf(t.date, monthsOf);
            const newMonth =
              monthOf != null &&
              (i === 0 || periodMonthOf(rows[i - 1].date, monthsOf as number) !== monthOf);
            const transfer = t.kind === 'transfer';
            const nameOf = (id: string | null) =>
              accounts.find((a) => a.id === id)?.name ?? 'another account';
            const what = transfer
              ? `${nameOf(t.accountId)} to ${nameOf(t.toAccountId)}`
              : nameOf(t.accountId);
            const isOpen = t.id === openId;
            const category = categoryName(categories, t.categoryId);
            const note = scheduledNote(t);
            const name = `${title}, ${subtitle}, ${amountWords(t, listAmount(t, currency), SIGNS[t.kind], currency)}`;
            return (
              <Fragment key={t.id}>
                {newMonth && monthOf != null && (
                  <tr className={classes.monthRow}>
                    <th
                      scope="colgroup"
                      colSpan={selecting ? 6 : 5}
                    >
                      {monthHeading(monthOf)}
                    </th>
                  </tr>
                )}
                <tr
                  aria-label={name}
                  ref={isOpen ? opened : undefined}
                  aria-selected={isOpen}
                  data-ticked={ticked.has(t.id) || undefined}
                  data-cursor={t.id === cursor || undefined}
                  {...{ [ROW_ATTR]: t.id }}
                  className={classes.registerRow}
                  onFocus={() => onCursor(t.id)}
                  // Shift-click selects no text
                  onMouseDown={(e) => e.shiftKey && e.preventDefault()}
                  onClick={(e) => {
                    // Shift-click ticks a range, Ctrl- or Cmd-click one row, neither opening it
                    if (e.shiftKey) return onExtend(t.id);
                    if (e.ctrlKey || e.metaKey) return onToggle(t.id);
                    // A dialog's focus comes back to the row it was opened from
                    if (inDialog) e.currentTarget.querySelector('button')?.focus();
                    onOpen(t.id);
                  }}
                >
                  {selecting && (
                    <td>
                      <input
                        type="checkbox"
                        className={`sf-tick ${classes.tick}`}
                        aria-label={name}
                        checked={ticked.has(t.id)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => onToggle(t.id)}
                      />
                    </td>
                  )}
                  <DayCell
                    t={t}
                    today={today}
                  />
                  <td className={classes.payee}>
                    {/* Opens the row beside the register (or in a dialog), from the keyboard too */}
                    <button
                      type="button"
                      className={classes.payeeButton}
                      onClick={(e) => {
                        // With Shift, Ctrl or Cmd, the row ticks instead
                        if (e.shiftKey || e.ctrlKey || e.metaKey) return;
                        e.stopPropagation();
                        onCursor(t.id);
                        onOpen(t.id);
                      }}
                    >
                      {[t.payee, t.note].filter(Boolean).join(' · ') || title}
                    </button>
                  </td>
                  <td className={classes.categoryCell}>
                    {transfer ? (
                      <span className={classes.muted}>
                        Transfer
                        {note}
                      </span>
                    ) : (
                      // The whole name, on two lines at most, and in full when pointed at
                      <span
                        className={classes.category}
                        title={`${category}${note}`}
                      >
                        <span
                          className={classes.dot}
                          style={{ background: categoryColour(categories, t.categoryId ?? '') }}
                          aria-hidden
                        />
                        <span className={classes.categoryText}>
                          {category}
                          {note}
                        </span>
                      </span>
                    )}
                  </td>
                  <td className={classes.soft}>{what}</td>
                  <td className={classes.right}>
                    <Amount
                      t={t}
                      currency={currency}
                    />
                  </td>
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
