'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { LanguageSwitch } from './language-switch';
import { t } from '@/lib/i18n';

/** Same width as the `max-width: 52rem` breakpoint of globals.css. */
const SMALL_SCREEN = '(max-width: 52rem)';
const STORAGE_KEY = 'dashboard-menu';

/**
 * The dashboard page: the menu on the side, the page beside it, and a button with three
 * lines that opens or closes the menu. On a computer the menu starts open and the choice is
 * remembered; on a phone it slides over the page and closes after each choice.
 *
 * Until the screen size is known, `open` stays null and the CSS shows the default (open on a
 * computer, closed on a phone). The menu only animates once it is in place, never on loading.
 */
export function DashboardFrame({ className, sidebar, keepOpen = false, children }: Readonly<{
  className: string;
  sidebar: ReactNode;
  /** The guided tour shows the menu, without changing the visitor's choice. */
  keepOpen?: boolean;
  children: ReactNode;
}>) {
  const pathname = usePathname();
  const [small, setSmall] = useState(false);
  const [chosen, setOpen] = useState<boolean | null>(null);
  const open = keepOpen || chosen;
  const [animated, setAnimated] = useState(false);

  // Before the first paint: a menu left closed never shows for a frame.
  useLayoutEffect(() => {
    const query = window.matchMedia(SMALL_SCREEN);
    const apply = () => {
      setAnimated(false);
      setSmall(query.matches);
      setOpen(query.matches ? false : window.localStorage.getItem(STORAGE_KEY) !== 'closed');
      // Two frames: the new state is painted before transitions come back.
      requestAnimationFrame(() => requestAnimationFrame(() => setAnimated(true)));
    };
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);

  // On a phone, choosing a page closes the menu.
  useEffect(() => { if (window.matchMedia(SMALL_SCREEN).matches) setOpen(false); }, [pathname]);

  const visible = open ?? !small;

  useEffect(() => {
    if (!small || !visible) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [small, visible]);

  const toggle = () => {
    const next = !visible;
    setOpen(next);
    if (!small) window.localStorage.setItem(STORAGE_KEY, next ? 'open' : 'closed');
  };

  return (
    <main className={`${className} dashboard-frame`} data-menu={open === null ? undefined : open ? 'open' : 'closed'} data-animated={animated || undefined}>
      <div className="dashboard-sidebar-slot" id="dashboard-sidebar" inert={open === false || undefined}>{sidebar}</div>
      <div className="dashboard-backdrop" aria-hidden="true" onClick={() => setOpen(false)} />
      <div className="dashboard-main">
        <div className="dashboard-topbar">
          <button type="button" className="dashboard-menu-toggle" aria-controls="dashboard-sidebar" aria-expanded={visible} aria-label={visible ? t('Close the menu') : t('Open the menu')} onClick={toggle}>
            <span aria-hidden="true" /><span aria-hidden="true" /><span aria-hidden="true" />
          </button>
          <LanguageSwitch />
        </div>
        <div className="dashboard-content">{children}</div>
      </div>
    </main>
  );
}
