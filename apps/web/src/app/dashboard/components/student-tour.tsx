'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { lazyText, t } from '@/lib/i18n';

/** Each step points at one item of the menu, found by its link. */
const steps = lazyText([
  { href: '/dashboard', title: 'Welcome to your space', text: 'Here is a quick tour, in 7 short steps. This first page shows your next session, your sessions left and what you have to do.' },
  { href: '/dashboard/groups', title: 'Find your group', text: 'Compare the level, the timetable and the price of the open groups, then ask to join. Nothing suits you? Give your free times on the same page.' },
  { href: '/dashboard/payments', title: 'Pay for your sessions', text: 'Pay with the method you prefer, then declare it here. Your sessions are added once your teacher confirms, and you get a receipt.' },
  { href: '/dashboard/lessons', title: 'Join your sessions', text: 'The “Join lesson” button opens 5 minutes before the start. If you cannot come, announce your absence here.' },
  { href: '/dashboard/course', title: 'Course, homework and vocabulary', text: 'A new unit opens after each session. Just below, you find your homework, your vocabulary and the notes of your teacher.' },
  { href: '/dashboard/notifications', title: 'Do not miss anything', text: 'Answers from your teacher, reminders and payments arrive here, and also by email.' },
  { href: '/dashboard/profile', title: 'Your profile and help', text: 'Change your photo, your services or your language here. The Help page and the button to see this tour again are at the bottom of the menu.' },
] as const);

/** Brings an item of the menu to the middle of the menu, without moving the page behind. */
function showInMenu(item: HTMLElement) {
  let menu = item.parentElement;
  while (menu && menu !== document.body && !(menu.scrollHeight > menu.clientHeight && /auto|scroll/.test(getComputedStyle(menu).overflowY))) menu = menu.parentElement;
  if (!menu || menu === document.body) return;
  menu.scrollTop += item.getBoundingClientRect().top - menu.getBoundingClientRect().top - menu.clientHeight / 2;
}

type Box = { top: number; left: number; width: number; height: number };

/**
 * The guided tour: the menu stays open and each step lights up one of its items. It is a modal
 * dialog, so the keyboard stays inside and Escape skips it.
 */
export function StudentTour({ onClose }: Readonly<{ onClose: () => void }>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const step = steps[index]!;
  const last = index === steps.length - 1;

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);

  // Enter always goes on with the tour.
  useEffect(() => { next.current?.focus(); }, [index]);

  useLayoutEffect(() => {
    const item = document.querySelector<HTMLElement>(`#dashboard-sidebar .dashboard-menu a[href="${step.href}"]`);
    if (!item) return setBox(null);
    showInMenu(item);
    const measure = () => {
      const { top, left, width, height } = item.getBoundingClientRect();
      setBox((current) => current && current.top === top && current.left === left && current.width === width && current.height === height ? current : { top, left, width, height });
    };
    measure();
    // The menu may still be sliding in.
    const timer = window.setInterval(measure, 100);
    return () => window.clearInterval(timer);
  }, [step.href]);

  return <dialog ref={dialog} className="tour" aria-labelledby="tour-title" aria-describedby="tour-text" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    {box ? <div className="tour-light" aria-hidden="true" style={box} /> : null}
    <div className="tour-card" data-place={box && box.top > window.innerHeight * 0.45 ? 'top' : undefined} style={box ? { '--tour-top': `${box.top}px`, '--tour-left': `${box.left + box.width}px` } as React.CSSProperties : undefined}>
      <div aria-live="polite">
        <p className="dashboard-card-label">{t('{step} of {steps}', { step: index + 1, steps: steps.length })}</p>
        <h2 id="tour-title">{step.title}</h2>
        <p id="tour-text">{step.text}</p>
      </div>
      <div className="tour-actions">
        {last ? null : <button className="link-button" type="button" onClick={onClose}>{t('Skip the tour')}</button>}
        {index ? <button className="text-button" type="button" onClick={() => setIndex(index - 1)}>{t('Back')}</button> : null}
        <button className="register-button compact" type="button" ref={next} onClick={() => last ? onClose() : setIndex(index + 1)}>{last ? t('Finish') : t('Next')}</button>
      </div>
    </div>
  </dialog>;
}
