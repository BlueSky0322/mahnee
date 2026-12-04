import { useState } from 'react';
import { CloseIcon } from '../ui/icons';
import type { DaySpent } from '../../ledger/day-by-day';
import { navigate } from '../../hooks/useRoute';
import { formatMoney } from '../../utils/money';
import type { DayRange, RangeStats } from './day-range';
import { rangeSaid } from './day-range';
import PageLink from './PageLink';
import { RANGE_CHART, barName, rangeChart, rangeTitle } from './range-chart';
import classes from './Home.module.css';

// What the days picked on the calendar came to: a bar a day against the median daily spend,
// the biggest day's amount over its bar, then what they came to and an average day. Tapping
// or pointing at a bar says that day; tapping it again (or See day) opens it on Activity.

/** A bar's top, rounded 4 units, square at its foot */
function barPath(x: number, y: number, w: number, h: number, baseY: number) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${baseY} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${baseY} Z`;
}

export default function RangeCard({
  range,
  stats,
  days,
  medianCents,
  currency,
  onClear,
}: {
  range: DayRange;
  stats: RangeStats;
  /** The days picked, in date order */
  days: readonly DaySpent[];
  medianCents: number | null;
  currency: string;
  onClear: () => void;
}) {
  const [shown, setShown] = useState<string | null>(null);
  // The bar last tapped: a second tap on it opens its day. Pointing or the keyboard only
  // says the day, so the hover a tap brings with it never counts as the first tap.
  const [tapped, setTapped] = useState<string | null>(null);
  const chart = rangeChart(days, medianCents, currency);
  const { width, height } = RANGE_CHART;
  const shownDay = days.find((d) => d.date === shown) ?? null;
  const dayHref = (date: string) => `?activity&day=${date}`;

  return (
    <section
      aria-label="Days picked"
      className={classes.picked}
    >
      <div className={classes.pickedHead}>
        <span className={classes.pickedTitle}>{rangeTitle(range.from, range.to, stats.days)}</span>
        <button
          type="button"
          aria-label="Clear"
          className={classes.pickedClear}
          onClick={onClear}
        >
          <CloseIcon
            size={16}
            aria-hidden
          />
        </button>
      </div>
      <div className={classes.rangeChart}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={rangeSaid(range, stats, currency)}
          className={classes.rangeSvg}
        >
          {chart.bars.map((b) => (
            <path
              key={b.date}
              d={barPath(b.x, b.y, b.width, b.height, chart.baseY)}
              className={b.over ? classes.barOver : classes.barUnder}
              data-faded={(shown != null && shown !== b.date) || undefined}
            />
          ))}
          {chart.medianY != null && medianCents != null && (
            <g className={classes.median}>
              <line
                x1={0}
                x2={width}
                y1={chart.medianY}
                y2={chart.medianY}
              />
              {/* Its key: a dash of the line and what it is, in a top corner */}
              <line
                x1={chart.medianSide === 'end' ? width - 12 : 0}
                x2={chart.medianSide === 'end' ? width : 12}
                y1={6}
                y2={6}
              />
              <text
                x={chart.medianSide === 'end' ? width - 16 : 16}
                y={9.5}
                textAnchor={chart.medianSide === 'end' ? 'end' : 'start'}
              >
                median {formatMoney(medianCents, currency)}
              </text>
            </g>
          )}
          {chart.peak != null && (
            <text
              x={chart.peak.x}
              y={chart.peak.y}
              textAnchor={chart.peak.anchor}
              className={`${classes.peak} sf-tabular`}
            >
              {chart.peak.text}
            </text>
          )}
          {chart.bars.map(
            (b) =>
              b.label !== '' && (
                <text
                  key={`l${b.date}`}
                  x={b.slotX + b.slotWidth / 2}
                  y={height - 4}
                  textAnchor="middle"
                  className={classes.barLabel}
                >
                  {b.label}
                </text>
              ),
          )}
        </svg>
        {/* Each day's column, the whole height, so a bar is easy to hit */}
        <div className={classes.barHits}>
          {chart.bars.map((b, i) => (
            <button
              key={b.date}
              type="button"
              aria-label={barName(days[i], currency)}
              aria-pressed={shown === b.date}
              className={classes.barHit}
              style={{
                left: `${(b.slotX / width) * 100}%`,
                width: `${(b.slotWidth / width) * 100}%`,
              }}
              onMouseEnter={() => setShown(b.date)}
              onFocus={() => setShown(b.date)}
              onClick={() => {
                if (tapped === b.date) {
                  navigate(dayHref(b.date));
                  return;
                }
                setTapped(b.date);
                setShown(b.date);
              }}
            />
          ))}
        </div>
      </div>
      <p
        className={classes.barCaption}
        aria-live="polite"
      >
        {shownDay != null && (
          <>
            <span>{barName(shownDay, currency)}</span>
            <PageLink
              href={dayHref(shownDay.date)}
              className={classes.pickedLink}
            >
              See day
            </PageLink>
          </>
        )}
      </p>
      <p className={classes.pickedFigures}>
        <span>
          <strong className={classes.num}>{formatMoney(stats.totalCents, currency)}</strong>{' '}
          <small>spent</small>
        </span>
        <span aria-hidden> · </span>
        <span>
          <strong className={classes.num}>{formatMoney(stats.averageCents, currency)}</strong>{' '}
          <small>a day</small>
        </span>
      </p>
      <PageLink
        href={`?activity&from=${range.from}&to=${range.to}`}
        className={classes.pickedFoot}
      >
        See these entries
      </PageLink>
    </section>
  );
}
