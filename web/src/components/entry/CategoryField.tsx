import type { KeyboardEvent, ReactNode } from 'react';
import { useState } from 'react';
import type { CategoryKind } from '@shared/categories';
import { useProfile } from '../../profile/ProfileContext';
import { categoryColour } from '../../utils/category-colour';
import { PickerShell } from '../ui/Picker';
import ResponsiveDialog from '../ui/ResponsiveDialog';
import { SearchIcon } from '../ui/icons';
import CategoryPicker from './CategoryPicker';
import { makeCategory, useCategoryChoice } from './category-choice';
import classes from './AddEntry.module.css';

// A category field that picks the way Add does. Closed, it is a form field saying the
// category chosen, with its colour. On a phone it opens Add's own lists in a sheet over the
// form (the categories on the left, what the one tapped holds on the right, Recent above, a
// search, and New category or subcategory), which Back closes first; on a tablet or computer,
// Add's search with its list under the field, where Enter takes the one marked. A category
// named there is saved at once, as in Add, and chosen.
export default function CategoryField({
  kind,
  value,
  onChange,
  payee,
  accountId,
  error,
  label = 'Category',
}: {
  kind: CategoryKind;
  /** The category chosen, or '' for none yet */
  value: string;
  onChange: (id: string) => void;
  /** The payee typed, for the hint on where a new category might go */
  payee: string;
  /** The account the entry is on, whose payees come first in that hint */
  accountId: string | null;
  error?: ReactNode;
  label?: string;
}) {
  const email = useProfile().profile?.email ?? null;
  const { categories, nodes, listed, recent, lately } = useCategoryChoice(kind, email);
  const chosen = listed.find((c) => c.id === value);
  return (
    <PickerShell
      label={label}
      error={error}
      shown={chosen?.fullName ?? 'Pick a category'}
      prompt={chosen == null}
      dot={chosen == null ? undefined : categoryColour(categories ?? [], chosen.id)}
      value={value}
      popup="dialog"
      width={320}
      ownSheet
      panel={({ close, sheet, open, id }) => {
        const picker = (slot: HTMLElement | null) => (
          <CategoryPicker
            kind={kind}
            categories={categories ?? []}
            nodes={nodes}
            recent={recent}
            lately={lately}
            payee={payee}
            accountId={accountId}
            current={value === '' ? null : value}
            page={sheet}
            phone={sheet}
            inputSlot={slot}
            onPick={(id) => {
              onChange(id);
              close();
            }}
            onCreate={(made) => {
              onChange(makeCategory(kind, made));
              close();
            }}
            onBack={close}
          />
        );
        return sheet ? (
          <ResponsiveDialog
            opened={open}
            onClose={close}
            fill
            stacked
            closeLabel={null}
          >
            <div
              id={id}
              className={classes.pickInSheet}
            >
              {open && picker(null)}
            </div>
          </ResponsiveDialog>
        ) : (
          <ListPanel
            id={id}
            render={picker}
            onClose={close}
          />
        );
      }}
    />
  );
}

/** A tablet's or computer's: Add's search over its list, Esc putting it away */
function ListPanel({
  id,
  render,
  onClose,
}: {
  id: string;
  render: (slot: HTMLElement | null) => ReactNode;
  onClose: () => void;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    onClose();
  };
  return (
    <div
      id={id}
      className={classes.pickInList}
      onKeyDown={onKeyDown}
    >
      <label className={classes.pickInListSearch}>
        <SearchIcon
          size={16}
          aria-hidden
        />
        <span
          ref={setSlot}
          className={classes.pickInListSlot}
        />
      </label>
      {render(slot)}
    </div>
  );
}
