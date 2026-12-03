import type { Category, MonthSummary } from '@shared/api';
import { OTHER_EXPENSE_ID } from '@shared/categories';
import { TidyIcon } from '../ui/icons';
import { tidyText } from './home-text';
import PageLink from './PageLink';
import classes from './TidyUp.module.css';

/**
 * "9 entries since Oct 1, still in Other", with Sort them ticking them on Activity to move
 * them; nothing when none are left in Other
 */
export default function TidyUp({
  summary,
  categories,
}: {
  summary: MonthSummary;
  categories: readonly Category[];
}) {
  const { entries, from } = summary.tidyUp;
  if (entries === 0) return null;
  const other = categories.find((c) => c.id === OTHER_EXPENSE_ID)?.name ?? 'Other';
  const words = tidyText(entries, from, other);
  return (
    <div
      role="status"
      className={classes.tidy}
    >
      <TidyIcon
        size={18}
        className={classes.tidyIcon}
        aria-hidden
      />
      <span className={classes.tidyText}>
        <b>{words.count}</b> <span className={classes.soft}>{words.rest}</span>
      </span>
      <PageLink
        href={`?activity&category=${OTHER_EXPENSE_ID}&from=${from}&select`}
        className={classes.sortThem}
      >
        Sort them
      </PageLink>
    </div>
  );
}
