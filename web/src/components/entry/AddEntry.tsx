import { Modal, Popover } from '@mantine/core';
import {
  CalendarIcon,
  CheckIcon,
  CloseIcon,
  DownIcon,
  ForwardIcon,
  PersonIcon,
  RepeatIcon,
  SearchIcon,
} from '../ui/icons';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { LedgerChange, Original } from '@shared/api';
import type { CategoryKind } from '@shared/categories';
import type { Keypad, KeypadKey } from '@shared/keypad';
import {
  EMPTY_KEYPAD,
  amountShown,
  centsShown,
  expressionLine,
  press,
  totalCents,
  typeKeys,
} from '@shared/keypad';
import type { TransactionKind } from '@shared/ledger';
import {
  MAX_NOTE,
  MAX_PAYEE,
  MAX_TRANSACTION,
  MAX_TRANSACTION_CENTS,
  categoryKindFor,
  readOptionalText,
} from '@shared/ledger';
import { ENTRY_CURRENCIES, MAX_TYPED_CENTS, convertCents } from '@shared/rates';
import type { Schedule } from '@shared/recurring';
import { dayFor, nextAfter } from '@shared/recurring';
import { useBackDismiss } from '../../hooks/useBackDismiss';
import { blurOnDrag, useKeyboardSettle } from '../../hooks/useKeyboardSettle';
import { useIsDesktop, useIsMobile, useIsShort } from '../../hooks/useBreakpoints';
import { useRate } from '../../hooks/useRate';
import { holdBackHistory } from '../../ledger/history';
import { change, changeTyped } from '../../ledger/ledger';
import { isOffline } from '../../offline/network';
import { lastUsed, recentCategoryIds, rememberUsed } from '../../ledger/last-used';
import { useAccounts, useCategories } from '../../ledger/useLedger';
import { useProfile, useCurrency } from '../../profile/ProfileContext';
import { categoryColour } from '../../utils/category-colour';
import { api } from '../../api';
import {
  clockText,
  dayHeading,
  isEntryDayInput,
  lastEntryDay,
  toDateInput,
  toTimeInput,
} from '../../utils/date-input';
import { newId } from '../../utils/id';
import { showRefusal } from '../../utils/notify';
import { currencySymbol, formatMoney } from '../../utils/money';
import CurrencyList from '../common/CurrencyList';
import { SOURCE_NAMES, rateDate, shortDay } from '../common/typed-amount';
import { showUndo } from '../common/undo-toast';
import AccountForm from '../accounts/AccountForm';
import { balanceText } from '../accounts/account-text';
import BackButton from '../ui/BackButton';
import Key from '../ui/Key';
import { useReturnFocus } from '../ui/return-focus';
import type { AddDraft } from './add-draft';
import { dropDraft, keepDraft, readDraft } from './add-draft';
import {
  LIMIT_TEXT,
  limitText,
  listedCategories,
  recentCategories,
  saveLabel,
  suggestedPayees,
} from './add-text';
import type { NewCategory } from './CategoryPicker';
import CategoryPicker from './CategoryPicker';
import {
  noteEntryCurrency,
  pickTodaysCurrency,
  todaysEntryCurrencies,
  travelCurrency,
} from './travel-sense';
import classes from './AddEntry.module.css';

// Add (R-Add, R-Desk-Add): a new transaction. On phones and tablets it covers the screen,
// with a keypad that works sums out in whole cents (shared/keypad.ts); on a computer it's a
// dialog, "New entry", whose figure takes the same sums typed (R-Desk-Add). Which way it went;
// the account it's From (Into, for income) and the category it's For (From), or for a
// transfer the two accounts with their balances; the note, typed in the card under them; the
// five recent categories as chips; then the day, Repeat and the payee. Save says what it will
// do, or why it can't yet (on a computer, the hint by the amount says it). On tablets and
// computers Today, Repeat and Payee are a row of text buttons, Payee opening the payees used
// before with a search (a sheet on tablets, a small panel on computers). On a phone they are
// a row of three cells, each saying what it holds and opening its own sheet; a short phone
// leaves the chips to For's list, so the amount, From and For, the keypad and Save show
// together. What's typed is kept as a draft on this device when Add is closed any way but
// Save, and Add says so, with Discard draft to throw it away. It opens on the amount, or on the categories when the person chose to start with
// the category (D9). Saving is one change() through the ledger and its outbox, a new
// category first. The figure's currency is a pill before it, with an arrow: a tap opens every
// currency, the home currency and the person's other currencies first, then the ones used
// today on this device. In another currency it says what that comes to at
// today's rate, and the entry is sent as typed (changeTyped) for the server to convert at
// its own day's rate. Travel sense (travel-sense.ts) may open it in the day's currency.

/** What Add was opened for: a new entry, on `accountId` when it's that account's page */
export interface AddRequest {
  accountId?: string;
  /** Which way it opens (an account's Transfer), over a kept draft's */
  kind?: TransactionKind;
  /**
   * The account was asked for by name (an account's Add here or Transfer): it's in From
   * over a kept draft's, the rest of the draft kept
   */
  fromHere?: boolean;
}

export default function AddEntry({
  open,
  onClose,
}: {
  open: AddRequest | null;
  onClose: () => void;
}) {
  const isDesktop = useIsDesktop() === true;
  // Back closes it on phones and tablets, keeping the draft
  useBackDismiss(open != null, onClose, { tablets: true });
  // Focus goes back to Add or New entry once it closes, unless it went somewhere since
  const root = useReturnFocus(open != null);

  return (
    <Modal.Root
      ref={root}
      opened={open != null}
      returnFocus={false}
      onClose={onClose}
      fullScreen={!isDesktop}
      size={560}
      // A computer's opens 72px down the page, over a darker scrim
      yOffset={72}
      closeOnEscape={false}
      classNames={{ content: isDesktop ? classes.dialog : classes.screen, body: classes.body }}
      transitionProps={{ duration: isDesktop ? 150 : 0 }}
    >
      <Modal.Overlay
        backgroundOpacity={isDesktop ? 0.5 : 0.38}
        color="#0f1012"
      />
      <Modal.Content aria-label={isDesktop ? undefined : 'New entry'}>
        <Modal.Body>
          {/* A fresh form each time it opens, from the draft if one was left */}
          {open != null && (
            <AddForm
              request={open}
              desktop={isDesktop}
              onDone={onClose}
            />
          )}
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
}

/** Closes Add; with something typed it says the draft is kept */
const CloseButton = ({ onClose, keeps }: { onClose: () => void; keeps: boolean }) => (
  <button
    type="button"
    className={classes.close}
    aria-label={keeps ? 'Keep draft and close' : 'Close'}
    onClick={onClose}
  >
    <CloseIcon
      size={20}
      aria-hidden
    />
  </button>
);

const KINDS: { value: TransactionKind; label: string }[] = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
];

const KEYS: { key: KeypadKey; label: string; name: string; look?: 'fn' | 'op' | 'eq' }[] = [
  { key: '1', label: '1', name: '1' },
  { key: '2', label: '2', name: '2' },
  { key: '3', label: '3', name: '3' },
  { key: 'delete', label: '⌫', name: 'Delete, hold to clear', look: 'fn' },
  { key: '4', label: '4', name: '4' },
  { key: '5', label: '5', name: '5' },
  { key: '6', label: '6', name: '6' },
  { key: '×', label: '×', name: 'Times', look: 'op' },
  { key: '7', label: '7', name: '7' },
  { key: '8', label: '8', name: '8' },
  { key: '9', label: '9', name: '9' },
  { key: '−', label: '−', name: 'Minus', look: 'op' },
  { key: '.', label: '.', name: 'Decimal point', look: 'fn' },
  { key: '0', label: '0', name: '0' },
  { key: '=', label: '=', name: 'Work it out', look: 'eq' },
  { key: '+', label: '+', name: 'Plus', look: 'op' },
];

/** How long Delete is held to clear the amount */
const HOLD_MS = 500;
/** How long after a key's press the click it brings is the same tap, not another */
const PRESS_CLICK_MS = 2000;

const NO_DESTINATION = 'Add another account to move money to';
const BAD_DAY = 'Pick a day from 2000 up to a year from today';
const REPEATS: { value: Schedule | ''; label: string }[] = [
  { value: '', label: "Doesn't repeat" },
  { value: 'monthly', label: 'Monthly' },
  { value: 'weekly', label: 'Weekly' },
];
/** A phone's Repeat, as its row and sheet say it */
const PHONE_REPEATS: { value: Schedule | ''; label: string }[] = [
  { value: '', label: 'Never' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'weekly', label: 'Weekly' },
];

/**
 * What's open over or under the entry; `today` is the day's currency, from travel sense;
 * `day`, `repeat` and `payee` are a phone's sheets for its row of three
 */
type Picking =
  | 'from'
  | 'to'
  | 'category'
  | 'currency'
  | 'today'
  | 'day'
  | 'repeat'
  | 'payee'
  | null;

function AddForm({
  request,
  desktop,
  onDone,
}: {
  request: AddRequest;
  desktop: boolean;
  onDone: () => void;
}) {
  const homeCurrency = useCurrency();
  const { accounts } = useAccounts();
  const { categories, tree } = useCategories();
  const { profile } = useProfile();
  const email = profile?.email ?? null;
  const settings = profile?.settings;
  const [remembered] = useState(() => lastUsed(email));
  const [draft] = useState(() => readDraft(email));

  const [kind, setKind] = useState<TransactionKind>(request.kind ?? draft?.kind ?? 'expense');
  const [keypad, setKeypad] = useState<Keypad>(
    draft == null ? EMPTY_KEYPAD : { expr: draft.expr, fresh: false, tooMuch: false },
  );
  const [accountId, setAccountId] = useState<string | null>(
    request.fromHere ? request.accountId ?? null : draft?.accountId ?? null,
  );
  const [toAccountId, setToAccountId] = useState<string | null>(draft?.toAccountId ?? null);
  const [picked, setPicked] = useState<Partial<Record<CategoryKind, string>>>(() => {
    const kindOf = draft == null ? null : categoryKindFor(draft.kind);
    return kindOf != null && draft?.categoryId != null ? { [kindOf]: draft.categoryId } : {};
  });
  const [made, setMade] = useState<NewCategory | null>(draft?.newCategory ?? null);
  const [payee, setPayee] = useState(draft?.payee ?? '');
  const [note, setNote] = useState(draft?.note ?? '');
  // A phone's layout (the note in the card, the day, Repeat and payee as a row of three),
  // and a short phone's, without the chips. Both are decided as Add opens, so the browser's
  // bars or the keyboard changing the height never take away a field being typed in;
  // tablets keep their own.
  const mobile = useIsMobile() === true;
  const shortScreen = useIsShort() === true;
  const [phone] = useState(mobile && !desktop);
  const [short] = useState(mobile && shortScreen && !desktop);
  // A phone's or tablet's Payee sheet opens with the keyboard up when there's nothing to pick from
  const payeeField = useRef<HTMLInputElement>(null);
  // A tablet's or computer's Payee button, which focus goes back to as its picker closes
  const payeeButton = useRef<HTMLButtonElement>(null);
  // A phone's Add, put back in place under its sheets once the keyboard goes
  const phoneRoot = useRef<HTMLDivElement>(null);
  const [date, setDate] = useState<string | null>(draft?.date ?? null);
  // Ask for a time: the time Add was opened, until another is typed; what the day says is
  // what's saved
  const askForTime = settings?.askForTime === true;
  const [time, setTime] = useState(() => toTimeInput(new Date()));
  const [timeTyped, setTimeTyped] = useState(time);
  const [repeat, setRepeat] = useState<Schedule | ''>(draft?.repeat ?? '');
  // The currency it's typed in: the draft's, else the day's (travel sense), else the home one
  const others = (settings?.otherCurrencies ?? []).filter((c) => c !== homeCurrency);
  const [travel, setTravel] = useState(() =>
    travelCurrency({
      email,
      home: homeCurrency,
      others,
      on: settings?.travelSense !== false,
      today: toDateInput(new Date()),
    }),
  );
  const [typedIn, setTypedIn] = useState(draft?.currency ?? travel ?? homeCurrency);
  const [showRate, setShowRate] = useState(false);
  const [picking, setPicking] = useState<Picking>(
    draft == null && settings?.startWith === 'category' ? 'category' : null,
  );
  const [showDate, setShowDate] = useState(false);
  // Add account, over a transfer with nowhere to go; the one made is where it goes
  const [addingAccount, setAddingAccount] = useState(false);
  const [showRepeat, setShowRepeat] = useState(false);
  const ids = { hint: useId(), way: useId(), day: useId(), used: useId(), payee: useId() };
  // A computer's For row, where the category is typed while its list is open
  const [forSlot, setForSlot] = useState<HTMLElement | null>(null);
  // A phone's entry under a list's sheet takes no focus or taps until the sheet closes, and
  // takes them again before the next frame is drawn, so a tap right after a pick counts
  const phoneForm = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    phoneForm.current?.toggleAttribute('inert', picking != null);
  }, [picking]);
  // While an entry is being typed, the history's download waits, so no page kept on the device
  // holds up a key
  useEffect(() => holdBackHistory(), []);
  // Payee's picker closed, however it was, the keyboard carries on from Payee
  const pickedBefore = useRef<Picking>(picking);
  useEffect(() => {
    if (pickedBefore.current === 'payee' && picking == null && !phone) payeeButton.current?.focus();
    pickedBefore.current = picking;
  }, [picking, phone]);

  // Back closes a phone's list first, then Add
  useBackDismiss(!desktop && picking != null, () => setPicking(null), { tablets: true });
  useKeyboardSettle(phoneRoot, phone);

  // Accounts: the page's own, else the one set to use, else the one used last, else the first
  const running = (accounts ?? []).filter((a) => !a.archived);
  const runningOne = (id: string | null | undefined) => running.find((a) => a.id === id);
  const fromDefault =
    runningOne(request.accountId) ?? runningOne(settings?.defaultAccountId) ?? undefined;
  const fromRemembered = fromDefault == null ? runningOne(remembered.accountId) : undefined;
  const account = runningOne(accountId) ?? fromDefault ?? fromRemembered ?? running[0];
  const lastUsedHint =
    account != null && fromRemembered?.id === account.id && runningOne(accountId) == null;
  const destinations = running.filter((a) => a.id !== account?.id);
  const toAccount =
    destinations.find((a) => a.id === toAccountId) ??
    destinations.find((a) => a.id === remembered.toAccountId) ??
    destinations[0];
  const currency = account?.currency ?? homeCurrency;
  const elsewhere = typedIn !== currency;
  const rate = useRate(typedIn, currency, { enabled: elsewhere });
  const quote = elsewhere ? rate.data ?? null : null;
  const suggestions = useSuggestions(
    settings?.suggestAsYouType === true ? account?.id ?? null : null,
  );

  // Categories: a new one being made, else the one picked, else the one used last, else the first
  const transfer = kind === 'transfer';
  const categoryKind = categoryKindFor(kind);
  const nodes = categoryKind == null ? [] : tree?.listed[categoryKind] ?? [];
  const listed = listedCategories(nodes);
  const listedOne = (id: string | null | undefined) => listed.find((c) => c.id === id);
  const category =
    categoryKind == null
      ? undefined
      : listedOne(picked[categoryKind]) ??
        listedOne(remembered.categoryIds[categoryKind]) ??
        listed[0];
  const madeParent = made == null ? null : nodes.find((n) => n.id === made.parentId);
  const newCategory = made != null && (made.parentId == null || madeParent != null) ? made : null;
  const categoryId = newCategory?.id ?? category?.id;
  const recentIds = categoryKind == null ? [] : recentCategoryIds(email, categoryKind);
  const recent = categoryKind == null ? [] : recentCategories(recentIds, nodes);
  // Only the ones actually picked, for a phone's Recent row over the category lists
  const lately = recent.filter((c) => recentIds.includes(c.id));

  // The day: Today unless another was picked, read afresh each time it's drawn
  const today = toDateInput(new Date());
  const day = date ?? today;
  const dayOk = isEntryDayInput(day);
  const dateShown = showDate || !dayOk;
  const total = totalCents(keypad.expr);
  // In another currency: what it comes to in the home one, at the rate this device has
  const estimate =
    !elsewhere || total <= 0
      ? null
      : quote == null
        ? null
        : Math.max(1, convertCents(total, quote.rate));
  // Offline with no rate on this device (a pair never asked for here): saved as typed, its
  // conversion pending until the server makes it at the entry's own day's rate. Only for
  // want of a connection: online, a rate that can't be had still stops Add. Not for a
  // repeating one, whose amount is needed as it's set up.
  const conversionPending =
    elsewhere &&
    total > 0 &&
    quote == null &&
    repeat === '' &&
    (rate.fetchStatus === 'paused' || (rate.isError && isOffline()));
  const rateReason =
    !elsewhere || total <= 0
      ? null
      : quote == null
        ? conversionPending
          ? null
          : `Needs a rate for ${typedIn}`
        : estimate! > MAX_TRANSACTION_CENTS
          ? `Comes to more than ${MAX_TRANSACTION.toLocaleString('en')} ${currency}`
          : null;
  // Typed in another currency it may go past the home one's limit, up to its own; switched
  // back, a figure past the home one's is too much
  const typedLimit = elsewhere ? MAX_TYPED_CENTS : MAX_TRANSACTION_CENTS;
  const tooMuchText = elsewhere ? limitText(MAX_TYPED_CENTS) : LIMIT_TEXT;
  const tooMuch = keypad.tooMuch || Math.abs(total) > typedLimit;
  const reason = tooMuch ? tooMuchText : total <= 0 ? null : !dayOk ? BAD_DAY : rateReason;
  const label = reason ?? saveLabel(kind, keypad, typedIn, currency);
  const savable =
    !tooMuch &&
    total > 0 &&
    dayOk &&
    rateReason == null &&
    account != null &&
    (transfer ? toAccount != null : categoryId != null);

  // What's typed is kept as it changes, so Close, Back and Esc all keep it; an Add with
  // nothing typed in it keeps none, so what was used last still decides next time
  const typedSomething =
    keypad.expr !== '' ||
    payee.trim() !== '' ||
    note.trim() !== '' ||
    made != null ||
    date != null ||
    repeat !== '';
  // A currency picked alone isn't kept: next time opens as it would
  const kept: AddDraft = {
    kind,
    expr: keypad.expr,
    accountId: runningOne(accountId)?.id ?? null,
    toAccountId: transfer ? destinations.find((a) => a.id === toAccountId)?.id ?? null : null,
    categoryId: categoryKind == null ? null : listedOne(picked[categoryKind])?.id ?? null,
    newCategory,
    payee,
    ...(note !== '' && { note }),
    date: dayOk ? date : null,
    repeat,
    ...(typedIn !== homeCurrency && { currency: typedIn }),
  };
  const keptText = JSON.stringify(kept);
  const saved = useRef(false);
  useEffect(() => {
    if (saved.current) return;
    if (typedSomething) keepDraft(email, JSON.parse(keptText) as AddDraft);
    else dropDraft(email);
  }, [email, keptText, typedSomething]);

  const pickKind = (next: TransactionKind) => {
    setKind(next);
    setMade(null);
  };
  const pickCategory = (id: string) => {
    if (categoryKind != null) setPicked((before) => ({ ...before, [categoryKind]: id }));
    setMade(null);
    setPicking(null);
  };

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!savable || account == null) return;
    const fields = {
      kind,
      accountId: account.id,
      toAccountId: transfer ? toAccount?.id ?? null : null,
      amountCents: total,
      categoryId: transfer ? null : categoryId ?? null,
      payee: readOptionalText(payee, MAX_PAYEE) ?? null,
      note: readOptionalText(note, MAX_NOTE) ?? null,
      date: day,
      ...(askForTime && { time }),
    };
    const changes: LedgerChange[] = [];
    if (!transfer && newCategory != null && categoryKind != null) {
      changes.push({
        op: 'addCategory',
        category: {
          id: newCategory.id,
          name: newCategory.name,
          kind: categoryKind,
          parentId: newCategory.parentId,
        },
      });
    }
    changes.push({ op: 'addTransaction', transaction: { id: newId(), ...fields } });
    if (repeat !== '') {
      // From its day, first due on the next one after the person's today
      const repeatDay = dayFor(repeat, day);
      changes.push({
        op: 'addRecurring',
        recurring: {
          id: newId(),
          kind,
          accountId: fields.accountId,
          toAccountId: fields.toAccountId,
          amountCents: fields.amountCents,
          categoryId: fields.categoryId,
          payee: fields.payee,
          schedule: repeat,
          day: repeatDay,
          startDate: day,
          // The next one after this entry's day, which may be ahead of today
          nextDue: nextAfter(repeat, repeatDay, day > today ? day : today),
        },
      });
    }
    if (!elsewhere) change(...changes);
    else {
      // Sent as typed; shown until saved at the rate this device has, saying what was typed,
      // or with no rate here, at nothing and marked as pending
      const original: Original =
        quote == null
          ? {
              currency: typedIn,
              cents: total,
              rate: 0,
              source: 'wise',
              at: Date.parse(`${day}T12:00:00Z`),
              day,
              pending: true,
            }
          : {
              currency: typedIn,
              cents: total,
              rate: quote.rate,
              source: quote.source,
              at: quote.fetchedAt,
              ...(quote.day != null && { day: quote.day }),
            };
      const shownCents = quote == null ? 0 : estimate!;
      const shown = changes.map((c): LedgerChange => {
        if (c.op === 'addTransaction') {
          return {
            ...c,
            transaction: {
              ...c.transaction,
              amountCents: shownCents,
              original,
            } as typeof c.transaction,
          };
        }
        if (c.op === 'addRecurring') {
          return { ...c, recurring: { ...c.recurring, amountCents: shownCents } };
        }
        return c;
      });
      changeTyped(typedIn, changes, shown);
    }
    noteEntryCurrency(email, today, typedIn);
    if (fields.toAccountId != null) rememberUsed(email, { toAccountId: fields.toAccountId });
    else if (categoryKind != null && fields.categoryId != null) {
      rememberUsed(email, {
        accountId: account.id,
        kind: categoryKind,
        categoryId: fields.categoryId,
      });
    }
    saved.current = true;
    dropDraft(email);
    // A phone gives a short tap to say it's saved, as selecting entries does
    if (phone && typeof navigator.vibrate === 'function') navigator.vibrate(10);
    onDone();
  };

  // Discard draft: closes Add with nothing kept, so it opens fresh, and Undo puts it back
  const discard = () => {
    const was = JSON.parse(keptText) as AddDraft;
    saved.current = true;
    dropDraft(email);
    onDone();
    // Undo brings it back unless a newer draft has been kept since
    showUndo('Draft discarded', () => {
      if (readDraft(email) == null) keepDraft(email, was);
      else showRefusal("A newer draft is kept, so the discarded one can't come back");
    });
  };
  // Says that what's typed is kept, and how to throw it away
  const draftLine = typedSomething && (
    <div className={classes.draftLine}>
      <span>{draft != null ? 'Draft kept from last time' : 'Kept as a draft until saved'}</span>
      <button
        type="button"
        className={classes.discard}
        onClick={discard}
      >
        Discard draft
      </button>
    </div>
  );

  // Esc closes what's open in Add first, then Add, keeping the draft
  const onKeyDown = (e: KeyboardEvent) => {
    // Add account's own keys are its own (its dialog is drawn inside Add)
    if (e.key !== 'Escape' || addingAccount) return;
    e.preventDefault();
    e.stopPropagation();
    if (picking != null) setPicking(null);
    else if (showRepeat) setShowRepeat(false);
    else onDone();
  };

  const forLabel =
    newCategory != null
      ? madeParent != null
        ? `${madeParent.name} › ${newCategory.name}`
        : newCategory.name
      : category?.fullName ?? 'No category';
  const forDot = categoryColour(categories ?? [], madeParent?.id ?? category?.id ?? '');

  const accountPicker = (which: 'from' | 'to') => {
    const list = which === 'from' ? running : destinations;
    const chosen = which === 'from' ? account : toAccount;
    const name = which === 'to' ? 'To' : kind === 'income' ? 'Into' : 'From';
    return (
      <Picker
        page={!desktop}
        title={name}
        onBack={() => setPicking(null)}
      >
        <div
          role="radiogroup"
          aria-label={name}
          className={classes.pickCard}
        >
          {list.map((a) => (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={a.id === chosen?.id}
              aria-label={`${a.name} ${balanceText(a)}`}
              className={`${classes.option} ${a.id === chosen?.id ? classes.optionOn : ''}`}
              onClick={() => {
                if (which === 'from') setAccountId(a.id);
                else setToAccountId(a.id);
                setPicking(null);
              }}
            >
              <span className={classes.optionText}>{a.name}</span>
              <span className={classes.why}>{balanceText(a)}</span>
            </button>
          ))}
        </div>
      </Picker>
    );
  };

  const categoryPicker =
    categoryKind == null ? null : (
      <CategoryPicker
        kind={categoryKind}
        categories={categories ?? []}
        nodes={nodes}
        recent={recent}
        lately={lately}
        payee={payee}
        accountId={account?.id ?? null}
        current={newCategory?.id ?? category?.id ?? null}
        page={!desktop}
        phone={phone}
        inputSlot={forSlot}
        onPick={pickCategory}
        onCreate={(next) => {
          // Saved at once through the ledger, so it's listed everywhere straight away (and
          // kept to send offline); the entry then picks it like any other
          const id = newId();
          change({
            op: 'addCategory',
            category: { id, name: next.name, kind: categoryKind, parentId: next.parentId },
          });
          pickCategory(id);
        }}
        onBack={() => setPicking(null)}
      />
    );
  // Every currency, the person's own first, then the ones used today on this device; picking
  // one for the day (travel sense) keeps it
  const yours = [currency, ...others];
  const usedToday = todaysEntryCurrencies(email, today).filter((c) => !yours.includes(c));
  const pickCurrency = (code: string) => {
    if (picking === 'today') {
      pickTodaysCurrency(email, today, code);
      setTravel(code === currency ? null : code);
    }
    setTypedIn(code);
    setShowRate(false);
    setPicking(null);
  };
  const currencyPicker = (
    <Picker
      page={!desktop}
      title={picking === 'today' ? 'Today’s currency' : 'Currency'}
      onBack={() => setPicking(null)}
    >
      <CurrencyList
        groups={[
          ['Yours', yours],
          ...(usedToday.length > 0 ? [['Used today', usedToday] as [string, string[]]] : []),
          [
            'All currencies',
            ENTRY_CURRENCIES.filter((c) => !yours.includes(c) && !usedToday.includes(c)),
          ],
        ]}
        current={typedIn}
        onPick={pickCurrency}
      />
    </Picker>
  );
  const pickerShown =
    picking === 'category'
      ? categoryPicker
      : picking === 'currency' || picking === 'today'
        ? currencyPicker
        : picking === 'from' || picking === 'to'
          ? accountPicker(picking)
          : null;

  const rows = transfer ? (
    <>
      <Row
        k="From"
        value={account?.name ?? ''}
        hint={account == null ? '' : balanceText(account)}
        onClick={() => setPicking(picking === 'from' ? null : 'from')}
      />
      {desktop && picking === 'from' && pickerShown}
      {toAccount == null ? (
        <div className={classes.rowNote}>
          <span>{NO_DESTINATION}</span>
          <button
            type="button"
            className={classes.noteAction}
            onClick={() => setAddingAccount(true)}
          >
            Add account
          </button>
        </div>
      ) : (
        <Row
          k="To"
          value={toAccount.name}
          hint={balanceText(toAccount)}
          onClick={() => setPicking(picking === 'to' ? null : 'to')}
        />
      )}
      {desktop && picking === 'to' && pickerShown}
    </>
  ) : (
    <>
      <Row
        k={kind === 'income' ? 'Into' : 'From'}
        value={account?.name ?? ''}
        hint={lastUsedHint ? 'last used' : ''}
        onClick={() => setPicking(picking === 'from' ? null : 'from')}
      />
      {desktop && picking === 'from' && pickerShown}
      {desktop && picking === 'category' ? (
        // Typed into in place (R-Desk-Add-Pick)
        <div
          className={classes.row}
          data-row
          data-focus
        >
          <span className={classes.k}>{kind === 'income' ? 'From' : 'For'}</span>
          <span
            ref={setForSlot}
            className={classes.v}
          />
          <ForwardIcon
            size={16}
            aria-hidden
            className={classes.caret}
          />
        </div>
      ) : (
        <Row
          k={kind === 'income' ? 'From' : 'For'}
          value={forLabel}
          dot={forDot}
          onClick={() => setPicking(picking === 'category' ? null : 'category')}
        />
      )}
    </>
  );

  const shownCurrency = elsewhere ? typedIn : currencySymbol(currency);
  const pill = (
    <CurrencyPill
      label={`${kind === 'income' ? '+ ' : ''}${shownCurrency}`}
      onOpen={() => setPicking('currency')}
      listOpen={picking === 'currency' || picking === 'today'}
    />
  );

  // Under the figure: what an amount in another currency comes to, or the day's currency
  const quoteDay = quote == null ? '' : rateDate(quote.fetchedAt, quote.day);
  // An earlier day's entry is saved at that day's rate, which may differ
  const savedAt = day === today ? '' : `, saved at the rate of ${shortDay(day)}`;
  const lines =
    elsewhere && total > 0 ? (
      <div className={classes.rateLines}>
        {conversionPending ? (
          <span className={classes.rateHint}>
            {`Conversion pending: converted at the rate of ${shortDay(day)} once online`}
          </span>
        ) : quote == null ? (
          !rate.isPending && (
            <span className={classes.rateHint}>
              {`No rate for ${typedIn} yet. Connect to fetch one.`}
            </span>
          )
        ) : (
          <button
            type="button"
            className={classes.rateHint}
            aria-expanded={showRate}
            onClick={() => setShowRate((shown) => !shown)}
          >
            {`about ${formatMoney(estimate!, currency)} at ${
              quote.fromDevice ? 'the last rate known' : "today's rate"
            }${savedAt}`}
          </button>
        )}
        {showRate && quote != null && (
          <span className={classes.rateDetail}>
            {`1 ${typedIn} = ${Number(quote.rate.toPrecision(6))} ${currency}, from ${
              SOURCE_NAMES[quote.source]
            }${quote.fromDevice ? ` on ${quoteDay}` : ''}`}
          </span>
        )}
      </div>
    ) : travel != null && typedIn === travel && keypad.expr === '' ? (
      <div className={classes.rateLines}>
        <button
          type="button"
          className={classes.rateHint}
          onClick={() => setPicking('today')}
        >
          {`In ${travel} today. Tap to change.`}
        </button>
      </div>
    ) : null;

  const status = (
    <div
      role="status"
      aria-live="polite"
      aria-label={`Amount, ${shownCurrency} ${centsShown(total)}${
        tooMuch ? `. ${tooMuchText}` : ''
      }`}
      className={desktop ? classes.deskStatus : classes.amount}
    >
      <span className={classes.expression}>{expressionLine(keypad.expr)}</span>
      <span className={classes.figure}>
        {/* A computer's pill sits beside the field, outside its label; the figure still says
            its currency */}
        {desktop ? (
          <span className="sr-only">{`${kind === 'income' ? '+ ' : ''}${shownCurrency}`}</span>
        ) : (
          pill
        )}
        <span
          data-amount
          className={classes.number}
          data-tone={
            total < 0 ? 'neg' : kind === 'income' ? 'pos' : keypad.expr === '' ? 'empty' : 'ink'
          }
        >
          {desktop && keypad.expr === '' ? '0.00' : amountShown(keypad)}
        </span>
      </span>
      {/* A refused key is said as well as shown on Save: the live region speaks its content */}
      {tooMuch && <span className="sr-only">{tooMuchText}</span>}
    </div>
  );

  const chips =
    !transfer && !(desktop && picking === 'category') ? (
      <div
        role="radiogroup"
        aria-label="Recent categories"
        className={classes.recent}
      >
        {recent.map((c) => {
          const on = newCategory == null && c.id === category?.id;
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={on}
              title={c.fullName}
              className={`${classes.chip} ${on ? classes.chipOn : ''}`}
              onClick={() => pickCategory(c.id)}
            >
              <span
                className={classes.dot}
                style={{ background: categoryColour(categories ?? [], c.id) }}
              />
              {c.name}
            </button>
          );
        })}
      </div>
    ) : null;

  // The payees used before that hold what's typed, the latest first
  const typedPayee = payee.trim().toLowerCase();
  const usedBefore = (suggestions ?? []).filter((name) => name.toLowerCase().includes(typedPayee));
  // On a computer the search takes the typing at once. Elsewhere, with nothing to pick from,
  // typing is all there is to do: the keyboard comes up at once; otherwise it waits for a tap
  // on the field, so the payees used before stay in sight.
  const typeAtOnce = picking === 'payee' && !desktop && usedBefore.length === 0;
  useEffect(() => {
    if (typeAtOnce) payeeField.current?.focus();
    // Only as the sheet opens, not as what's typed narrows the list to nothing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picking]);
  const payeeSearch = (
    <label className={classes.searchBox}>
      <SearchIcon
        size={18}
        aria-hidden
      />
      <input
        ref={payeeField}
        className={classes.sheetSearch}
        aria-label="Payee"
        placeholder="Who was paid"
        value={payee}
        maxLength={MAX_PAYEE}
        autoComplete="off"
        autoCapitalize="words"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="done"
        data-autofocus={desktop || undefined}
        onChange={(e) => setPayee(e.currentTarget.value)}
        onKeyDown={(e) => {
          // Done (Enter) takes what's typed back to the entry
          if (e.key === 'Enter') {
            e.preventDefault();
            setPicking(null);
          }
        }}
      />
    </label>
  );
  const payeeList = usedBefore.length > 0 && (
    <section className={classes.pickSection}>
      <p
        id={ids.used}
        className={classes.pickLabel}
      >
        Used before
      </p>
      <div
        role="group"
        aria-labelledby={ids.used}
        className={classes.pickCard}
      >
        {usedBefore.map((name) => (
          <button
            key={name}
            type="button"
            className={`${classes.option} ${
              name.toLowerCase() === typedPayee ? classes.optionOn : ''
            }`}
            onClick={() => {
              setPayee(name);
              setPicking(null);
            }}
          >
            {name}
          </button>
        ))}
      </div>
    </section>
  );
  // A tablet's or computer's Payee, beside Today and Repeat: the payee chosen, or Payee
  const payeeOption = (
    <button
      ref={payeeButton}
      type="button"
      className={classes.opt}
      aria-label={payee.trim() === '' ? 'Payee' : `Payee ${payee.trim()}`}
      aria-haspopup="dialog"
      aria-expanded={picking === 'payee'}
      onClick={() => setPicking(picking === 'payee' ? null : 'payee')}
    >
      <PersonIcon
        size={16}
        aria-hidden
      />
      <span className={classes.optText}>{payee.trim() === '' ? 'Payee' : payee.trim()}</span>
    </button>
  );

  const options = (
    <>
      <div className={classes.options}>
        <button
          type="button"
          className={classes.opt}
          aria-expanded={dateShown}
          onClick={() => setShowDate((shown) => !shown)}
        >
          <CalendarIcon
            size={16}
            aria-hidden
          />
          {dayOk ? dayHeading(day) : 'Day'}
          {askForTime && dayOk && `, ${clockText(time)}`}
        </button>
        <button
          type="button"
          className={classes.opt}
          aria-expanded={showRepeat}
          onClick={() => setShowRepeat((shown) => !shown)}
        >
          <RepeatIcon
            size={16}
            aria-hidden
          />
          {REPEATS.find((r) => r.value === repeat && r.value !== '')?.label ?? 'Repeat'}
        </button>
        {desktop ? (
          <Popover
            opened={picking === 'payee'}
            onChange={(opened) => setPicking(opened ? 'payee' : null)}
            // Over the row, from Payee's edge, so it stays inside the dialog
            position="top-start"
            offset={6}
            width={320}
            withinPortal={false}
            trapFocus
            returnFocus={false}
            closeOnEscape={false}
            // Open at once, so what's typed straight after goes into its search
            transitionProps={{ duration: 0 }}
          >
            <Popover.Target>{payeeOption}</Popover.Target>
            <Popover.Dropdown
              aria-labelledby={ids.payee}
              className={classes.payeePop}
            >
              <h2
                id={ids.payee}
                className="sr-only"
              >
                Payee
              </h2>
              {payeeSearch}
              {payeeList}
            </Popover.Dropdown>
          </Popover>
        ) : (
          payeeOption
        )}
      </div>
      {dateShown && (
        <label className={classes.dateRow}>
          <span>Date</span>
          <input
            type="date"
            className={classes.input}
            aria-label="Date"
            aria-invalid={!dayOk || undefined}
            aria-describedby={dayOk ? undefined : ids.day}
            value={day}
            min="2000-01-01"
            max={lastEntryDay()}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setDate(value === today ? null : value);
            }}
          />
        </label>
      )}
      {!dayOk && (
        <p
          id={ids.day}
          role="alert"
          className={classes.fieldError}
        >
          {BAD_DAY}
        </p>
      )}
      {dateShown && askForTime && (
        <label className={classes.dateRow}>
          <span>Time</span>
          <input
            type="time"
            className={classes.input}
            aria-label="Time"
            value={timeTyped}
            onChange={(e) => {
              // Cleared part way while typing: the time stays as it was until it's whole
              const typed = e.currentTarget.value;
              setTimeTyped(typed);
              if (/^\d{2}:\d{2}$/.test(typed)) setTime(typed);
            }}
          />
        </label>
      )}
      {showRepeat && (
        <div
          role="radiogroup"
          aria-label="Repeat"
          className={classes.repeat}
        >
          {REPEATS.map((r) => (
            <button
              key={r.value}
              type="button"
              role="radio"
              aria-checked={r.value === repeat}
              className={`${classes.chip} ${r.value === repeat ? classes.chipOn : ''}`}
              onClick={() => {
                setRepeat(r.value);
                setShowRepeat(false);
              }}
            >
              {r.label}
            </button>
          ))}
        </div>
      )}
    </>
  );

  // A computer's hint by the amount asks for one; its Save just says Save until then
  const askForAmount = label === 'Type an amount';
  const save = (
    <button
      type="submit"
      className={desktop ? classes.saveSmall : classes.save}
      aria-disabled={!savable}
    >
      {desktop && askForAmount ? 'Save' : label}
      {desktop && <Key>Enter</Key>}
    </button>
  );

  const way = (
    <div
      role="radiogroup"
      aria-label="Which way"
      id={ids.way}
      className={classes.seg}
    >
      {KINDS.map((k) => (
        <button
          key={k.value}
          type="button"
          role="radio"
          aria-checked={k.value === kind}
          className={k.value === kind ? classes.segOn : undefined}
          onClick={() => pickKind(k.value)}
        >
          {k.label}
        </button>
      ))}
    </div>
  );

  // The note: typed in the card, under From and For
  const noteRow = (
    <label className={classes.row}>
      <span className={classes.k}>Note</span>
      <input
        className={classes.note}
        aria-label="Note"
        placeholder="Optional"
        value={note}
        maxLength={MAX_NOTE}
        autoComplete="off"
        autoCapitalize="sentences"
        enterKeyHint="done"
        onChange={(e) => setNote(e.currentTarget.value)}
        onKeyDown={(e) => {
          // Enter saves, as in any form, but only what can be saved; else, on a touch
          // screen, it puts the keyboard away
          if (e.key === 'Enter' && !savable) {
            e.preventDefault();
            if (!desktop) e.currentTarget.blur();
          }
        }}
      />
    </label>
  );

  // A phone's day, Repeat and payee: a row of three, each saying what it holds
  const repeatText = PHONE_REPEATS.find((r) => r.value === repeat)?.label ?? 'Never';
  const dayText = dayOk
    ? `${dayHeading(day)}${askForTime ? `, ${clockText(time)}` : ''}`
    : 'Pick a day';
  const moreRow = (
    <div className={classes.more}>
      <Cell
        k="Date"
        value={dayText}
        tone={dayOk ? undefined : 'neg'}
        icon={
          <CalendarIcon
            size={16}
            aria-hidden
          />
        }
        onClick={() => setPicking('day')}
      />
      <Cell
        k="Repeat"
        value={repeatText}
        tone={repeat === '' ? 'quiet' : undefined}
        icon={
          <RepeatIcon
            size={16}
            aria-hidden
          />
        }
        onClick={() => setPicking('repeat')}
      />
      <Cell
        k="Payee"
        value={payee.trim() === '' ? 'Optional' : payee.trim()}
        tone={payee.trim() === '' ? 'quiet' : undefined}
        icon={
          <PersonIcon
            size={16}
            aria-hidden
          />
        }
        onClick={() => setPicking('payee')}
      />
    </div>
  );

  const daySheet = (
    <Picker
      page
      fit
      title="Date"
      onBack={() => setPicking(null)}
    >
      <div className={classes.pickCard}>
        <label className={classes.sheetRow}>
          <span>Date</span>
          <input
            type="date"
            className={classes.sheetInput}
            aria-label="Date"
            aria-invalid={!dayOk || undefined}
            aria-describedby={dayOk ? undefined : ids.day}
            value={day}
            min="2000-01-01"
            max={lastEntryDay()}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setDate(value === today ? null : value);
            }}
          />
        </label>
        {askForTime && (
          <label className={classes.sheetRow}>
            <span>Time</span>
            <input
              type="time"
              className={classes.sheetInput}
              aria-label="Time"
              value={timeTyped}
              onChange={(e) => {
                // Cleared part way while typing: the time stays as it was until it's whole
                const typed = e.currentTarget.value;
                setTimeTyped(typed);
                if (/^\d{2}:\d{2}$/.test(typed)) setTime(typed);
              }}
            />
          </label>
        )}
      </div>
      {!dayOk && (
        <p
          id={ids.day}
          role="alert"
          className={classes.fieldError}
        >
          {BAD_DAY}
        </p>
      )}
    </Picker>
  );
  const repeatSheet = (
    <Picker
      page
      fit
      title="Repeat"
      onBack={() => setPicking(null)}
    >
      <div
        role="radiogroup"
        aria-label="Repeat"
        className={classes.pickCard}
      >
        {PHONE_REPEATS.map((r) => (
          <button
            key={r.value}
            type="button"
            role="radio"
            aria-checked={r.value === repeat}
            className={classes.option}
            onClick={() => {
              setRepeat(r.value);
              setPicking(null);
            }}
          >
            <span className={classes.optionText}>{r.label}</span>
            {r.value === repeat && (
              <CheckIcon
                size={18}
                aria-hidden
                className={classes.check}
              />
            )}
          </button>
        ))}
      </div>
    </Picker>
  );
  const payeeSheet = (
    <Picker
      page
      phone
      title="Payee"
      onBack={() => setPicking(null)}
      top={payeeSearch}
    >
      {payeeList}
    </Picker>
  );
  // A phone's sheets for its row of three, else the lists every layout has
  const sheetShown =
    picking === 'day'
      ? daySheet
      : picking === 'repeat'
        ? repeatSheet
        : picking === 'payee'
          ? payeeSheet
          : pickerShown;

  // Drawn outside the entry's form, so its own Save sends nothing of the entry's
  const accountForm = (
    <AccountForm
      open={addingAccount ? { account: null } : null}
      count={accounts?.length ?? 0}
      onClose={() => setAddingAccount(false)}
      onAdded={setToAccountId}
    />
  );

  if (desktop) {
    return (
      <>
        <form
          aria-label="Add a transaction"
          className={classes.deskForm}
          onSubmit={submit}
          onKeyDown={onKeyDown}
          noValidate
        >
          <div className={classes.dialogHeader}>
            <Modal.Title className={classes.dialogTitle}>New entry</Modal.Title>
            <CloseButton
              onClose={onDone}
              keeps={typedSomething}
            />
          </div>
          {draftLine}
          {way}
          {/* The currency and the figure are one field: what's typed is worked out as shown */}
          <div className={classes.deskTop}>
            <div
              role="group"
              aria-label="Amount and currency"
              className={classes.deskFigure}
            >
              {pill}
              <label className={classes.deskAmount}>
                <input
                  className={classes.amountField}
                  aria-label="Amount"
                  aria-describedby={ids.hint}
                  inputMode="decimal"
                  autoComplete="off"
                  value={keypad.expr}
                  data-autofocus={picking == null ? true : undefined}
                  onFocus={(e) => {
                    const end = e.currentTarget.value.length;
                    e.currentTarget.setSelectionRange(end, end);
                  }}
                  onChange={(e) =>
                    setKeypad(typeKeys(e.currentTarget.value, undefined, typedLimit))
                  }
                />
                {status}
              </label>
            </div>
            <span
              id={ids.hint}
              className={classes.hint}
            >
              {askForAmount ? 'Type an amount. Sums work: 8+4.5' : 'Sums work: 8+4.5'}
            </span>
          </div>
          {lines}
          {(picking === 'currency' || picking === 'today') && pickerShown}
          <div className={classes.fields}>
            {rows}
            {noteRow}
          </div>
          {picking === 'category' && pickerShown}
          {chips}
          {options}
          <div className={classes.deskFoot}>
            <button
              type="button"
              className={classes.cancel}
              onClick={onDone}
            >
              {typedSomething ? 'Keep draft' : 'Cancel'}
              <Key>Esc</Key>
            </button>
            {save}
          </div>
        </form>
        {accountForm}
      </>
    );
  }

  return (
    <div
      ref={phoneRoot}
      className={classes.phone}
      data-phone={phone || undefined}
      onKeyDown={onKeyDown}
    >
      <form
        aria-label="Add a transaction"
        className={classes.phoneForm}
        data-phone={phone || undefined}
        data-short={short || undefined}
        onSubmit={submit}
        // Under a list's sheet, it's out of reach until the sheet closes
        ref={phoneForm}
        aria-hidden={picking != null || undefined}
        noValidate
      >
        <div className={classes.top}>
          <CloseButton
            onClose={onDone}
            keeps={typedSomething}
          />
          {way}
          <span className={classes.headerSpace} />
        </div>
        {draftLine}
        {status}
        {lines}
        <div className={classes.fields}>
          {rows}
          {noteRow}
        </div>
        {phone ? (
          <>
            {!short && chips}
            {moreRow}
          </>
        ) : (
          <>
            {chips}
            {options}
          </>
        )}
        <div className={classes.bottom}>
          <KeypadKeys onPress={(key) => setKeypad((state) => press(state, key, typedLimit))} />
          {save}
        </div>
      </form>
      {sheetShown != null && (
        <>
          <div
            className={classes.scrim}
            aria-hidden
            onClick={() => setPicking(null)}
          />
          {sheetShown}
        </>
      )}
      {accountForm}
    </div>
  );
}

/** The figure's currency, with an arrow: a tap (or Alt+Down) opens every currency to pick from */
function CurrencyPill({
  label,
  onOpen,
  listOpen,
}: {
  label: string;
  onOpen: () => void;
  /** Every currency is open, from this pill or elsewhere */
  listOpen: boolean;
}) {
  return (
    <button
      type="button"
      className={classes.pill}
      // Named by what it shows first, so a voice saying it finds it
      aria-label={`${label}, currency`}
      aria-haspopup="listbox"
      aria-expanded={listOpen}
      aria-keyshortcuts="Alt+ArrowDown"
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.altKey && e.key === 'ArrowDown') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      {label}
      <DownIcon
        size={14}
        aria-hidden
        className={classes.pillArrow}
      />
    </button>
  );
}

/** One of From, For, Into or To: what it is now, tapped to change it */
function Row({
  k,
  value,
  hint = '',
  dot,
  onClick,
}: {
  k: string;
  value: string;
  hint?: string;
  dot?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={classes.row}
      aria-label={`${k} ${value}${hint === '' ? '' : ` ${hint}`}`}
      onClick={onClick}
    >
      <span className={classes.k}>{k}</span>
      <span className={classes.v}>
        {dot != null && (
          <span
            className={classes.dot}
            style={{ background: dot }}
          />
        )}
        <span className={classes.vText}>{value}</span>
      </span>
      {hint !== '' && <span className={classes.h}>{hint}</span>}
      <ForwardIcon
        size={16}
        aria-hidden
        className={classes.caret}
      />
    </button>
  );
}

/** One of a phone's Date, Repeat and Payee: its name over what it holds, tapped to change it */
function Cell({
  k,
  value,
  tone,
  icon,
  onClick,
}: {
  k: string;
  value: string;
  tone?: 'quiet' | 'neg';
  icon: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={classes.cell}
      aria-label={`${k} ${value}`}
      aria-haspopup="dialog"
      onClick={onClick}
    >
      <span className={classes.cellK}>
        {icon}
        {k}
      </span>
      <span
        className={classes.cellV}
        data-tone={tone}
      >
        {value}
      </span>
    </button>
  );
}

/** A list to pick from: a sheet over the entry on phones, open under its row on computers */
function Picker({
  page,
  phone = false,
  fit = false,
  title,
  top,
  onBack,
  children,
}: {
  page: boolean;
  /** A phone's: its header and `top` stay put as the list scrolls; a drag puts the keyboard away */
  phone?: boolean;
  /** A sheet only as tall as what's in it, from the foot of the screen */
  fit?: boolean;
  title: string;
  /** What stays at the top under the header, a search field say */
  top?: ReactNode;
  onBack: () => void;
  children: ReactNode;
}) {
  const heading = useId();
  if (!page) return <div className={classes.pickInline}>{children}</div>;
  return (
    <div
      className={fit ? `${classes.pickSheet} ${classes.pickSheetFit}` : classes.pickSheet}
      role="dialog"
      aria-labelledby={heading}
      onTouchMove={phone ? blurOnDrag : undefined}
    >
      <div className={phone ? classes.pickTop : classes.pickTopPlain}>
        <div className={classes.pickHeader}>
          <BackButton onClick={onBack}>Entry</BackButton>
          <h2 id={heading}>{title}</h2>
          <span className={classes.headerSpace} />
        </div>
        {top}
      </div>
      {children}
    </div>
  );
}

/**
 * The keypad: 1-2-3 on top as drawn (D9); Delete held clears. A key takes effect as the finger
 * or pointer goes down, so a finger that moves a little before lifting (which the browser
 * would no longer count as a tap) still types; the click that follows it is let go. A click
 * with no pointer press before it, from the keyboard's Enter or Space, types as before.
 */
function KeypadKeys({ onPress }: { onPress: (key: KeypadKey) => void }) {
  const holding = useRef<ReturnType<typeof setTimeout> | null>(null);
  // When a pointer last pressed a key, so the click it sends after is not counted again
  const pressedAt = useRef(-Infinity);
  const stop = () => {
    if (holding.current != null) clearTimeout(holding.current);
    holding.current = null;
  };
  useEffect(() => stop, []);
  return (
    <div
      role="group"
      aria-label="Keypad"
      className={classes.keypad}
    >
      {KEYS.map((k) => (
        <button
          key={k.key}
          type="button"
          aria-label={k.name}
          className={k.look == null ? classes.key : `${classes.key} ${classes[k.look]}`}
          onPointerDown={(e) => {
            // One finger at a time, and a mouse's main button only
            if (e.isPrimary === false || e.button > 0) return;
            pressedAt.current = e.timeStamp;
            onPress(k.key);
            if (k.key !== 'delete') return;
            stop();
            holding.current = setTimeout(() => onPress('clear'), HOLD_MS);
          }}
          onPointerUp={k.key === 'delete' ? stop : undefined}
          onPointerCancel={k.key === 'delete' ? stop : undefined}
          onPointerLeave={k.key === 'delete' ? stop : undefined}
          onClick={(e) => {
            // A pointer's click (detail 1 or more) came after its press, already typed
            if (e.detail > 0 && e.timeStamp - pressedAt.current < PRESS_CLICK_MS) return;
            onPress(k.key);
          }}
        >
          {k.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The payees used before, to suggest as the payee is typed (Suggest as you type): read for
 * the account Add is on, whose own come first; null while suggestions are off. Offline or
 * failing, there are none.
 */
function useSuggestions(accountId: string | null): string[] | null {
  const [payees, setPayees] = useState<string[]>([]);
  useEffect(() => {
    if (accountId == null) return;
    let current = true;
    api
      .getPayeeCategories(accountId)
      .then((answer) => current && setPayees(suggestedPayees(answer.payees)))
      .catch(() => current && setPayees([]));
    return () => {
      current = false;
    };
  }, [accountId]);
  return accountId == null ? null : payees;
}
