import { useMemo, useState } from 'react';
import { categoriesOrDefaults } from '@shared/categories';
import { backLanded } from '../../hooks/useBackDismiss';
import { navigate } from '../../hooks/useRoute';
import { monthEndForecast } from '../../ledger/forecast';
import { useWholeLedger } from '../../ledger/useLedger';
import { useCurrency } from '../../profile/ProfileContext';
import ScheduledRow from '../common/ScheduledRow';
import { shortDate } from '../home/home-text';
import { itemTitle } from '../plan/scheduled-text';
import ResponsiveDialog from '../ui/ResponsiveDialog';
import { ForwardIcon } from '../ui/icons';
import { signedMoney } from './activity-text';
import classes from './Activity.module.css';

// This month's scheduled spending and income still to come, after today, in one row over the
// month's entries: their names, their days and what they come to together, signed. A tap opens
// them as Plan › Scheduled draws them, with the way to all of them. Each counted as the month's
// end does (ledger/forecast.ts): running items on listed accounts, transfers left out. What's
// due today or before waits above, to log or skip (DueItems).
export default function ScheduledSoon({ today, lastDay }: { today: string; lastDay: string }) {
  const { data: ledger } = useWholeLedger();
  const currency = useCurrency();
  const [open, setOpen] = useState(false);
  const categories = useMemo(() => categoriesOrDefaults(ledger?.categories ?? []), [ledger]);
  const soon = useMemo(
    () =>
      ledger == null
        ? []
        : monthEndForecast(ledger, today, lastDay).items.filter((item) => item.date > today),
    [ledger, today, lastDay],
  );
  if (ledger == null || soon.length === 0) return null;
  const names = [...new Map(soon.map((s) => [s.recurring.id, s.recurring])).values()].map((r) =>
    itemTitle(r, ledger.accounts, categories, false),
  );
  // Each day once, two items on the 25th reading "Dec 25" only once
  const days = [...new Set(soon.map((s) => s.date))].map(shortDate);
  // Whole cents, each signed by which way it goes
  const totalCents = soon.reduce((sum, s) => sum + s.cents, 0);
  const total = signedMoney(totalCents, currency);
  const allScheduled = async () => {
    setOpen(false);
    // Off the sheet's own step first, so Back from Scheduled comes here
    await backLanded();
    navigate('?plan=scheduled');
  };
  return (
    <>
      <button
        type="button"
        className={classes.soon}
        aria-label={`Scheduled this month: ${names.join(', ')}, ${total}`}
        onClick={() => setOpen(true)}
      >
        <span className={classes.soonLabel}>Scheduled</span>
        <span className={classes.soonWhat}>
          <span className={classes.soonNames}>{names.join(', ')}</span>
          <span className={classes.soonDays}>{days.join(', ')}</span>
        </span>
        <span
          className={`${classes.soonTotal} sf-tabular`}
          data-kind={totalCents < 0 ? 'expense' : totalCents > 0 ? 'income' : undefined}
        >
          {total}
        </span>
        <ForwardIcon
          size={16}
          className={classes.soonChevron}
          aria-hidden
        />
      </button>
      <ResponsiveDialog
        opened={open}
        onClose={() => setOpen(false)}
        title="Still to come this month"
        subtitle={`${soon.length === 1 ? '1 scheduled' : `${soon.length} scheduled`} · ${total}`}
        closeLabel="Close"
      >
        <ul className={classes.soonList}>
          {soon.map((s) => (
            <li key={`${s.recurring.id}-${s.date}`}>
              <ScheduledRow
                item={s.recurring}
                date={s.date}
                ledger={ledger}
                categories={categories}
                today={today}
              />
            </li>
          ))}
        </ul>
        <a
          href="?plan=scheduled"
          className={classes.soonAll}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            void allScheduled();
          }}
        >
          All scheduled
        </a>
      </ResponsiveDialog>
    </>
  );
}
