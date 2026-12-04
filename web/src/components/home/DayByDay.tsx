import type { MouseEvent, PointerEvent } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { useCurrency } from '../../profile/ProfileContext';
import type { DayTotal, WeekStart } from '@shared/api';
import { dayByDay } from '../../ledger/day-by-day';
import { monthHeading } from '../../utils/date-input';
import { formatMoney } from '../../utils/money';
import classes from './Home.module.css';
import { DRAG_PX, HOLD_MS, HOLD_SLOP_PX } from '../activity/select-gestures';
import type { DayRange } from './day-range';
import { aboveText, inRange, rangeHeading, rangeOf, rangeSaid, rangeStats } from './day-range';
import { dayLabel, leadingBlanks, shortDate, weekdays } from './home-text';
import PageLink from './PageLink';

/** How long after a pick ends the click it brings is let go, opening nothing */
const AFTER_PICK_MS = 600;

/** The days picked, kept with this page's place in the history so Back finds them */
interface Kept {
  month: string;
  anchor: string;
  end: string;
}

function keptHere(month: string): Kept | null {
  const state: unknown = window.history.state;
  const days =
    typeof state === 'object' && state != null ? (state as { days?: Kept }).days : undefined;
  return days?.month === month ? days : null;
}

function keepHere(days: Kept | null) {
  const state: unknown = window.history.state;
  const now = typeof state === 'object' && state != null ? state : {};
  window.history.replaceState({ ...now, days: days ?? undefined }, '');
}

/** The day a pointer is over: where the browser says, else what it pressed */
function dayUnder(e: PointerEvent): string | null {
  const at =
    typeof document.elementFromPoint === 'function'
      ? document.elementFromPoint(e.clientX, e.clientY)
      : null;
  const target = at ?? (e.target instanceof Element ? e.target : null);
  return target?.closest<HTMLElement>('[data-day]')?.dataset.day ?? null;
}

/** What's still to come on a day this month: the items' names, and whether any is a bill */
export interface DueOnDay {
  names: string[];
  bill: boolean;
}

/** An arrow up (more than the median daily spend) or down (less) */
const Arrow = ({ up }: { up: boolean }) => (
  <svg
    width="8"
    height="6"
    viewBox="0 0 8 6"
    aria-hidden="true"
    className={up ? classes.up : classes.down}
  >
    <path
      d={up ? 'M4 0l4 6H0z' : 'M4 6L0 0h8z'}
      fill="currentColor"
    />
  </svg>
);

// "Day by day": each day of the month against the median daily spend so far (the median of
// each day's spending from the 1st to today, nothing spent as 0). A day above it has an
// amber up arrow, one below it a green down arrow, one on it a plain tile; today is ringed, days to come are grey, and a dot marks a
// bill (amber) or pay (green) still to come. Each day opens Activity on that day. Weeks
// start on the day the person chose. Before anything is spent, it says it fills in.
//
// Several days can be picked together: on a phone or tablet, hold a day, then drag across
// the others; with a mouse, drag across them, or Shift-click the first and the last. The
// days picked are banded, and under the calendar it says what they came to, with a way to
// see their entries on Activity. A tap or click, or Esc, lets them go. Days still to come
// can't be picked. Scrolling never picks: only a finger held still first does.
export default function DayByDay({
  month,
  firstDay,
  lastDay,
  today,
  isCurrent,
  spentByDay,
  due,
  weekStart,
  tapHint,
}: {
  month: string;
  firstDay: string;
  lastDay: string;
  /** The person's own today; an earlier month passes its last day */
  today: string;
  isCurrent: boolean;
  spentByDay: readonly DayTotal[];
  /** What's still to come, by day (this month only) */
  due: ReadonlyMap<string, DueOnDay>;
  weekStart: WeekStart;
  /** A touch screen: says to hold and drag to pick days (a computer, to drag) */
  tapHint: boolean;
}) {
  const homeCurrency = useCurrency();
  const titleId = useId();
  const { middleCents, days } = dayByDay(spentByDay, firstDay, lastDay, today);
  const empty = spentByDay.length === 0;

  // The days picked: where the pick started and where it reaches, kept for Back
  const [pick, setPick] = useState<{ anchor: string; end: string } | null>(() => {
    const days = keptHere(month);
    return days == null ? null : { anchor: days.anchor, end: days.end };
  });
  useEffect(() => {
    keepHere(pick == null ? null : { month, ...pick });
  }, [pick, month]);
  const range: DayRange | null = pick == null ? null : rangeOf(pick.anchor, pick.end);
  const stats = range == null ? null : rangeStats(days, range);
  // Days to come can't be picked: a pick stops at today
  const upTo = (date: string) => (date > today ? today : date);

  const gridRef = useRef<HTMLDivElement>(null);
  const press = useRef<{
    date: string;
    x: number;
    y: number;
    touch: boolean;
    timer: ReturnType<typeof setTimeout> | null;
    picking: boolean;
  } | null>(null);
  // When the last pick ended, so the click it brings opens nothing
  const pickEnded = useRef(0);

  const begin = (date: string) => {
    if (press.current == null) return;
    press.current.picking = true;
    setPick({ anchor: upTo(date), end: upTo(date) });
    if (press.current.touch) navigator.vibrate?.(10);
  };
  const stop = () => {
    if (press.current?.timer != null) clearTimeout(press.current.timer);
    press.current = null;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const date = (e.target as Element).closest<HTMLElement>('[data-day]')?.dataset.day;
    if (date == null || date > today || e.button !== 0 || e.shiftKey) return;
    const touch = e.pointerType !== 'mouse';
    press.current = { date, x: e.clientX, y: e.clientY, touch, timer: null, picking: false };
    if (touch) press.current.timer = setTimeout(() => begin(date), HOLD_MS);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const now = press.current;
    if (now == null) return;
    const moved = Math.hypot(e.clientX - now.x, e.clientY - now.y);
    if (!now.picking) {
      // A finger that moves before the hold is scrolling; a mouse that moves is dragging
      if (now.touch) {
        if (moved > HOLD_SLOP_PX) stop();
        return;
      }
      if (moved < DRAG_PX) return;
      begin(now.date);
    }
    e.preventDefault();
    const under = dayUnder(e);
    if (under != null) setPick((p) => (p == null ? p : { ...p, end: upTo(under) }));
  };
  const onPointerUp = () => {
    if (press.current?.picking) pickEnded.current = Date.now();
    stop();
  };

  // While picking with a finger the page holds still
  useEffect(() => {
    const grid = gridRef.current;
    if (grid == null) return;
    const hold = (e: TouchEvent) => {
      if (press.current?.picking) e.preventDefault();
    };
    grid.addEventListener('touchmove', hold, { passive: false });
    return () => grid.removeEventListener('touchmove', hold);
  });

  // A tap after picking, Shift-click, or a tap that lets the pick go, opens nothing
  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    const date = (e.target as Element).closest<HTMLElement>('[data-day]')?.dataset.day;
    if (Date.now() - pickEnded.current < AFTER_PICK_MS) {
      pickEnded.current = 0;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (date == null) return;
    if (e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (date > today) return;
      setPick((p) => (p == null ? { anchor: date, end: date } : { ...p, end: date }));
      return;
    }
    if (pick != null) {
      e.preventDefault();
      e.stopPropagation();
      setPick(null);
    }
  };

  useEffect(() => {
    if (pick == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPick(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pick]);

  const cells: ((typeof days)[number] | null)[] = [
    ...Array.from({ length: leadingBlanks(firstDay, weekStart) }, () => null),
    ...days,
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));

  return (
    <section
      className={classes.days}
      aria-labelledby={titleId}
    >
      <div className={classes.cardHead}>
        <h2
          id={titleId}
          className={classes.cardTitle}
        >
          Day by day
        </h2>
        {!empty && middleCents != null && (
          <span className={classes.middle}>
            Median daily spend{' '}
            <span className={classes.num}>{formatMoney(middleCents, homeCurrency)}</span>
          </span>
        )}
      </div>
      {empty ? (
        <p className={classes.soft}>Fills in as you log.</p>
      ) : (
        <>
          <div
            ref={gridRef}
            role="grid"
            aria-label={`${monthHeading(month)}, each day against the median daily spend so far`}
            aria-multiselectable
            className={`${classes.grid} ${classes.pickable}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={stop}
            onClickCapture={onClickCapture}
            // A day is a link, which a mouse would otherwise drag away instead of picking
            onDragStart={(e) => e.preventDefault()}
            onContextMenu={(e) => {
              if ((e.target as Element).closest('[data-day]') != null) e.preventDefault();
            }}
          >
            <div
              role="row"
              className={classes.week}
            >
              {weekdays(weekStart).map((d, i) => (
                <span
                  key={i}
                  role="columnheader"
                  className={classes.weekday}
                >
                  {d}
                </span>
              ))}
            </div>
            {weeks.map((week, w) => (
              <div
                key={w}
                role="row"
                className={classes.week}
              >
                {week.map((day, i) => {
                  if (day == null) {
                    return (
                      <span
                        key={i}
                        role="gridcell"
                      />
                    );
                  }
                  const dueOn = isCurrent && day.date >= today ? due.get(day.date) : undefined;
                  const isToday = isCurrent && day.date === today;
                  const picked = inRange(range, day.date);
                  // The band's rounded ends: where the pick starts or stops, or a week does
                  const band = !picked
                    ? undefined
                    : [
                        day.date === range?.from || i === 0 || week[i - 1] == null ? 'start' : '',
                        day.date === range?.to || i === 6 || week[i + 1] == null ? 'end' : '',
                      ]
                        .filter(Boolean)
                        .join(' ') || 'middle';
                  return (
                    <span
                      key={i}
                      role="gridcell"
                      aria-selected={range == null ? undefined : picked}
                      data-band={band}
                      data-edge={
                        picked && (day.date === range?.from || day.date === range?.to)
                          ? ''
                          : undefined
                      }
                      className={classes.cell}
                    >
                      <PageLink
                        href={`?activity&day=${day.date}`}
                        data-day={day.date}
                        draggable={false}
                        aria-label={dayLabel(day, dueOn?.names ?? [], homeCurrency)}
                        aria-current={isToday ? 'date' : undefined}
                        data-against={day.against ?? 'later'}
                        className={classes.day}
                      >
                        <span>{Number(day.date.slice(8))}</span>
                        {(day.against === 'more' || day.against === 'less') && (
                          <Arrow up={day.against === 'more'} />
                        )}
                        {dueOn != null && (
                          <span
                            className={`${classes.dot} ${dueOn.bill ? classes.dotBill : classes.dotPay}`}
                          />
                        )}
                      </PageLink>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
          <div className={classes.legend}>
            <span>
              <Arrow up />
              more
            </span>
            <span>
              <Arrow up={false} />
              less
            </span>
            <span>
              <span className={`${classes.dot} ${classes.dotKey}`} />
              bill or pay due
            </span>
          </div>
          {range == null && (
            <p className={classes.pickHint}>
              {tapHint ? 'Hold and drag to pick days' : 'Drag to pick days'}
            </p>
          )}
          {range != null && stats != null && (
            <section
              aria-label="Days picked"
              className={classes.picked}
            >
              <div className={classes.pickedHead}>
                <span className={classes.pickedTitle}>{rangeHeading(range, stats.days)}</span>
                <button
                  type="button"
                  className={classes.pickedClear}
                  onClick={() => setPick(null)}
                >
                  Clear
                </button>
              </div>
              <dl className={classes.pickedFigures}>
                <div>
                  <dt>Spent</dt>
                  <dd className={classes.num}>{formatMoney(stats.totalCents, homeCurrency)}</dd>
                </div>
                <div>
                  <dt>A day</dt>
                  <dd className={classes.num}>{formatMoney(stats.averageCents, homeCurrency)}</dd>
                </div>
                <div>
                  <dt>Biggest</dt>
                  <dd className={classes.num}>
                    {stats.biggest == null
                      ? 'None'
                      : `${formatMoney(stats.biggest.cents, homeCurrency)}, ${shortDate(stats.biggest.date)}`}
                  </dd>
                </div>
              </dl>
              <div className={classes.pickedFoot}>
                <span className={classes.soft}>{aboveText(stats.aboveMedian)}</span>
                <PageLink
                  href={`?activity&from=${range.from}&to=${range.to}`}
                  className={classes.pickedLink}
                >
                  See these entries
                </PageLink>
              </div>
            </section>
          )}
          <div
            aria-live="polite"
            className={classes.srOnly}
          >
            {range != null && stats != null ? rangeSaid(range, stats, homeCurrency) : ''}
          </div>
        </>
      )}
    </section>
  );
}
