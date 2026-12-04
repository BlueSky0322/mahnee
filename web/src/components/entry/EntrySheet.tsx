import { Anchor, Button, Chip, Input, SegmentedControl, TextInput, Textarea } from '@mantine/core';
import { Trash } from '@phosphor-icons/react';
import { DownIcon, ForwardIcon } from '../ui/icons';
import type { FormEvent } from 'react';
import { useState } from 'react';
import type { LedgerChange, Transaction } from '@shared/api';
import type { CategoryKind } from '@shared/categories';
import type { TransactionKind } from '@shared/ledger';
import { MAX_NOTE, MAX_PAYEE, categoryKindFor, readOptionalText } from '@shared/ledger';
import type { Schedule } from '@shared/recurring';
import { dayFor, isSchedule, nextAfter } from '@shared/recurring';
import { MAX_TYPED_CENTS, convertCents } from '@shared/rates';
import { navigate } from '../../hooks/useRoute';
import { addAgain, change } from '../../ledger/ledger';
import { useAccounts, useCategories } from '../../ledger/useLedger';
import { useProfile, useCurrency } from '../../profile/ProfileContext';
import { isEntryDayInput, lastEntryDay, toDateInput } from '../../utils/date-input';

const latestOf = (a: string, b: string) => (a > b ? a : b);
import { newId } from '../../utils/id';
import { currencySymbol, formatMoney } from '../../utils/money';
import { sendEdit, sendsAmount, useEntryCurrency } from '../common/entry-currency';
import { rateLine } from '../common/typed-amount';
import { showUndo } from '../common/undo-toast';
import Picker from '../ui/Picker';
import FormActions from '../ui/FormActions';
import ResponsiveDialog from '../ui/ResponsiveDialog';
import { amountText, readAmount, transactionSummary } from './entry-text';
import classes from './Entry.module.css';

/** The transaction open to change */
export type OpenEntry = { transaction: Transaction };

// Changing a transaction (new ones are added with Add, AddEntry.tsx): the amount, which
// way it went, the account and category, the day, and the payee and note under More, kept
// apart (owner decision D10). A transfer moves money from one account to another of the
// person's own, with no category; turned into one, it goes to the first other account
// until another is picked. Repeat, under More, sets it up to repeat monthly or weekly
// from its day (shown on Overview when due; see components/home/DueItems.tsx). Delete has Undo.
export default function EntrySheet({
  open,
  onClose,
}: {
  open: OpenEntry | null;
  onClose: () => void;
}) {
  return (
    <ResponsiveDialog
      opened={open != null}
      onClose={onClose}
      title="Edit transaction"
      width={480}
    >
      {open != null && open.transaction.kind !== 'adjustment' && (
        <Fields
          // A fresh form for each one opened
          key={open.transaction.id}
          open={open}
          onDone={onClose}
        />
      )}
    </ResponsiveDialog>
  );
}

const KIND_OPTIONS = [
  { value: 'expense', label: 'Spent' },
  { value: 'income', label: 'Received' },
  { value: 'transfer', label: 'Transfer' },
];

/** What the payee is called for each kind */
const PAYEE_LABELS: Record<TransactionKind, string> = {
  expense: 'Paid to',
  income: 'From',
  transfer: 'What for',
};

const NO_DESTINATION = 'Add another account to move money to';

function Fields({ open, onDone }: { open: OpenEntry; onDone: () => void }) {
  const homeCurrency = useCurrency();
  const { accounts } = useAccounts();
  const { categories, tree } = useCategories();
  const editing = open.transaction;

  // In the currency it was typed in, which can be changed
  const {
    home,
    typedIn,
    setTypedIn,
    options: currencies,
    quote,
    typedCents,
  } = useEntryCurrency(editing);
  const [amount, setAmount] = useState(amountText(typedCents));
  const [kind, setKind] = useState<TransactionKind>(
    editing.kind === 'adjustment' ? 'expense' : editing.kind,
  );
  const [accountId, setAccountId] = useState<string | null>(editing.accountId);
  const [toAccountId, setToAccountId] = useState<string | null>(editing.toAccountId);
  const [picked, setPicked] = useState<Partial<Record<CategoryKind, string>>>(
    editing.categoryId != null && editing.kind !== 'transfer'
      ? { [editing.kind]: editing.categoryId }
      : {},
  );
  const [date, setDate] = useState(editing.date);
  const [time, setTime] = useState(editing.time ?? '');
  // The time of day, when Ask for a time is on or it has one
  const showsTime = useProfile().profile?.settings.askForTime === true || editing.time != null;
  const [payee, setPayee] = useState(editing.payee ?? '');
  const [note, setNote] = useState(editing.note ?? '');
  const [more, setMore] = useState(editing.payee != null || editing.note != null);
  const [repeat, setRepeat] = useState<Schedule | ''>('');
  const [amountError, setAmountError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  const [categoryError, setCategoryError] = useState<string | null>(null);

  // What can be picked: listed accounts and categories, and the ones it's on already
  const listedAccounts = (accounts ?? []).filter(
    (a) => !a.archived || a.id === editing.accountId || a.id === editing.toAccountId,
  );
  const account =
    listedAccounts.find((a) => a.id === accountId) ?? listedAccounts.find((a) => !a.archived);
  // A transfer goes to any other account
  const destinations = listedAccounts.filter((a) => a.id !== account?.id);
  const toAccount =
    destinations.find((a) => a.id === toAccountId) ?? destinations.find((a) => !a.archived);
  const transfer = kind === 'transfer';
  // A transfer has no category
  const categoryKind = categoryKindFor(kind);
  const nodes = categoryKind == null ? [] : tree?.listed[categoryKind] ?? [];
  const pickable = nodes.flatMap((n) => [n, ...n.subcategories]);
  const isPickable = (id: string | undefined) => id != null && pickable.some((c) => c.id === id);
  const categoryId =
    categoryKind == null ? undefined : [picked[categoryKind], nodes[0]?.id].find(isPickable);
  const top = nodes.find(
    (n) => n.id === categoryId || n.subcategories.some((s) => s.id === categoryId),
  );
  const currency = account?.currency ?? homeCurrency;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const typed = readAmount(amount, typedIn === home ? undefined : MAX_TYPED_CENTS);
    setAmountError('error' in typed ? typed.error : null);
    const dayOk = isEntryDayInput(date);
    setDateError(dayOk ? null : 'Pick a day from 2000 up to a year from today');
    setCategoryError(!transfer && categoryId == null ? 'Pick a category' : null);
    if ('error' in typed || !dayOk || account == null) return;
    if (transfer ? toAccount == null : categoryId == null) return;
    const fields = {
      kind,
      accountId: account.id,
      toAccountId: transfer ? toAccount?.id ?? null : null,
      categoryId: transfer ? null : categoryId ?? null,
      payee: readOptionalText(payee, MAX_PAYEE) ?? null,
      note: readOptionalText(note, MAX_NOTE) ?? null,
      date,
      ...(showsTime && { time: time === '' ? null : time }),
    };

    // Repeating from this one, on its day: first due on the next one after the person's
    // today, so setting one up from an old transaction never makes the weeks since due
    const day = repeat === '' ? 0 : dayFor(repeat, date);
    const repeating: LedgerChange[] =
      repeat === ''
        ? []
        : [
            {
              op: 'addRecurring',
              recurring: {
                id: newId(),
                kind: fields.kind,
                accountId: fields.accountId,
                toAccountId: fields.toAccountId,
                amountCents: typed.cents,
                categoryId: fields.categoryId,
                payee: fields.payee,
                schedule: repeat,
                day,
                startDate: date,
                // The next one after this entry's day, which may be ahead of today
                nextDue: nextAfter(repeat, day, latestOf(date, toDateInput(new Date()))),
              },
            },
          ];
    // Only what changed is sent; a new kind always comes with its category and where it
    // goes (none, but for a transfer)
    const update: Extract<LedgerChange, { op: 'updateTransaction' }> = {
      op: 'updateTransaction',
      id: editing.id,
    };
    for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
      const goesWithKind = key === 'categoryId' || key === 'toAccountId';
      if (fields[key] !== (editing[key] ?? null) || (goesWithKind && kind !== editing.kind)) {
        Object.assign(update, { [key]: fields[key] });
      }
    }
    if (sendsAmount(editing, typed.cents, typedIn, home, date !== editing.date)) {
      update.amountCents = typed.cents;
    }
    // An amount Scheduled added for the person to check is confirmed by saving it
    if (editing.scheduled?.toCheck === true && !('amountCents' in update)) update.toCheck = false;
    // A repeat set up from an entry in another currency repeats what it comes to today
    const comesTo =
      quote == null ? editing.amountCents : Math.max(1, convertCents(typed.cents, quote.rate));
    const more =
      typedIn === home
        ? repeating
        : repeating.map((r) =>
            r.op === 'addRecurring'
              ? { ...r, recurring: { ...r.recurring, amountCents: comesTo } }
              : r,
          );
    if (!sendEdit(update, more, { typedIn, home, quote, day: update.date ?? editing.date })) {
      setAmountError(`Needs a rate for ${typedIn}. Connect to fetch one.`);
      return;
    }
    onDone();
  };

  const remove = () => {
    change({ op: 'removeTransaction', id: editing.id });
    onDone();
    showUndo(
      `Deleted ${formatMoney(editing.amountCents, currency)}, ${transactionSummary(editing, accounts ?? [], categories ?? [])}`,
      () => addAgain(editing),
    );
  };

  return (
    <form
      className={classes.form}
      onSubmit={submit}
      noValidate
    >
      <TextInput
        label="Amount"
        placeholder="0.00"
        inputMode="decimal"
        size="lg"
        leftSection={
          <span className={classes.symbol}>
            {typedIn === home ? currencySymbol(currency) : typedIn}
          </span>
        }
        value={amount}
        onChange={(e) => setAmount(e.currentTarget.value)}
        error={amountError}
        data-autofocus
        autoComplete="off"
      />
      {editing.original != null && (
        <p className={classes.rateLine}>{rateLine(editing, homeCurrency)}</p>
      )}
      {currencies.length > 1 && (
        <Picker
          label="Currency"
          value={typedIn}
          onChange={setTypedIn}
          options={currencies}
        />
      )}
      <SegmentedControl
        aria-label="Which way"
        fullWidth
        value={kind}
        onChange={(value) => {
          setKind(value as TransactionKind);
          setCategoryError(null);
        }}
        data={KIND_OPTIONS}
      />
      <Picker
        label={transfer ? 'From' : 'Account'}
        value={account?.id ?? ''}
        onChange={setAccountId}
        options={listedAccounts.map((a) => ({ value: a.id, label: a.name }))}
      />
      {transfer && (
        <Picker
          label="To"
          value={toAccount?.id ?? ''}
          onChange={setToAccountId}
          options={destinations.map((a) => ({ value: a.id, label: a.name }))}
          error={toAccount == null ? NO_DESTINATION : null}
        />
      )}
      {!transfer && (
        <Input.Wrapper
          label="Category"
          labelElement="div"
          id="entry-category"
          error={categoryError}
        >
          <Chip.Group
            value={categoryId ?? null}
            onChange={(value) => {
              if (categoryKind != null) {
                setPicked((before) => ({ ...before, [categoryKind]: value }));
              }
              setCategoryError(null);
            }}
          >
            <div
              className={classes.chips}
              role="radiogroup"
              aria-labelledby="entry-category-label"
            >
              {nodes.map((node) => (
                <Chip
                  key={node.id}
                  value={node.id}
                  size="sm"
                  type="radio"
                >
                  {node.name}
                </Chip>
              ))}
            </div>
            {top != null && top.subcategories.length > 0 && (
              <div
                className={classes.subChips}
                role="radiogroup"
                aria-label={`In ${top.name}`}
              >
                {top.subcategories.map((sub) => (
                  <Chip
                    key={sub.id}
                    value={sub.id}
                    size="sm"
                    type="radio"
                    variant="outline"
                  >
                    {sub.name}
                  </Chip>
                ))}
              </div>
            )}
          </Chip.Group>
          <Anchor
            href="?settings=categories"
            size="sm"
            className={classes.editCategories}
            onClick={(e) => {
              e.preventDefault();
              // The page moves on first, so closing the sheet doesn't step back from it
              navigate('?settings=categories');
              onDone();
            }}
          >
            Edit categories
          </Anchor>
        </Input.Wrapper>
      )}
      <TextInput
        type="date"
        label="Date"
        value={date}
        max={lastEntryDay()}
        min="2000-01-01"
        onChange={(e) => setDate(e.currentTarget.value)}
        error={dateError}
      />
      {showsTime && (
        <TextInput
          type="time"
          label="Time"
          value={time}
          onChange={(e) => setTime(e.currentTarget.value)}
        />
      )}
      <Button
        variant="subtle"
        color="gray"
        size="compact-sm"
        className={classes.more}
        leftSection={more ? <DownIcon size={14} /> : <ForwardIcon size={14} />}
        aria-expanded={more}
        onClick={() => setMore((shown) => !shown)}
      >
        More
      </Button>
      {more && (
        <>
          <TextInput
            label={PAYEE_LABELS[kind]}
            value={payee}
            onChange={(e) => setPayee(e.currentTarget.value)}
            maxLength={MAX_PAYEE}
            autoComplete="off"
          />
          <Textarea
            label="Note"
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
            maxLength={MAX_NOTE}
            autosize
            minRows={2}
          />
          <Picker
            label="Repeat"
            value={repeat}
            onChange={(value) => setRepeat(isSchedule(value) ? value : '')}
            options={[
              { value: '', label: "Doesn't repeat" },
              { value: 'monthly', label: 'Monthly' },
              { value: 'weekly', label: 'Weekly' },
            ]}
          />
        </>
      )}
      <FormActions>
        <Button
          variant="subtle"
          className="sf-danger"
          leftSection={<Trash size={16} />}
          onClick={remove}
        >
          Delete
        </Button>
      </FormActions>
    </form>
  );
}
