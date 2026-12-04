import { periodOf } from '@shared/period';
import { fromDateInput, monthHeading } from '../../utils/date-input';

// The words for the month a page shows: its name and its days, the person's month from the
// day it starts on.

/** A day as "Nov 25" */
const dayText = (day: string) =>
  fromDateInput(day)?.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) ?? day;

/**
 * A month's name as the bar shows it, the year only when it isn't this one ("November",
 * "November 2025"), and its days ("Nov 25 – Dec 24")
 */
export function monthShown(month: string, today: string, start = 1) {
  const { firstDay, lastDay } = periodOf(month, start);
  return {
    title: monthHeading(month, { short: month.slice(0, 4) === today.slice(0, 4) }),
    days: `${dayText(firstDay)} – ${dayText(lastDay)}`,
  };
}
