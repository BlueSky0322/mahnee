import { recurringBudget } from '../../ledger/budgets';
import { formatMoney } from '../../utils/money';
import { Button, Switch, TextInput } from '@mantine/core';
import type { FormEvent } from 'react';
import { useId, useState } from 'react';
import type { Category, LedgerChange, MonthBudget } from '@shared/api';
import { whyNoBudget } from '@shared/budgets';
import type { CategoryKind } from '@shared/categories';
import {
  MAX_CATEGORIES,
  MAX_CATEGORY_NAME,
  otherOf,
  readCategoryName,
  siblingsOf,
  whyNotDelete,
  whyNotUnder,
  whyStaysOnTop,
} from '@shared/categories';
import { change } from '../../ledger/ledger';
import { useThisMonth } from '../../ledger/month-start';
import { useWholeLedger } from '../../ledger/useLedger';
import { useProfile, useCurrency } from '../../profile/ProfileContext';
import { newId } from '../../utils/id';
import { showRefusal } from '../../utils/notify';
import { showUndo } from '../common/undo-toast';
import Picker from '../ui/Picker';
import FormActions, { ArchiveButton } from '../ui/FormActions';
import ResponsiveDialog from '../ui/ResponsiveDialog';
import { KIND_LABELS, budgetText, readBudget } from './category-text';
import classes from './Categories.module.css';

/** What's open: a new category of a kind, or one to change */
export interface OpenCategory {
  kind: CategoryKind;
  category: Category | null;
}

interface CategoryFormProps {
  open: OpenCategory | null;
  /** Every category, archived ones too */
  categories: Category[];
  /** This month's budgets, as shown; null while not known */
  budgets: MonthBudget[] | null;
  /** Opened from Set a budget: the Monthly budget field takes the keyboard */
  focusBudget?: boolean;
  onClose: () => void;
}

/** The "Under" choice for the top level */
const TOP_LEVEL = '';

/** Adding a category, or renaming one, moving it under another and archiving it */
export default function CategoryForm({
  open,
  categories,
  budgets,
  focusBudget = false,
  onClose,
}: CategoryFormProps) {
  return (
    <ResponsiveDialog
      opened={open != null}
      onClose={onClose}
      title={
        open?.category == null
          ? `Add ${KIND_LABELS[open?.kind ?? 'expense'].toLowerCase()} category`
          : 'Edit category'
      }
      width={420}
    >
      {open != null && (
        <Fields
          // A fresh form for each category opened
          key={open.category?.id ?? `new-${open.kind}`}
          kind={open.kind}
          category={open.category}
          categories={categories}
          budget={
            open.category == null
              ? null
              : budgets?.find((b) => b.categoryId === open.category?.id) ??
                (budgets == null ? undefined : null)
          }
          focusBudget={focusBudget}
          onDone={onClose}
        />
      )}
    </ResponsiveDialog>
  );
}

function Fields({
  kind,
  category,
  categories,
  budget: effectiveBudget,
  focusBudget,
  onDone,
}: {
  kind: CategoryKind;
  category: Category | null;
  categories: Category[];
  /** Its budget this month: null when it has none, undefined while that isn't known */
  budget: MonthBudget | null | undefined;
  focusBudget: boolean;
  onDone: () => void;
}) {
  const budget = recurringBudget(effectiveBudget);
  const homeCurrency = useCurrency();
  // A budget set now applies from this month, the person's (shared/period.ts)
  const thisMonth = useThisMonth();
  // A new one's id is made now, so the rule can be asked about it
  const [id] = useState(() => category?.id ?? newId());
  const [name, setName] = useState(category?.name ?? '');
  const [under, setUnder] = useState(category?.parentId ?? TOP_LEVEL);
  const [nameError, setNameError] = useState<string | null>(null);
  // What's typed for the budget, and the switch; null until changed, showing what it is
  const [budgetTyped, setBudgetTyped] = useState<string | null>(null);
  const [carryTyped, setCarryTyped] = useState<boolean | null>(null);
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const carryHintId = useId();
  const budgetShown =
    budgetTyped ?? (budget == null ? '' : budgetText(budget.amountCents, homeCurrency));
  // A budget set where there was none starts as "Carry over, for new budgets" says
  const carryForNew = useProfile().profile?.settings.carryOverDefault ?? false;
  const carryShown = carryTyped ?? budget?.carryOver ?? carryForNew;

  // What it can go under: the listed top-level categories of its kind, other than itself.
  // One it can't is shown, but can't be picked, and says why.
  const self = { id, kind };
  const staysOnTop = category == null ? null : whyStaysOnTop(categories, category);
  const parents = siblingsOf(categories, kind, null).filter((c) => !c.archived && c.id !== id);
  const options = [
    { value: TOP_LEVEL, label: 'Top level' },
    ...parents.map((p) => {
      // Staying on top, the choice is off as a whole, and says why
      const reason = staysOnTop == null ? whyNotUnder(categories, self, p.id) : null;
      return {
        value: p.id,
        label: reason == null ? p.name : `${p.name} (full)`,
        disabled: reason != null,
      };
    }),
  ];

  // A listed top-level spending category can have a budget; its subcategories count toward it
  const parentId = under === TOP_LEVEL ? null : under;
  const takesBudget =
    category != null && !category.archived && whyNoBudget({ kind, parentId }) == null;

  /** The budget change the form asks for, none when it leaves it as it is, or why it can't */
  const budgetChange = (): LedgerChange | null | { error: string } => {
    if (!takesBudget || category == null) return null;
    if (budgetTyped == null && carryTyped == null) return null;
    const read = readBudget(budgetShown);
    if ('error' in read) return read;
    const carryOver = read.cents != null && carryShown;
    if (
      read.cents === (budget?.amountCents ?? null) &&
      carryOver === (budget?.carryOver ?? false)
    ) {
      return null;
    }
    return {
      op: 'setBudget',
      categoryId: category.id,
      fromMonth: thisMonth,
      amountCents: read.cents,
      carryOver,
    };
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const checkedName = readCategoryName(name);
    setNameError(checkedName == null ? 'Give it a name' : null);
    const setBudget = budgetChange();
    const budgetWrong = setBudget != null && 'error' in setBudget ? setBudget.error : null;
    setBudgetError(budgetWrong);
    if (checkedName == null || budgetWrong != null) return;
    const budgetSet = setBudget as LedgerChange | null;

    if (category == null) {
      if (categories.length >= MAX_CATEGORIES) {
        showRefusal(`You can have up to ${MAX_CATEGORIES} categories, archived ones included`);
        return;
      }
      const reason = whyNotUnder(categories, self, parentId);
      if (reason != null) {
        showRefusal(reason);
        return;
      }
      change({ op: 'addCategory', category: { id, name: checkedName, kind, parentId } });
    } else {
      // Only what changed is sent
      const update: Extract<LedgerChange, { op: 'updateCategory' }> = {
        op: 'updateCategory',
        id: category.id,
      };
      if (checkedName !== category.name) update.name = checkedName;
      if (!category.archived && parentId !== category.parentId) {
        const reason = whyNotUnder(categories, category, parentId);
        if (reason != null) {
          showRefusal(reason);
          return;
        }
        update.parentId = parentId;
      }
      const changes: LedgerChange[] = [];
      if (update.name != null || update.parentId !== undefined) changes.push(update);
      if (budgetSet != null) changes.push(budgetSet);
      if (changes.length > 0) change(...changes);
    }
    onDone();
  };

  // Deleting asks first, saying where its entries go; refused ones say why instead
  const [asking, setAsking] = useState(false);
  const deleteCategory = () => {
    if (category == null) return;
    setAsking(false);
    change({ op: 'deleteCategory', id: category.id });
    onDone();
  };

  const archive = (archived: boolean) => {
    if (category == null) return;
    change({ op: 'archiveCategory', id: category.id, archived });
    onDone();
    if (archived) {
      showUndo(`Archived ${category.name}`, () =>
        change({ op: 'archiveCategory', id: category.id, archived: false }),
      );
    }
  };

  return (
    <form
      className={classes.form}
      onSubmit={submit}
      noValidate
    >
      <TextInput
        label="Name"
        placeholder={kind === 'expense' ? 'Coffee' : 'Bonus'}
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        error={nameError}
        maxLength={MAX_CATEGORY_NAME}
        data-autofocus={category == null || undefined}
        autoComplete="off"
      />
      {!category?.archived && (
        <Picker
          label="Under"
          description={staysOnTop ?? 'Top level, or a subcategory of another'}
          value={under}
          onChange={setUnder}
          disabled={staysOnTop != null}
          options={options}
        />
      )}
      {takesBudget && (
        <>
          <TextInput
            label="Monthly budget"
            description={
              effectiveBudget?.period === 'one_month'
                ? `This month only: ${formatMoney(effectiveBudget.amountCents, homeCurrency)}. The monthly amount resumes afterward.`
                : 'The same every month from this one, until changed. Empty for none.'
            }
            inputMode="decimal"
            value={budgetShown}
            onChange={(e) => setBudgetTyped(e.currentTarget.value)}
            error={budgetError}
            autoComplete="off"
            data-autofocus={focusBudget || undefined}
          />
          <Switch
            label="Carry over"
            checked={carryShown}
            onChange={(e) => setCarryTyped(e.currentTarget.checked)}
            aria-describedby={carryHintId}
          />
          <p
            id={carryHintId}
            className={classes.hint}
          >
            Adds what's left at the end of a month to the next, or takes away what was overspent.
          </p>
        </>
      )}
      <FormActions submitLabel={category == null ? 'Add category' : 'Save'}>
        {category != null && (
          <>
            <ArchiveButton
              archived={category.archived}
              onClick={() => archive(!category.archived)}
            />
            <Button
              variant="subtle"
              className="sf-danger"
              onClick={() => {
                const reason = whyNotDelete(categories, category.id);
                if (reason != null) showRefusal(reason);
                else setAsking(true);
              }}
            >
              Delete
            </Button>
          </>
        )}
      </FormActions>
      {category != null && (
        <ConfirmDelete
          category={category}
          categories={categories}
          opened={asking}
          onCancel={() => setAsking(false)}
          onDelete={deleteCategory}
        />
      )}
    </form>
  );
}

/**
 * Deleting a category, asked first: its entries and scheduled items move to its kind's
 * Other, its budget goes, and it can't be undone (the device may not hold every entry it
 * moves, so it couldn't move them back)
 */
function ConfirmDelete({
  category,
  categories,
  opened,
  onCancel,
  onDelete,
}: {
  category: Category;
  categories: Category[];
  opened: boolean;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const { data: ledger } = useWholeLedger();
  const other = categories.find((c) => c.id === otherOf(category.kind))?.name ?? 'Other';
  const items = (ledger?.recurring ?? []).filter((r) => r.categoryId === category.id).length;
  const moved =
    items === 0
      ? `Its entries move to ${other}.`
      : `Its entries and ${items === 1 ? '1 scheduled item' : `${items} scheduled items`} move to ${other}.`;
  return (
    <ResponsiveDialog
      opened={opened}
      onClose={onCancel}
      title={`Delete ${category.name}?`}
      width={400}
      stacked
    >
      <p className={classes.hint}>
        {moved}
        {category.kind === 'expense' && category.parentId == null
          ? ' Its budget is removed.'
          : ''}{' '}
        This can't be undone.
      </p>
      <div className={classes.confirmActions}>
        <Button
          variant="default"
          onClick={onCancel}
        >
          Keep it
        </Button>
        <Button
          className="sf-danger-outline"
          variant="default"
          onClick={onDelete}
        >
          Delete {category.name}
        </Button>
      </div>
    </ResponsiveDialog>
  );
}
