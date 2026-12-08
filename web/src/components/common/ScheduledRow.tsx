import type { CSSProperties } from 'react';
import type { Category, Ledger, Recurring } from '@shared/api';
import { useCurrency } from '../../profile/ProfileContext';
import { categoryColour } from '../../utils/category-colour';
import { shortDate } from '../home/home-text';
import { everyText, itemTitle, rowDetail, signedAmount, waiting } from '../plan/scheduled-text';
import classes from './ScheduledRow.module.css';

// One scheduled item in three columns, as Plan › Scheduled and Activity's list of this
// month's still to come draw it: on the left the day it's next added and how often, in the
// middle its name with where it's from and what it's for, on the right its amount, signed and
// in its kind's colour. It opens to change when it can.

const dotStyle = (dot: string) => ({ '--dot': dot }) as CSSProperties;

export default function ScheduledRow({
  item: r,
  date = r.nextDue,
  ledger,
  categories,
  today,
  onOpen,
}: {
  item: Recurring;
  /** The day it's added, its next one unless a later one is meant */
  date?: string;
  ledger: Ledger;
  categories: Category[];
  today: string;
  /** What a tap does; without one the row only reads */
  onOpen?: () => void;
}) {
  const currency = useCurrency();
  const due = waiting(r, today) && date === r.nextDue;
  const category = r.kind === 'transfer' ? null : r.categoryId;
  const name = itemTitle(r, ledger.accounts, categories, false);
  const detail = rowDetail(r, ledger.accounts, categories);
  const amount = signedAmount(r, currency);
  // Read out name first: "Rent, Dec 1, every month, Maybank · Bills, −RM 1,350.00"
  const said = [
    name,
    due ? `was due ${shortDate(date)}` : shortDate(date),
    everyText(r).toLowerCase(),
    detail,
    amount,
  ].join(', ');
  const content = (
    <>
      <span className={classes.when}>
        <span
          className={classes.date}
          data-waiting={due || undefined}
        >
          {due ? `Was due ${shortDate(date)}` : shortDate(date)}
        </span>
        <span className={classes.every}>{everyText(r)}</span>
      </span>
      <span className={classes.what}>
        <span className={classes.name}>{name}</span>
        <span className={classes.detail}>
          {category != null && (
            <span
              className={classes.dot}
              style={dotStyle(categoryColour(categories, category))}
              aria-hidden
            />
          )}
          {detail}
        </span>
      </span>
      <span
        className={`${classes.amount} sf-tabular`}
        data-kind={r.kind}
      >
        {amount}
      </span>
    </>
  );
  return onOpen == null ? (
    <div className={classes.row}>{content}</div>
  ) : (
    <button
      type="button"
      className={classes.row}
      aria-label={said}
      onClick={onOpen}
    >
      {content}
    </button>
  );
}
