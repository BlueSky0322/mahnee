import { useMemo } from 'react';
import { categoriesOrDefaults } from '@shared/categories';
import { useMonthSummary, useWholeLedger } from '../../ledger/useLedger';
import DueItems from '../home/DueItems';
import TidyUp from '../home/TidyUp';
import classes from './Activity.module.css';

// What needs the person this month, over its entries: each scheduled item due now to log or
// skip, and the entries still in Other to sort. Both read their owners (Scheduled's items in
// the ledger, the month's totals) and draw nothing when there's nothing to do.
export default function NeedsYou({ month }: { month: string }) {
  const { summary } = useMonthSummary(month);
  const { data: ledger } = useWholeLedger();
  const categories = useMemo(() => categoriesOrDefaults(ledger?.categories ?? []), [ledger]);
  return (
    <div className={classes.needsYou}>
      <DueItems />
      {summary != null && (
        <TidyUp
          summary={summary}
          categories={categories}
        />
      )}
    </div>
  );
}
