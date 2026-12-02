import { DownIcon } from '../ui/icons';
import { useState } from 'react';
import type { TransactionKind } from '@shared/ledger';
import { useMonthStart } from '../../ledger/month-start';
import { useAccounts, useCategories } from '../../ledger/useLedger';
import { categoryName } from '../common/category-name';
import Chip from '../ui/Chip';
import ResponsiveDialog from '../ui/ResponsiveDialog';
import { kindText, periodText } from './activity-text';
import type { Filters } from './address';
import { THIS_MONTH, dayRange, isDefaultKinds } from './address';
import { FilterChoices } from '../ui/FilterChoices';

type Which = 'account' | 'category' | 'kind';

const TITLES: Record<Which, string> = {
  account: 'Account',
  category: 'Category',
  kind: 'Kind',
};

const KINDS: { label: string; kinds: TransactionKind[] | null }[] = [
  { label: 'Expenses and income', kinds: ['expense', 'income'] },
  { label: 'Expenses', kinds: ['expense'] },
  { label: 'Income', kinds: ['income'] },
  { label: 'Transfers', kinds: ['transfer'] },
  { label: 'All kinds', kinds: null },
];

// Activity's chips: the account, the category and the kind, each naming what it's set to and
// drawn pressed when it isn't at its default. A chip opens its list (a sheet on phones, a
// dialog elsewhere); picking one sets it, in the address. The month is chosen by Activity's
// own month header, not here; days another page linked to (a day, some days, every month)
// show as a chip of their own, which goes back to the month, as "From Scheduled" (only what
// Scheduled added) takes that off. While a phone is selecting, only the chips that are set
// show.
export default function FilterChips({
  filters,
  today,
  onlySet,
  carets,
  onChange,
}: {
  filters: Filters;
  today: string;
  onlySet: boolean;
  /** A phone's chips say they open a list (the kind's doesn't, as drawn) */
  carets: boolean;
  onChange: (next: Partial<Filters>) => void;
}) {
  const { accounts } = useAccounts();
  const { categories } = useCategories();
  const start = useMonthStart();
  const [open, setOpen] = useState<Which | null>(null);
  const [shownList, setShownList] = useState<Which>('account');
  if (open != null && open !== shownList) setShownList(open);

  const account = accounts?.find((a) => a.id === filters.account);
  const chips: { which: Which; label: string; on: boolean }[] = [
    { which: 'account', label: account?.name ?? 'All accounts', on: filters.account != null },
    {
      which: 'category',
      label:
        filters.category == null
          ? 'All categories'
          : categoryName(categories ?? [], filters.category),
      on: filters.category != null,
    },
    { which: 'kind', label: kindText(filters.kinds), on: !isDefaultKinds(filters.kinds) },
  ];
  const set = (next: Partial<Filters>) => {
    onChange(next);
    setOpen(null);
  };

  return (
    <>
      {chips
        .filter((chip) => !onlySet || chip.on)
        .map((chip) => (
          <Chip
            key={chip.which}
            on={chip.on}
            opens
            onClick={() => setOpen(chip.which)}
          >
            {chip.label}
            {carets && chip.which !== 'kind' && (
              <DownIcon
                size={14}
                aria-hidden
              />
            )}
          </Chip>
        ))}
      {filters.days.kind !== 'month' && (
        // Days another page asked for; tapping goes back to the month
        <Chip
          on
          onClick={() => onChange({ days: THIS_MONTH })}
        >
          {periodText(dayRange(filters.days, today, start), today, start)}
        </Chip>
      )}
      {filters.scheduled && (
        // Only what Scheduled added; tapping it takes it off
        <Chip
          on
          onClick={() => onChange({ scheduled: false })}
        >
          From Scheduled
        </Chip>
      )}
      <ResponsiveDialog
        opened={open != null}
        onClose={() => setOpen(null)}
        title={TITLES[shownList]}
      >
        {shownList === 'account' && (
          <FilterChoices
            choices={[
              {
                label: 'All accounts',
                on: filters.account == null,
                pick: () => set({ account: null }),
              },
              ...(accounts ?? []).map((a) => ({
                label: a.archived ? `${a.name} (archived)` : a.name,
                on: filters.account === a.id,
                pick: () => set({ account: a.id }),
              })),
            ]}
          />
        )}
        {shownList === 'category' && (
          <CategoryChoices
            current={filters.category}
            onPick={(category) => set({ category })}
          />
        )}
        {shownList === 'kind' && (
          <FilterChoices
            choices={KINDS.map(({ label, kinds }) => ({
              label,
              on: kindText(filters.kinds) === label,
              pick: () => set({ kinds }),
            }))}
          />
        )}
      </ResponsiveDialog>
    </>
  );
}

function CategoryChoices({
  current,
  onPick,
}: {
  current: string | null;
  onPick: (id: string | null) => void;
}) {
  const { categories, tree } = useCategories();
  const all = categories ?? [];
  const listed = tree == null ? [] : [...tree.listed.expense, ...tree.listed.income];
  const options = listed.flatMap((node) => [
    { id: node.id, label: node.name },
    ...node.subcategories.map((c) => ({ id: c.id, label: `${node.name} › ${c.name}` })),
  ]);
  // One no longer listed (archived) still shows while it's the filter
  if (current != null && !options.some((o) => o.id === current)) {
    options.push({ id: current, label: categoryName(all, current) });
  }
  return (
    <FilterChoices
      choices={[
        { label: 'All categories', on: current == null, pick: () => onPick(null) },
        ...options.map((o) => ({ label: o.label, on: current === o.id, pick: () => onPick(o.id) })),
      ]}
    />
  );
}
