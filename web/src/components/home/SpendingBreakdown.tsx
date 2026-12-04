import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react';
import { useId, useState } from 'react';
import type { Category, CategoryTotal, MonthSummary, MonthTrend } from '@shared/api';
import { againstAverage } from '@shared/trend';
import { rollUp } from '../../ledger/derive';
import { sliceColour } from '../../utils/category-colour';
import { monthHeading } from '../../utils/date-input';
import { sharePercent } from '../plan/plan-text';
import type { Part } from './breakdown-chart';
import { arcPath, CHART, callouts, placeCallouts, PULL, shortName } from './breakdown-chart';
import { breakdownLabel, signedMoney, usualShort } from './home-text';
import PageLink from './PageLink';
import classes from './SpendingBreakdown.module.css';

// Where the month's money went, or came from: Expenses and Income, each with its total, a
// ring split by top-level category (subcategories rolled into their parent) with the bigger
// slices named beside it, and under it every category as a list, largest first, with its
// share, what it came to and how it went against the usual (the average of the 11 months
// before). Tapping a slice or a row picks that category: its slice stands out, the others
// fade, the ring's middle and the line under it say what it came to, and "See 12 months"
// opens it on Plan over Overview, so Back returns. Tapping it again, or anywhere else on the
// card, lets it go. Shares are worked in whole numbers; the ring's angles only draw them.

type Kind = 'expense' | 'income';

interface Slice extends Part {
  colour: string;
  amount: string;
  share: string;
  usual: string | null;
}

/** A category's total in each of the 12 months the trend holds, oldest first */
function yearOf(trend: MonthTrend, categories: readonly Category[], kind: Kind, id: string) {
  return trend.months.map(
    (m) =>
      rollUp(kind === 'income' ? m.incomeByCategory : m.spentByCategory, categories).find(
        (top) => top.id === id,
      )?.cents ?? 0,
  );
}

/** The categories of one kind as slices, largest first, each with how far round it runs */
function slicesOf(
  totals: readonly CategoryTotal[],
  categories: readonly Category[],
  kind: Kind,
  trend: MonthTrend | null,
  currency: string,
) {
  const rows = rollUp(totals, categories).filter((r) => r.cents > 0);
  // Every share is of what the rows add up to, so the shares are of the same whole
  const total = rows.reduce((sum, r) => sum + r.cents, 0);
  let turned = 0;
  const slices: Slice[] = rows.map((r) => {
    const from = turned;
    turned += r.cents / total;
    return {
      id: r.id,
      name: r.name,
      cents: r.cents,
      from,
      to: turned,
      colour: sliceColour(categories, r.id),
      amount: signedMoney(r.cents, currency),
      share: sharePercent(r.cents, total),
      usual:
        trend == null
          ? null
          : usualShort(againstAverage(yearOf(trend, categories, kind, r.id)), currency),
    };
  });
  return { slices, total };
}

/** Whether a click landed on something that picks or keeps a pick */
/** How many categories the list shows before Show all */
const LISTED = 5;

const keeps = (e: MouseEvent) =>
  e.target instanceof Element && e.target.closest('[data-keep]') != null;

export default function SpendingBreakdown({
  month,
  isCurrent,
  summary,
  trend,
  categories,
  currency,
}: {
  month: string;
  isCurrent: boolean;
  summary: MonthSummary;
  /** The 12 months ending at `month`, once in; the usual is left out until then */
  trend: MonthTrend | null;
  categories: Category[];
  currency: string;
}) {
  const ids = { title: useId(), panel: useId(), caption: useId() };
  const [kind, setKind] = useState<Kind>('expense');
  const [picked, setPicked] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const trendFits = trend != null && trend.month === month ? trend : null;
  const spent = slicesOf(summary.spentByCategory, categories, 'expense', trendFits, currency);
  const received = slicesOf(summary.incomeByCategory, categories, 'income', trendFits, currency);
  const { slices, total } = kind === 'expense' ? spent : received;
  const chosen = slices.find((s) => s.id === picked) ?? null;
  const monthQuery = isCurrent ? '' : `&month=${month}`;
  const placed = placeCallouts(callouts(slices, total));
  // The largest few, so the calendar stays near; the rest a tap away, and one picked in the
  // ring is always listed
  const pickedAt = slices.findIndex((s) => s.id === picked);
  const listed =
    all || slices.length <= LISTED ? slices : slices.slice(0, Math.max(LISTED, pickedAt + 1));
  const more = slices.length - listed.length;

  const pick = (id: string) => setPicked((now) => (now === id ? null : id));
  const show = (next: Kind) => {
    setKind(next);
    setPicked(null);
    setAll(false);
  };
  // Up and Down move along the list, picking as they go
  const onListKey = (e: KeyboardEvent<HTMLOListElement>) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-id]')];
    const at = rows.findIndex((r) => r === document.activeElement);
    const next = rows[Math.min(rows.length - 1, Math.max(0, at + step))];
    if (next == null) return;
    e.preventDefault();
    next.focus();
    setPicked(next.dataset.id ?? null);
  };

  const tab = (which: Kind, label: string, cents: number) => (
    <button
      type="button"
      role="tab"
      data-keep
      aria-selected={kind === which}
      aria-controls={ids.panel}
      className={classes.tab}
      onClick={() => show(which)}
    >
      <span>{label}</span>{' '}
      <span className={`${classes.tabTotal} sf-tabular`}>{signedMoney(cents, currency)}</span>
    </button>
  );

  const empty =
    kind === 'expense'
      ? isCurrent
        ? 'Nothing spent yet this month.'
        : `Nothing spent in ${monthHeading(month, { short: true })}.`
      : isCurrent
        ? 'Nothing received yet this month.'
        : `Nothing received in ${monthHeading(month, { short: true })}.`;

  return (
    <section
      aria-labelledby={ids.title}
      className={classes.card}
      onClick={(e) => {
        if (!keeps(e)) setPicked(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && picked != null) {
          e.stopPropagation();
          setPicked(null);
        }
      }}
    >
      <h2
        id={ids.title}
        className={classes.title}
      >
        Where it went
      </h2>
      <div
        role="tablist"
        aria-label="Expenses or income"
        className={classes.tabs}
      >
        {tab('expense', 'Expenses', spent.total)}
        {tab('income', 'Income', received.total)}
      </div>
      <div
        id={ids.panel}
        role="tabpanel"
        aria-label={kind === 'expense' ? 'Expenses' : 'Income'}
        className={classes.panel}
      >
        {slices.length === 0 ? (
          <p className={classes.empty}>{empty}</p>
        ) : (
          <>
            <svg
              className={classes.chart}
              viewBox={`0 0 ${CHART.width} ${CHART.height}`}
              role="img"
              aria-label={breakdownLabel(slices, kind === 'expense' ? 'Spending' : 'Income')}
            >
              {slices.length === 1 ? (
                <circle
                  data-keep
                  cx={CHART.cx}
                  cy={CHART.cy}
                  r={(CHART.outer + CHART.inner) / 2}
                  fill="none"
                  stroke={slices[0].colour}
                  strokeWidth={CHART.outer - CHART.inner}
                  className={classes.whole}
                  onClick={() => pick(slices[0].id)}
                >
                  <title>{`${slices[0].name}: ${slices[0].amount}, ${slices[0].share}`}</title>
                </circle>
              ) : (
                slices.map((s) => (
                  <path
                    key={s.id}
                    data-keep
                    d={arcPath(s.from, s.to, s.id === picked ? PULL : 0)}
                    fill={s.colour}
                    className={classes.slice}
                    data-faded={(picked != null && s.id !== picked) || undefined}
                    onClick={() => pick(s.id)}
                  >
                    <title>{`${s.name}: ${s.amount}, ${s.share}`}</title>
                  </path>
                ))
              )}
              {placed.map((c) => (
                <g
                  key={c.id}
                  aria-hidden
                  className={classes.callout}
                  data-faded={(picked != null && c.id !== picked) || undefined}
                >
                  <polyline
                    points={c.line.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                    className={classes.leader}
                  />
                  <text
                    x={c.x}
                    y={c.y}
                    textAnchor={c.side === 'left' ? 'end' : 'start'}
                    className={classes.calloutName}
                  >
                    {shortName(c.name)}
                  </text>
                  <text
                    x={c.x}
                    y={c.y + 13}
                    textAnchor={c.side === 'left' ? 'end' : 'start'}
                    className={`${classes.calloutShare} sf-tabular`}
                  >
                    {c.share}
                  </text>
                </g>
              ))}
              <text
                x={CHART.cx}
                y={CHART.cy - 4}
                textAnchor="middle"
                className={classes.middleLabel}
              >
                {chosen != null
                  ? shortName(chosen.name)
                  : kind === 'expense'
                    ? 'Spent'
                    : 'Received'}
              </text>
              <text
                x={CHART.cx}
                y={CHART.cy + 14}
                textAnchor="middle"
                className={`${classes.middleTotal} sf-tabular`}
              >
                {chosen != null ? chosen.amount : signedMoney(total, currency)}
              </text>
            </svg>
            <div
              id={ids.caption}
              className={classes.caption}
              aria-live="polite"
              data-keep
            >
              {chosen == null ? (
                <span className={classes.hint}>Tap a slice or a category to see it</span>
              ) : (
                <>
                  <span className={classes.captionText}>
                    <strong>{chosen.name}</strong>{' '}
                    <span className="sf-tabular">
                      {chosen.amount} · {chosen.share}
                    </span>
                    {chosen.usual != null && (
                      <span className={classes.usual}> · {chosen.usual}</span>
                    )}
                  </span>
                  <PageLink
                    href={`?plan&category=${chosen.id}${monthQuery}`}
                    className={classes.more}
                  >
                    See 12 months
                  </PageLink>
                </>
              )}
            </div>
            <ol
              className={classes.legend}
              aria-label="Categories, largest first"
              onKeyDown={onListKey}
            >
              {listed.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    data-keep
                    data-id={s.id}
                    aria-pressed={s.id === picked}
                    aria-describedby={s.id === picked ? ids.caption : undefined}
                    className={classes.row}
                    data-faded={(picked != null && s.id !== picked) || undefined}
                    style={{ '--dot': s.colour } as CSSProperties}
                    onClick={() => pick(s.id)}
                  >
                    <span className={`${classes.pill} sf-tabular`}>
                      {s.share === 'under 1%' ? '<1%' : s.share}
                    </span>{' '}
                    <span className={classes.name}>
                      {s.name}
                      {s.usual != null && <span className={classes.usual}> {s.usual}</span>}
                    </span>{' '}
                    <span className={`${classes.amount} sf-tabular`}>{s.amount}</span>
                  </button>
                </li>
              ))}
            </ol>
            {more > 0 && (
              <button
                type="button"
                data-keep
                className={classes.showAll}
                onClick={() => setAll(true)}
              >
                Show all {slices.length} categories
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
