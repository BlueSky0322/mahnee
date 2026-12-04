import { useState } from 'react';
import { FIRST_DAY } from '@shared/ledger';
import { useMonths } from '../../ledger/month-start';
import { addMonths, fromDateInput, monthHeading } from '../../utils/date-input';
import ResponsiveDialog from '../ui/ResponsiveDialog';
import { BackIcon, ForwardIcon } from '../ui/icons';
import classes from './MonthBar.module.css';
import { monthShown } from './month-text';

// The month a page shows, under its title: the month's name and its days (the person's
// month, from the day it starts on), with arrows to the month before and after, never past
// this one or before January 2000. Tapping the name opens a picker of every month, a year at
// a time, to go straight to one; Back closes the picker first. Activity and Overview each
// keep the month in their own address and say what moving to one does (`onGo`).

/** The earliest month there can be */
const FIRST_MONTH = FIRST_DAY.slice(0, 7);

/** The twelve months of `year`, as "2026-01" to "2026-12" */
const monthsOf = (year: number) =>
  Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);

/** "Jan", and "January 2026" for its name */
const shortName = (month: string) =>
  fromDateInput(`${month}-01`)?.toLocaleDateString(undefined, { month: 'short' }) ?? month;

export default function MonthBar({
  month,
  onGo,
}: {
  /** The month shown */
  month: string;
  /** Show another month: one before or after, or one picked */
  onGo: (month: string) => void;
}) {
  const { start, today, current } = useMonths();
  const latest = current.month;
  const { title, days } = monthShown(month, today, start);
  const [picking, setPicking] = useState(false);
  const [year, setYear] = useState(() => Number(month.slice(0, 4)));
  const firstYear = Number(FIRST_MONTH.slice(0, 4));
  const lastYear = Number(latest.slice(0, 4));
  const open = () => {
    setYear(Number(month.slice(0, 4)));
    setPicking(true);
  };
  const go = (to: string) => {
    if (to < FIRST_MONTH || to > latest) return;
    setPicking(false);
    if (to !== month) onGo(to);
  };

  return (
    <nav
      className={classes.bar}
      aria-label="Month"
    >
      <button
        type="button"
        className={classes.step}
        aria-label="Previous month"
        disabled={month <= FIRST_MONTH}
        onClick={() => go(addMonths(month, -1))}
      >
        <BackIcon size={18} />
      </button>
      <span className={classes.name}>
        <h2 className={classes.heading}>{title}</h2>
        <span className={classes.days}>{days}</span>
        {/* The whole name opens the picker */}
        <button
          type="button"
          className={classes.choose}
          aria-label="Choose month"
          aria-haspopup="dialog"
          aria-expanded={picking}
          onClick={open}
        />
      </span>
      <button
        type="button"
        className={classes.step}
        aria-label="Next month"
        disabled={month >= latest}
        onClick={() => go(addMonths(month, 1))}
      >
        <ForwardIcon size={18} />
      </button>
      <ResponsiveDialog
        opened={picking}
        onClose={() => setPicking(false)}
        title="Choose month"
        width={360}
        closeLabel="Close"
      >
        <div className={classes.years}>
          <button
            type="button"
            className={classes.step}
            aria-label="Previous year"
            disabled={year <= firstYear}
            onClick={() => setYear((y) => Math.max(firstYear, y - 1))}
          >
            <BackIcon size={18} />
          </button>
          <span
            className={classes.year}
            aria-live="polite"
          >
            {year}
          </span>
          <button
            type="button"
            className={classes.step}
            aria-label="Next year"
            disabled={year >= lastYear}
            onClick={() => setYear((y) => Math.min(lastYear, y + 1))}
          >
            <ForwardIcon size={18} />
          </button>
        </div>
        <div
          className={classes.grid}
          role="group"
          aria-label={`Months of ${year}`}
        >
          {monthsOf(year).map((m) => (
            <button
              key={m}
              type="button"
              className={classes.month}
              aria-label={monthHeading(m)}
              aria-current={m === month ? 'date' : undefined}
              disabled={m > latest || m < FIRST_MONTH}
              onClick={() => go(m)}
            >
              {shortName(m)}
            </button>
          ))}
        </div>
      </ResponsiveDialog>
    </nav>
  );
}
