import { describe, expect, test } from 'vitest';
import type { DaySpent } from '../../ledger/day-by-day';
import { aboveText, inRange, rangeHeading, rangeOf, rangeSaid, rangeStats } from './day-range';

const day = (date: string, cents: number, against: DaySpent['against']): DaySpent => ({
  date,
  cents,
  against,
});

/** 10.00, 0, 3.00, 0, 5.00 against a median of 1.50 */
const DAYS = [
  day('2026-11-01', 1_000, 'more'),
  day('2026-11-02', 0, 'less'),
  day('2026-11-03', 300, 'more'),
  day('2026-11-04', 0, 'less'),
  day('2026-11-05', 500, 'more'),
  day('2026-11-06', 0, null),
];

describe('picking days', () => {
  test('the range runs from the earlier day to the later, whichever came first', () => {
    expect(rangeOf('2026-11-05', '2026-11-03')).toEqual({ from: '2026-11-03', to: '2026-11-05' });
    expect(inRange({ from: '2026-11-03', to: '2026-11-05' }, '2026-11-05')).toBe(true);
    expect(inRange({ from: '2026-11-03', to: '2026-11-05' }, '2026-11-06')).toBe(false);
    expect(inRange(null, '2026-11-03')).toBe(false);
  });

  test('what they came to: the total, an average day rounded half up, the days over', () => {
    expect(rangeStats(DAYS, rangeOf('2026-11-03', '2026-11-05'))).toEqual({
      days: 3,
      totalCents: 800,
      // 266.67 rounds to 267
      averageCents: 267,
      aboveMedian: 2,
      biggest: { date: '2026-11-05', cents: 500 },
    });
    // 1.50 a day exactly, and half a cent rounds up
    expect(
      rangeStats([day('2026-11-01', 1, 'more'), day('2026-11-02', 2, 'more')], {
        from: '2026-11-01',
        to: '2026-11-02',
      }).averageCents,
    ).toBe(2);
  });

  test('days with nothing spent have no biggest, and the earliest wins a tie', () => {
    expect(rangeStats(DAYS, rangeOf('2026-11-02', '2026-11-02')).biggest).toBeNull();
    expect(
      rangeStats([day('2026-11-01', 500, 'more'), day('2026-11-02', 500, 'more')], {
        from: '2026-11-01',
        to: '2026-11-02',
      }).biggest,
    ).toEqual({ date: '2026-11-01', cents: 500 });
  });

  test('stay exact at the largest a person can hold', () => {
    const big = 4_999_999_999_999_999;
    const stats = rangeStats(
      [day('2026-11-01', big, 'more'), day('2026-11-02', 0, 'less'), day('2026-11-03', 0, 'less')],
      { from: '2026-11-01', to: '2026-11-03' },
    );
    expect(stats.totalCents).toBe(big);
    expect(stats.averageCents).toBe(1_666_666_666_666_666);
  });

  test('the words', () => {
    expect(rangeHeading(rangeOf('2026-11-03', '2026-11-05'), 3)).toBe('Nov 3 – Nov 5, 3 days');
    expect(rangeHeading(rangeOf('2026-11-03', '2026-11-03'), 1)).toBe('Nov 3, 1 day');
    expect(aboveText(0)).toBe('No day over the median');
    expect(aboveText(1)).toBe('1 day over the median');
    const range = rangeOf('2026-11-03', '2026-11-05');
    expect(rangeSaid(range, rangeStats(DAYS, range), 'MYR')).toBe(
      'Nov 3 – Nov 5, 3 days, spent RM 8.00, RM 2.67 a day, 2 days over the median, biggest Nov 5, RM 5.00.',
    );
  });
});
