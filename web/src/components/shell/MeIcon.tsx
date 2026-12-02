import { useYou } from '../common/you';
import YouPicture from '../common/YouPicture';
import { PersonIcon } from '../ui/icons';
import classes from './MeIcon.module.css';

/**
 * Me's mark in the tab bar and sidebar: the person's round initial, or their picture in its
 * place, as everywhere the initial is drawn; a plain figure until the profile is known
 */
export default function MeIcon({ size }: { 'size': number; 'aria-hidden'?: boolean }) {
  const you = useYou();
  if (you == null) {
    return (
      <PersonIcon
        size={size}
        aria-hidden
      />
    );
  }
  return (
    <span
      className={classes.me}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.45) }}
      aria-hidden
    >
      <YouPicture
        initial={you.initial}
        picture={you.picture}
      />
    </span>
  );
}
