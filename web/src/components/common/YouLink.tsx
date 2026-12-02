import { navigate } from '../../hooks/useRoute';
import classes from './YouLink.module.css';
import YouPicture from './YouPicture';
import { useYou } from './you';

// The round initial (or the person's picture) on the first run, before there are places: the
// way to Me (Settings) and who's signed in. Everywhere else Me is a place of its own.
export default function YouLink() {
  const you = useYou();
  if (you == null) return null;
  return (
    <a
      href="?settings"
      className={classes.initial}
      aria-label="You and settings"
      onClick={(e) => {
        e.preventDefault();
        navigate('?settings');
      }}
    >
      <YouPicture
        initial={you.initial}
        picture={you.picture}
      />
    </a>
  );
}
