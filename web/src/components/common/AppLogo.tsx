import { MARK_PATH } from '@shared/mahnee-mark';
import classes from './AppLogo.module.css';

// The logo, drawn on a tile of the accent chosen in Look and start, light or dark as the
// app is, so it changes with them at once
export default function AppLogo({ size }: { size: number }) {
  return (
    <svg
      className={classes.logo}
      width={size}
      height={size}
      viewBox="0 0 256 256"
      role="img"
      aria-label="Mahnee"
    >
      <rect
        className={classes.tile}
        width="256"
        height="256"
        rx="56"
      />
      <path
        className={classes.mark}
        fillRule="evenodd"
        d={MARK_PATH}
      />
    </svg>
  );
}
