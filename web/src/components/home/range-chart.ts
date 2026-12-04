import type { DaySpent } from '../../ledger/day-by-day';
import { formatMoney } from '../../utils/money';

// The days picked on Overview's calendar as a small column chart: one bar a day in date
// order, against the month's median daily spend. Amounts stay in whole cents; only the
// pixels are worked out in floating point, from them.

/** The drawing's size, in its own units */
export const RANGE_CHART = {
  width: 320,
  height: 128,
  /** Room over the bars for the biggest day's amount */
  top: 18,
  /** Room under them for the days' labels */
  bottom: 18,
  /** The widest a bar gets, and the gap between bars */
  maxBar: 24,
  gap: 2,
  /** A day with nothing spent: a hairline at the foot */
  stub: 1,
  /** The least a day with some spending shows, so it never reads as nothing */
  least: 3,
} as const;

export interface RangeBar {
  date: string;
  cents: number;
  /** Over the median ('more'), on or under it, or nothing to say */
  over: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Where the bar's column starts and how wide it is, for a hit target bigger than it */
  slotX: number;
  slotWidth: number;
  /** Under the bar: its weekday's letter or its day of the month, or nothing */
  label: string;
}

export interface RangeChart {
  bars: RangeBar[];
  /** Where the dashed median line runs; null with no median yet */
  medianY: number | null;
  /** The top corner its key sits in: the one away from the biggest day's amount */
  medianSide: 'start' | 'end';
  /** The biggest day's amount over its bar; null when nothing was spent */
  peak: { x: number; y: number; text: string; anchor: 'start' | 'middle' | 'end' } | null;
  /** The foot of the bars */
  baseY: number;
}

const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const weekdayOf = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};
const dayOf = (date: string) => String(Number(date.slice(8)));

/**
 * The bars for `days` (in date order, at most a month's), scaled so the taller of the
 * biggest day and the median reaches the top. Up to ten days each has a label, the first and
 * last their day of the month and the rest their weekday's letter; past ten, every few days
 * and the last are numbered, so 31 never crowd.
 */
export function rangeChart(
  days: readonly DaySpent[],
  medianCents: number | null,
  currency: string,
): RangeChart {
  const { width, height, top, bottom, maxBar, gap, stub, least } = RANGE_CHART;
  const baseY = height - bottom;
  const plot = baseY - top;
  const n = Math.max(days.length, 1);
  const slot = width / n;
  const barWidth = Math.max(1, Math.min(maxBar, slot - gap));
  const most = days.reduce((m, d) => Math.max(m, d.cents), 0);
  const scaleTop = Math.max(most, medianCents ?? 0);
  // Pixels from whole cents: the only division in floating point, and only for drawing
  const px = (cents: number) => (scaleTop === 0 ? 0 : (cents / scaleTop) * plot);
  const every = days.length <= 10 ? 1 : Math.ceil(days.length / 6);

  const bars = days.map((d, i): RangeBar => {
    const height_ = d.cents === 0 ? stub : Math.max(least, px(d.cents));
    const slotX = i * slot;
    const last = i === days.length - 1;
    const label =
      days.length <= 10
        ? i === 0 || last
          ? dayOf(d.date)
          : weekdayOf(d.date)
        : i % every === 0 || last
          ? dayOf(d.date)
          : '';
    return {
      date: d.date,
      cents: d.cents,
      over: d.against === 'more',
      x: slotX + (slot - barWidth) / 2,
      y: baseY - height_,
      width: barWidth,
      height: height_,
      slotX,
      slotWidth: slot,
      label,
    };
  });
  // A label just before the last that would run into it is left out
  if (days.length > 10 && bars.length >= 2) {
    const lastAt = bars.length - 1;
    for (let i = lastAt - 1; i >= 0 && i > lastAt - every; i--) {
      if (bars[i].label !== '' && (lastAt - i) * slot < 18) bars[i].label = '';
    }
  }

  let peak: RangeChart['peak'] = null;
  if (most > 0) {
    const bar = bars.find((b) => b.cents === most)!;
    const centre = bar.x + bar.width / 2;
    const anchor = centre < 40 ? 'start' : centre > width - 40 ? 'end' : 'middle';
    peak = {
      x: anchor === 'start' ? bar.x : anchor === 'end' ? bar.x + bar.width : centre,
      y: bar.y - 5,
      text: formatMoney(most, currency),
      anchor,
    };
  }

  // The median's key sits in a top corner, away from the biggest day's amount
  const medianSide: 'start' | 'end' = peak != null && peak.x < width / 2 ? 'end' : 'start';

  return {
    bars,
    medianSide,
    medianY: medianCents == null || scaleTop === 0 ? null : baseY - px(medianCents),
    peak,
    baseY,
  };
}

/** "Nov 10 – 18 · 9 days", "Nov 10 · 1 day" */
export function rangeTitle(from: string, to: string, days: number): string {
  const month = (date: string) => {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short' });
  };
  const count = days === 1 ? '1 day' : `${days} days`;
  if (from === to) return `${month(from)} ${dayOf(from)} · ${count}`;
  const end = from.slice(0, 7) === to.slice(0, 7) ? dayOf(to) : `${month(to)} ${dayOf(to)}`;
  return `${month(from)} ${dayOf(from)} – ${end} · ${count}`;
}

/** A bar's name: "Tue, Nov 17, RM 235.00, over the median" */
export function barName(day: DaySpent, currency: string): string {
  const [y, m, d] = day.date.split('-').map(Number);
  const when = new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  if (day.cents === 0) return `${when}, nothing spent`;
  const against =
    day.against === 'more'
      ? 'over the median'
      : day.against === 'same'
        ? 'on the median'
        : day.against === 'less'
          ? 'under the median'
          : null;
  return [when, formatMoney(day.cents, currency), against].filter(Boolean).join(', ');
}
