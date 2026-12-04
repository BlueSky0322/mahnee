import { Button } from '@mantine/core';
import { useEffect, useId, useMemo } from 'react';
import type { Account, Category, Ledger, MonthSummary, WeekStart } from '@shared/api';
import { categoriesOrDefaults } from '@shared/categories';
import { periodDay } from '@shared/period';
import { useIsDesktop } from '../../hooks/useBreakpoints';
import { ALL_EXPENSES, ALL_INCOME, navigate } from '../../hooks/useRoute';
import { budgetLines } from '../../ledger/budgets';
import { monthEndForecast, nextPay } from '../../ledger/forecast';
import { useKnownMonthStart, useMonths } from '../../ledger/month-start';
import {
  useAccounts,
  useMonthSummary,
  useMonthTrend,
  useWholeLedger,
} from '../../ledger/useLedger';
import { useProfile, useCurrency } from '../../profile/ProfileContext';
import { monthHeading } from '../../utils/date-input';
import Freshness from '../common/Freshness';
import MonthBar from '../common/MonthBar';
import Skeleton, { Loading } from '../ui/Skeleton';
import DayByDay, { type DueOnDay } from './DayByDay';
import classes from './Home.module.css';
import HomeBudgets from './HomeBudgets';
import {
  expensesLine,
  heroLine,
  incomeLine,
  namesAccount,
  runningFast,
  signedMoney,
} from './home-text';
import PageLink from './PageLink';
import { recurringName } from './recurring-text';
import SpendingBreakdown from './SpendingBreakdown';
import ConversionPending from '../common/ConversionPending';

/** Overview's address for `month`: this month's (`current`) names none */
const overviewAddress = (month: string, current: string) =>
  month >= current ? '?overview' : `?overview&month=${month}`;

// The month in figures: where it will land with the sum under it, spent so far and what came
// in (each opening its last 12 months), where the spending went by category, a day by day
// calendar against the median day and the budgets with a marker for today. The entries, and
// what's due or still to sort, live in Activity, the first screen. An earlier month (`month`,
// ?overview&month=2026-10; null for this one) says what it left instead, with its days and
// budgets. Until the first account is added, the first run takes its place (App.tsx).
const OverviewPage = ({ month }: { month: string | null }) => {
  const { accounts, failed, retry } = useAccounts();
  const isDesktop = useIsDesktop() === true;
  const { current } = useMonths();
  // An address naming this month, or one still to come, is this month's own address, once
  // it's known when the person's month starts
  const known = useKnownMonthStart() != null;
  const later = month != null && month >= current.month;
  const unread = new URLSearchParams(window.location.search).get('month') != null && month == null;
  useEffect(() => {
    if (known && (later || unread)) navigate('?overview', { replace: true });
  }, [known, later, unread]);
  // The person's month (shared/period.ts): one named after this one is this one
  const shown = month != null && month < current.month ? month : current.month;
  return (
    <div className={isDesktop ? `${classes.page} ${classes.desktop}` : classes.page}>
      {/* The same header while the accounts load and after */}
      <Header
        month={shown}
        isDesktop={isDesktop}
      />
      {accounts != null ? (
        <Glance
          month={shown}
          isDesktop={isDesktop}
        />
      ) : failed ? (
        <div className={`${classes.card} ${classes.failed}`}>
          <p className={classes.soft}>Couldn&apos;t load your accounts.</p>
          <Button
            variant="default"
            onClick={retry}
          >
            Try again
          </Button>
        </div>
      ) : (
        <Loading
          label="Loading Overview"
          className={classes.loading}
        >
          <Skeleton
            width={220}
            height={44}
          />
          <Skeleton
            width="100%"
            height={96}
          />
          <Skeleton
            width="100%"
            height={320}
          />
        </Loading>
      )}
    </div>
  );
};

export default OverviewPage;

/** What Overview works out from the ledger and the month's totals */
interface Figures {
  isCurrent: boolean;
  today: string;
  firstDay: string;
  lastDay: string;
  at: { day: number; days: number };
}

function Glance({ month, isDesktop }: { month: string; isDesktop: boolean }) {
  const months = useMonths();
  const current = months.current.month;
  const isCurrent = month >= current;
  const { today } = months;
  const { summary, failed: monthFailed, retry: retryMonth } = useMonthSummary(month);
  const { trend } = useMonthTrend(month);
  const currency = useCurrency();
  // The month's days as the server summed them, once they're in; the person's month until
  // then (shared/period.ts), so the figures and their days never disagree
  const { firstDay, lastDay } = summary ?? months.of(month);
  const figures: Figures = {
    isCurrent,
    today: isCurrent ? today : lastDay,
    firstDay,
    lastDay,
    at: periodDay(firstDay, lastDay, isCurrent ? today : lastDay),
  };
  const { data: ledger } = useWholeLedger();
  const { profile } = useProfile();
  const weekStart: WeekStart = profile?.settings.weekStart ?? 'monday';

  const categories = useMemo(() => categoriesOrDefaults(ledger?.categories ?? []), [ledger]);
  const lines = summary == null ? null : budgetLines(summary, categories);
  const due = isCurrent && ledger != null ? dueByDay(ledger, categories, today, lastDay) : null;

  // The three answers show together, once the balances and the month's totals are in (or
  // the totals couldn't be had, when the month end shows alone and the month says so)
  const answered = ledger != null && (summary != null || monthFailed);
  const failedMonth = summary == null && monthFailed && (
    <div className={`${classes.card} ${classes.failed}`}>
      <p className={classes.soft}>Couldn&apos;t load this month.</p>
      <Button
        variant="default"
        onClick={retryMonth}
      >
        Try again
      </Button>
    </div>
  );
  const placeholder = (height: number) =>
    !monthFailed && (
      <Skeleton
        width="100%"
        height={height}
      />
    );
  const breakdown =
    summary == null ? (
      placeholder(240)
    ) : (
      <SpendingBreakdown
        month={month}
        isCurrent={isCurrent}
        summary={summary}
        trend={trend}
        categories={categories}
        currency={currency}
      />
    );
  const days =
    summary == null ? (
      placeholder(isDesktop ? 300 : 340)
    ) : (
      <div className={`${classes.card} ${classes.daysCard}`}>
        <DayByDay
          month={month}
          firstDay={figures.firstDay}
          lastDay={figures.lastDay}
          today={figures.today}
          isCurrent={isCurrent}
          spentByDay={summary.spentByDay}
          due={due ?? new Map()}
          weekStart={weekStart}
          tapHint={!isDesktop}
        />
      </div>
    );
  const budgets = lines != null && (
    <div className={`${classes.card} ${classes.budgetsCard}`}>
      <HomeBudgets
        lines={lines}
        at={figures.at}
        isCurrent={isCurrent}
        short={isDesktop}
      />
    </div>
  );

  // The charts first (where it went, and the days), then the figures and budgets under them
  return (
    <>
      {failedMonth}
      {isDesktop ? (
        <div
          data-home-row
          className={classes.split}
        >
          {breakdown}
          {days}
        </div>
      ) : (
        <>
          {breakdown}
          {days}
        </>
      )}
      <Answers
        month={month}
        figures={figures}
        summary={answered ? summary : null}
        ledger={answered ? ledger : null}
        lines={lines}
        isDesktop={isDesktop}
      />
      {budgets}
    </>
  );
}

/**
 * What's still to come this month (to its last day, `end`), by day, for the calendar's dots
 * and day names
 */
function dueByDay(ledger: Ledger, categories: Category[], today: string, end: string) {
  const due = new Map<string, DueOnDay>();
  for (const item of monthEndForecast(ledger, today, end).items) {
    if (item.date < today) continue;
    const day = due.get(item.date) ?? { names: [], bill: false };
    const itemName = recurringName(item.recurring, categories);
    if (!day.names.includes(itemName)) day.names.push(itemName);
    day.bill ||= item.cents < 0;
    due.set(item.date, day);
  }
  return due;
}

/**
 * The page's title, then the month it shows with arrows to the months either side and a
 * picker for any other, as Activity's; a phone's or tablet's stay at the top as it scrolls.
 * Each month is a visit of its own, as the arrows always made it, so Back returns to the
 * one before.
 */
function Header({ month, isDesktop }: { month: string; isDesktop: boolean }) {
  const { current: thisOne } = useMonths();
  const current = thisOne.month;
  return (
    <header className={isDesktop ? classes.header : `${classes.header} sf-pinned`}>
      <div className={classes.titleRow}>
        <h1 className={classes.title}>Overview</h1>
        {/* How fresh the figures are, at the title's end; a computer's is in the sidebar */}
        {!isDesktop && (
          <Freshness
            month={month}
            reserve
          />
        )}
      </div>
      <MonthBar
        month={month}
        onGo={(to) => navigate(overviewAddress(to, current))}
      />
    </header>
  );
}

/**
 * The three answers: where the month will land (or, for an earlier month, what it left),
 * what was spent so far and what came in
 */
function Answers({
  month,
  figures,
  summary,
  ledger,
  lines,
  isDesktop,
}: {
  month: string;
  figures: Figures;
  summary: MonthSummary | null;
  ledger: Ledger | null;
  lines: ReturnType<typeof budgetLines> | null;
  isDesktop: boolean;
}) {
  const homeCurrency = useCurrency();
  const heroId = useId();
  const { isCurrent, today, at } = figures;
  const planHref = isCurrent ? '?plan' : `?plan&month=${month}`;
  const name = monthHeading(month, { short: true });

  let hero: {
    eyebrow: string;
    cents: number | null;
    line: ReturnType<typeof heroLine> | null;
    /** The line is words alone (the one account's name), drawn without the figures' tracking */
    words?: boolean;
  };
  if (isCurrent) {
    const forecast = ledger == null ? null : monthEndForecast(ledger, today, figures.lastDay);
    const listed: Account[] = ledger?.accounts.filter((a) => !a.archived) ?? [];
    hero = {
      eyebrow: 'Expected at month end',
      cents: forecast?.cents ?? null,
      words: forecast != null && namesAccount(listed, forecast.billsCents, forecast.payCents),
      line:
        forecast == null
          ? null
          : heroLine({
              accounts: listed,
              balancesCents: forecast.balancesCents,
              billsCents: forecast.billsCents,
              payCents: forecast.payCents,
              currency: homeCurrency,
            }),
    };
  } else {
    hero = { eyebrow: `Left in ${name}`, cents: summary?.leftCents ?? null, line: null };
  }

  const pay = ledger == null ? null : nextPay(ledger);
  const payName =
    pay == null
      ? null
      : recurringName(pay.recurring, categoriesOrDefaults(ledger?.categories ?? []));
  const spentLine =
    summary == null || !isCurrent
      ? null
      : expensesLine(summary.spentCents, at, lines == null ? null : runningFast(lines, at));
  const incomeText = !isCurrent
    ? null
    : incomeLine(pay == null || payName == null ? null : { name: payName, date: pay.due });

  const figure = (cents: number | null, big: boolean) =>
    cents == null ? (
      <Skeleton
        width={big ? 220 : 110}
        height={big ? 40 : 22}
      />
    ) : (
      <span className={big ? classes.heroFigure : classes.cardFigure}>
        {signedMoney(cents, homeCurrency)}
        <ConversionPending />
      </span>
    );

  // As drawn: on a phone one run of words, the amounts in their colours; on a computer each
  // part kept on one line, the bills in the line's colour and the whole pay part positive
  const line =
    hero.line &&
    (isDesktop ? (
      <span className={`${classes.heroLine} ${classes.heroParts}`}>
        <span className={classes.part}>{hero.line.today}</span>{' '}
        {hero.line.bills != null && (
          <>
            <span className={classes.part}>{`${hero.line.bills} bills`}</span>{' '}
          </>
        )}
        {hero.line.pay != null && (
          <span className={`${classes.part} ${classes.pos}`}>{`${hero.line.pay} pay`}</span>
        )}
      </span>
    ) : (
      <span className={hero.words ? `${classes.heroLine} ${classes.words}` : classes.heroLine}>
        {hero.line.today}
        {hero.line.bills != null && (
          <>
            {' '}
            <span className={classes.neg}>{hero.line.bills}</span> bills
          </>
        )}
        {hero.line.pay != null && (
          <>
            {' '}
            <span className={classes.pos}>{hero.line.pay}</span> pay
          </>
        )}
      </span>
    ));

  // Each card opens its last 12 months, over Overview so Back returns
  const card = (label: string, cents: number | null, sub: string | null, href: string) => (
    <PageLink
      href={href}
      className={`${classes.card} ${classes.answer}`}
    >
      <span className={classes.answerLabel}>{label}</span>
      {figure(cents, false)}
      {sub != null && <span className={classes.answerLine}>{lineWithFast(sub, isDesktop)}</span>}
    </PageLink>
  );
  const spentCard = card(
    'Expenses so far',
    summary?.spentCents ?? null,
    spentLine,
    `${planHref}&category=${ALL_EXPENSES}`,
  );
  const incomeCard = card(
    'Income',
    summary?.incomeCents ?? null,
    incomeText,
    `${planHref}&category=${ALL_INCOME}`,
  );

  if (isDesktop) {
    return (
      <section
        aria-label={`${name} at a glance`}
        className={classes.glance}
      >
        <PageLink
          href={isCurrent ? '?plan=scheduled' : planHref}
          className={`${classes.card} ${classes.answer}`}
        >
          <span className={classes.answerLabel}>{hero.eyebrow}</span>
          {figure(hero.cents, false)}
          {line}
        </PageLink>
        {spentCard}
        {incomeCard}
      </section>
    );
  }
  return (
    <>
      <section
        aria-labelledby={heroId}
        className={classes.hero}
      >
        <p
          id={heroId}
          className={classes.eyebrow}
        >
          {hero.eyebrow}
        </p>
        {figure(hero.cents, true)}
        {line}
      </section>
      <div className={classes.cards}>
        {spentCard}
        {incomeCard}
      </div>
    </>
  );
}

/** On a computer, the budget running fast stands out in the due colour, as drawn */
function lineWithFast(line: string, isDesktop: boolean) {
  const at = line.indexOf(' · ');
  if (!isDesktop || at < 0 || !line.endsWith(' running fast')) return line;
  return (
    <>
      {line.slice(0, at + 3)}
      <span className={classes.fast}>{line.slice(at + 3)}</span>
    </>
  );
}
