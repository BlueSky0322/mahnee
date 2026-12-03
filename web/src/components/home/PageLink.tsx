import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { navigate } from '../../hooks/useRoute';

// A link from one page into another with what it shows (a day, a category, a month): it opens
// over the page it was tapped on, so Back returns there as it was. A switch within one page
// (Plan's Budgets and Scheduled) takes the page's place instead (`replace`), so Back never
// walks through them, as the tab bar's places don't.
export default function PageLink({
  href,
  replace = false,
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  replace?: boolean;
  children: ReactNode;
}) {
  return (
    <a
      {...rest}
      href={href}
      onClick={(e) => {
        // A new tab or window opens as the browser does it
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(href, { replace });
      }}
    >
      {children}
    </a>
  );
}
