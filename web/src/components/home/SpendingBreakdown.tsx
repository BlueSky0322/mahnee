import type { CSSProperties } from 'react';
import { useId } from 'react';
import type { Category, MonthSummary, MonthTrend } from '@shared/api';
import { againstAverage } from '@shared/trend';
import { rollUp } from '../../ledger/derive';
import { categoryColour } from '../../utils/category-colour';
import { monthHeading } from '../../utils/date-input';
import { sharePercent } from '../plan/plan-text';
import { breakdownLabel, signedMoney, usualShort } from './home-text';
import PageLink from './PageLink';
import classes from './SpendingBreakdown.module.css';

// Where the month's spending went: a ring split by top-level category (subcategories rolled
// into their parent), each slice in its category's colour, and beside it the same
// categories as a list, largest first, with what was spent, its share of the month's
// spending and how it went against the usual (the average of the 11 months before). Each
// row opens the category's 12 months on Plan, over Overview so Back returns. The shares are
// whole percents worked in whole numbers; the ring's angles only draw them.

/** The ring's size, its outer and inner radius, in the drawing's own units */
const SIZE = 160;
const OUTER = 78;
const INNER = 52;

interface Slice {
  id: string;
  name: string;
  cents: number;
  colour: string;
  amount: string;
  share: string;
  usual: string | null;
}

/** A point on a circle of radius `r` round the ring's middle, `turn` of the way round */
function at(r: number, turn: number) {
  const angle = turn * 2 * Math.PI - Math.PI / 2;
  return `${(SIZE / 2 + r * Math.cos(angle)).toFixed(3)} ${(SIZE / 2 + r * Math.sin(angle)).toFixed(3)}`;
}

/** The ring's part from `from` to `to` of the way round */
function arc(from: number, to: number) {
  const large = to - from > 0.5 ? 1 : 0;
  return [
    `M ${at(OUTER, from)}`,
    `A ${OUTER} ${OUTER} 0 ${large} 1 ${at(OUTER, to)}`,
    `L ${at(INNER, to)}`,
    `A ${INNER} ${INNER} 0 ${large} 0 ${at(INNER, from)}`,
    'Z',
  ].join(' ');
}

/** A category's spending in each of the 12 months the trend holds, oldest first */
function yearOf(trend: MonthTrend, categories: readonly Category[], id: string) {
  return trend.months.map(
    (m) => rollUp(m.spentByCategory, categories).find((top) => top.id === id)?.cents ?? 0,
  );
}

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
  const titleId = useId();
  const rows = rollUp(summary.spentByCategory, categories).filter((r) => r.cents > 0);
  // Every share is of what the rows add up to, so the shares are of the same whole
  const total = rows.reduce((sum, r) => sum + r.cents, 0);
  const trendFits = trend != null && trend.month === month;
  const slices: Slice[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    cents: r.cents,
    colour: categoryColour(categories, r.id),
    amount: signedMoney(r.cents, currency),
    share: sharePercent(r.cents, total),
    usual: trendFits ? usualShort(againstAverage(yearOf(trend, categories, r.id)), currency) : null,
  }));
  const monthQuery = isCurrent ? '' : `&month=${month}`;

  let turned = 0;
  const marks = slices.map((s) => {
    const from = turned;
    turned += s.cents / total;
    return { ...s, from, to: turned };
  });

  return (
    <section
      aria-labelledby={titleId}
      className={classes.card}
    >
      <h2
        id={titleId}
        className={classes.title}
      >
        Where it went
      </h2>
      {slices.length === 0 ? (
        <p className={classes.empty}>
          {isCurrent
            ? 'Nothing spent yet this month.'
            : `Nothing spent in ${monthHeading(month, { short: true })}.`}
        </p>
      ) : (
        <div className={classes.breakdown}>
          <svg
            className={classes.ring}
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            role="img"
            aria-label={breakdownLabel(slices)}
          >
            {marks.length === 1 ? (
              <circle
                cx={SIZE / 2}
                cy={SIZE / 2}
                r={(OUTER + INNER) / 2}
                fill="none"
                stroke={marks[0].colour}
                strokeWidth={OUTER - INNER}
              >
                <title>{`${marks[0].name}: ${marks[0].amount}, ${marks[0].share}`}</title>
              </circle>
            ) : (
              marks.map((m) => (
                <path
                  key={m.id}
                  d={arc(m.from, m.to)}
                  fill={m.colour}
                  className={classes.slice}
                >
                  <title>{`${m.name}: ${m.amount}, ${m.share}`}</title>
                </path>
              ))
            )}
            <text
              x={SIZE / 2}
              y={SIZE / 2 - 4}
              textAnchor="middle"
              className={classes.ringLabel}
            >
              Spent
            </text>
            <text
              x={SIZE / 2}
              y={SIZE / 2 + 14}
              textAnchor="middle"
              className={`${classes.ringTotal} sf-tabular`}
            >
              {signedMoney(total, currency)}
            </text>
          </svg>
          <ol
            className={classes.legend}
            aria-label="Categories, largest first"
          >
            {slices.map((s) => (
              <li key={s.id}>
                <PageLink
                  href={`?plan&category=${s.id}${monthQuery}`}
                  push
                  className={classes.row}
                  style={{ '--dot': s.colour } as CSSProperties}
                >
                  <span
                    className={classes.dot}
                    aria-hidden
                  />
                  <span className={classes.name}>
                    {s.name}
                    {s.usual != null && <span className={classes.usual}>{s.usual}</span>}
                  </span>
                  <span className={`${classes.figures} sf-tabular`}>
                    <span className={classes.amount}>{s.amount}</span>
                    <span className={classes.share}>{s.share}</span>
                  </span>
                </PageLink>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
