import type { ReactNode } from 'react';
import { useIsMobile } from '../../hooks/useBreakpoints';
import classes from './Key.module.css';

/**
 * A key to press, drawn as a keycap; hidden from screen readers, which read the label. A
 * phone has no keys to press, so it draws none there, and a touch screen hides it too.
 */
const Key = ({ children }: { children: ReactNode }) =>
  useIsMobile() === true ? null : (
    <kbd
      className={classes.key}
      aria-hidden
    >
      {children}
    </kbd>
  );

export default Key;
