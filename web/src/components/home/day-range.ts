import type { DaySpent } from '../../ledger/day-by-day';
import { formatMoney } from '../../utils/money';
import { shortDate } from './home-text';

// Days picked together on Overview's calendar, and what they came to: how many days, what
// was spent over them and on an average day, how many went over the month's median daily
// spend, and the biggest. Money is whole cents; the average is rounded half up in whole
// numbers, never in floating point.

/** The first and last day picked, both included */
export interface DayRange {
  from: string;
  to: string;
}

/** The days between `a` and `b`, whichever came first */
export const rangeOf = (a: string, b: string): DayRange =>
  a <= b ? { from: a, to: b } : { from: b, to: a };

export const inRange = (range: DayRange | null, date: string) =>
  range != null && date >= range.from && date <= range.to;

export interface RangeStats {
  days: number;
  totalCents: number;
  /** What an average day came to, rounded half up to the cent */
  averageCents: number;
  /** Days spent more on than the month's median daily spend */
  aboveMedian: number;
  /** The day spent most on, the earliest of any tie; null when nothing was spent */
  biggest: { date: string; cents: number } | null;
}

/**
 * What `range` came to, from the month's days (each at most what a person can hold, so the
 * total stays under 5e15 cents)
 */
export function rangeStats(days: readonly DaySpent[], range: DayRange): RangeStats {
  const picked = days.filter((d) => inRange(range, d.date));
  const totalCents = picked.reduce((sum, d) => sum + d.cents, 0);
  const n = BigInt(Math.max(picked.length, 1));
  const averageCents = Number((BigInt(totalCents) * 2n + n) / (2n * n));
  let biggest: RangeStats['biggest'] = null;
  for (const d of picked) {
    if (d.cents > 0 && (biggest == null || d.cents > biggest.cents)) {
      biggest = { date: d.date, cents: d.cents };
    }
  }
  return {
    days: picked.length,
    totalCents,
    averageCents: picked.length === 0 ? 0 : averageCents,
    aboveMedian: picked.filter((d) => d.against === 'more').length,
    biggest,
  };
}

/** "Nov 3 – Nov 9, 7 days", or "Nov 3, 1 day" */
export function rangeHeading(range: DayRange, days: number): string {
  const when =
    range.from === range.to
      ? shortDate(range.from)
      : `${shortDate(range.from)} – ${shortDate(range.to)}`;
  return `${when}, ${days === 1 ? '1 day' : `${days} days`}`;
}

/** "2 days over the median", "No day over the median" */
export function aboveText(n: number): string {
  if (n === 0) return 'No day over the median';
  return n === 1 ? '1 day over the median' : `${n} days over the median`;
}

/** What a screen reader hears once a range is picked */
export function rangeSaid(range: DayRange, stats: RangeStats, currency: string): string {
  const parts = [
    rangeHeading(range, stats.days),
    `spent ${formatMoney(stats.totalCents, currency)}`,
    `${formatMoney(stats.averageCents, currency)} a day`,
    aboveText(stats.aboveMedian).toLowerCase(),
  ];
  if (stats.biggest != null) {
    parts.push(
      `biggest ${shortDate(stats.biggest.date)}, ${formatMoney(stats.biggest.cents, currency)}`,
    );
  }
  return `${parts.join(', ')}.`;
}
