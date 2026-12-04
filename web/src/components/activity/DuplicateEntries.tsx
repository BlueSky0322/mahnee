import { Button } from '@mantine/core';
import type { Transaction } from '@shared/api';
import { change, duplicateEntries } from '../../ledger/ledger';
import { toDateInput } from '../../utils/date-input';
import { showUndo } from '../common/undo-toast';
import ResponsiveDialog from '../ui/ResponsiveDialog';
import { fullDay } from './activity-text';
import classes from './Activity.module.css';

// Duplicate: a copy of each entry chosen, logged today or on its own day, asked in a sheet on
// phones (Back closes only the sheet) and a small dialog on a computer. The copies go through
// the ledger at once, with Undo that takes them out again.
export default function DuplicateEntries({
  chosen,
  name,
  onClose,
  onDone,
  stacked = false,
}: {
  /** What to copy; null while closed. Balance adjustments are left out. */
  chosen: readonly Transaction[] | null;
  /** What the entries are called: "Kopi", or "3 entries" */
  name: string;
  onClose: () => void;
  /** Told once the copies are made */
  onDone?: () => void;
  /** Opened from inside a sheet or dialog (an entry's editor), so it shows over that one */
  stacked?: boolean;
}) {
  const today = toDateInput(new Date());
  const copies = (chosen ?? []).filter((t) => t.kind !== 'adjustment');
  const one = copies.length === 1 ? copies[0] : null;
  // Their own day: one entry's day by name, several by what they share
  const ownDay =
    one != null
      ? fullDay(one.date, today)
      : copies.every((t) => t.date === copies[0]?.date) && copies.length > 0
        ? fullDay(copies[0].date, today)
        : 'Their own days';
  const ownIsToday = copies.length > 0 && copies.every((t) => t.date === today);

  const duplicate = (to: 'today' | 'own') => {
    const made = duplicateEntries(copies, (t) => (to === 'today' ? today : t.date));
    onClose();
    onDone?.();
    if (made.length === 0) return;
    const where = to === 'today' || ownIsToday ? 'Today' : ownDay;
    showUndo(`Duplicated ${name} to ${where}`, () =>
      change(...made.map((id) => ({ op: 'removeTransaction' as const, id }))),
    );
  };

  return (
    <ResponsiveDialog
      opened={chosen != null}
      onClose={onClose}
      title={`Duplicate ${name}`}
      subtitle={copies.length > 1 ? 'Log the copies on' : 'Log the copy on'}
      width={400}
      stacked={stacked}
    >
      <div className={classes.duplicateDays}>
        <Button onClick={() => duplicate('today')}>Today</Button>
        {!ownIsToday && (
          <Button
            variant="default"
            onClick={() => duplicate('own')}
          >
            {ownDay}
          </Button>
        )}
      </div>
    </ResponsiveDialog>
  );
}
