import { describe, expect, test } from 'vitest';
import type { DaySpent } from '../../ledger/day-by-day';
import { RANGE_CHART, barName, rangeChart, rangeTitle } from './range-chart';

// The days picked on Overview's calendar, drawn as a bar a day. The figures are made up.

const day = (date: string, cents: number, against: DaySpent['against'] = 'less'): DaySpent => ({
  date,
  cents,
  against,
});
const nov = (d: number) => `2026-11-${String(d).padStart(2, '0')}`;
const { width, height, top, bottom, maxBar, gap, stub } = RANGE_CHART;
const baseY = height - bottom;

describe('rangeChart', () => {
  test('one day fills the width it may, its bar to the top, the median under it', () => {
    const chart = rangeChart([day(nov(17), 23_500, 'more')], 850, 'MYR');
    expect(chart.bars).toHaveLength(1);
    const [bar] = chart.bars;
    expect(bar.width).toBe(maxBar);
    expect(bar.x).toBe((width - maxBar) / 2);
    expect(bar.y).toBe(top);
    expect(bar.height).toBe(baseY - top);
    expect(bar.over).toBe(true);
    expect(bar.label).toBe('17');
    // 8.50 of 235.00 of the bars' height, from the foot
    expect(chart.medianY).toBeCloseTo(baseY - (850 / 23_500) * (baseY - top), 10);
    expect(chart.peak).toEqual({
      x: bar.x + maxBar / 2,
      y: top - 5,
      text: 'RM 235.00',
      anchor: 'middle',
    });
  });

  test('nine days: first and last numbered, the rest their weekday, the biggest named', () => {
    const cents = [1_200, 0, 3_000, 850, 0, 600, 4_500, 23_500, 900];
    const days = cents.map((c, i) => day(nov(10 + i), c, c > 850 ? 'more' : 'less'));
    const chart = rangeChart(days, 850, 'MYR');
    // Nov 10, 2026 is a Tuesday
    expect(chart.bars.map((b) => b.label)).toEqual(['10', 'W', 'T', 'F', 'S', 'S', 'M', 'T', '18']);
    // Nothing spent is a hairline at the foot; any spending shows
    expect(chart.bars[1].height).toBe(stub);
    expect(chart.bars[1].y).toBe(baseY - stub);
    expect(chart.bars.every((b) => b.y >= top && b.y + b.height === baseY)).toBe(true);
    // Bars sit in their own columns, a gap apart, never wider than they may be
    for (let i = 1; i < chart.bars.length; i++) {
      expect(
        chart.bars[i].x - (chart.bars[i - 1].x + chart.bars[i - 1].width),
      ).toBeGreaterThanOrEqual(gap);
    }
    expect(chart.bars.map((b) => b.over)).toEqual(cents.map((c) => c > 850));
    // The biggest is right of the middle, so the median's key sits at the top left
    expect(chart.medianSide).toBe('start');
    expect(chart.peak?.text).toBe('RM 235.00');
    expect(chart.peak?.x).toBeCloseTo(chart.bars[7].x + chart.bars[7].width / 2, 10);
  });

  test('a whole month of 31 days never crowds: bars fit, labels are every few days', () => {
    const days = Array.from({ length: 31 }, (_, i) =>
      day(`2026-12-${String(i + 1).padStart(2, '0')}`, (i + 1) * 100),
    );
    const chart = rangeChart(days, 1_600, 'MYR');
    expect(chart.bars).toHaveLength(31);
    expect(chart.bars[30].x + chart.bars[30].width).toBeLessThanOrEqual(width);
    expect(chart.bars[0].width).toBeCloseTo(width / 31 - gap, 10);
    const labelled = chart.bars.filter((b) => b.label !== '').map((b) => b.label);
    expect(labelled).toEqual(['1', '7', '13', '19', '25', '31']);
    // The biggest is at the right, so the median's key sits at the top left
    expect(chart.medianSide).toBe('start');
    // The biggest, the last, is anchored inside the drawing
    expect(chart.peak?.anchor).toBe('end');
    expect(chart.peak?.x).toBeCloseTo(width - (width / 31 - (width / 31 - gap)) / 2, 10);
  });

  test('nothing spent on any day: hairlines, no biggest, and the median line only if there is one', () => {
    const days = [day(nov(3), 0, 'less'), day(nov(4), 0, 'less')];
    const withMedian = rangeChart(days, 0, 'MYR');
    expect(withMedian.bars.map((b) => b.height)).toEqual([stub, stub]);
    expect(withMedian.peak).toBeNull();
    expect(withMedian.medianY).toBeNull();
    const before = rangeChart(days, null, 'MYR');
    expect(before.medianY).toBeNull();
  });

  test('a median over every day sets the top, so the line stays in the drawing', () => {
    const chart = rangeChart([day(nov(3), 300), day(nov(4), 500)], 2_000, 'MYR');
    expect(chart.medianY).toBe(top);
    expect(chart.bars[1].height).toBeCloseTo((500 / 2_000) * (baseY - top), 10);
  });
});

describe('rangeTitle and barName', () => {
  test('say the days and how many', () => {
    expect(rangeTitle(nov(10), nov(18), 9)).toBe('Nov 10 – 18 · 9 days');
    expect(rangeTitle(nov(10), nov(10), 1)).toBe('Nov 10 · 1 day');
    expect(rangeTitle('2026-11-25', '2026-12-02', 8)).toBe('Nov 25 – Dec 2 · 8 days');
  });

  test('a bar is named for its day, what it came to and how it went', () => {
    expect(barName(day(nov(17), 23_500, 'more'), 'MYR')).toBe(
      'Tue, Nov 17, RM 235.00, over the median',
    );
    expect(barName(day(nov(16), 300, 'less'), 'MYR')).toBe(
      'Mon, Nov 16, RM 3.00, under the median',
    );
    expect(barName(day(nov(15), 850, 'same'), 'MYR')).toBe('Sun, Nov 15, RM 8.50, on the median');
    expect(barName(day(nov(14), 0, 'less'), 'MYR')).toBe('Sat, Nov 14, nothing spent');
  });
});
