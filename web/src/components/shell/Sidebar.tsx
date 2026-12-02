import { Button } from '@mantine/core';
import { ActivityIcon, OverviewIcon, PlanIcon } from '../ui/icons';
import type { Place } from '../../hooks/useRoute';
import AppLogo from '../common/AppLogo';
import Freshness from '../common/Freshness';
import Key from '../ui/Key';
import MeIcon from './MeIcon';
import { PLACES, goToPlace, hrefOf } from './places';
import classes from './Sidebar.module.css';

const ICONS = {
  activity: ActivityIcon,
  overview: OverviewIcon,
  plan: PlanIcon,
  me: MeIcon,
};

// The computer's places, down the left of every page: Mahnee's logo and name (going to
// Activity), how fresh the figures are (judged on `month`, Overview's open month or this one),
// New entry (N), and Activity, Overview, Plan and Me with the open one marked. New entry
// waits for the accounts, and can't be used while every account is archived.
export default function Sidebar({
  place,
  month,
  addable,
  onAdd,
}: {
  place: Place;
  month: string;
  /** null while the accounts load */
  addable: boolean | null;
  onAdd: () => void;
}) {
  return (
    <aside className={classes.sidebar}>
      <div className={classes.brand}>
        {/* Goes to Activity, as Activity below does: from there, in its place in the history */}
        <a
          href={hrefOf('')}
          className={classes.name}
          aria-label="Mahnee, Activity"
          onClick={(e) => goToPlace(e, '')}
        >
          <AppLogo size={22} />
          <span aria-hidden="true">Mahnee</span>
        </a>
        <Freshness
          month={month}
          compact
        />
      </div>
      {addable != null && (
        <Button
          className={classes.newEntry}
          justify="space-between"
          disabled={!addable}
          rightSection={<Key>N</Key>}
          onClick={onAdd}
        >
          New entry
        </Button>
      )}
      <nav
        className={classes.nav}
        aria-label="Main"
      >
        {PLACES.map(({ place: p, label, address }) => {
          const Icon = ICONS[p];
          return (
            <a
              key={p}
              href={hrefOf(address)}
              className={classes.link}
              aria-current={p === place ? 'page' : undefined}
              onClick={(e) => goToPlace(e, address)}
            >
              <Icon
                size={20}
                aria-hidden
              />
              {label}
            </a>
          );
        })}
      </nav>
    </aside>
  );
}
