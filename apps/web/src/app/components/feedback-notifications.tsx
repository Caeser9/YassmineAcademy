'use client';

import { useEffect, useRef, useState } from 'react';
import { t } from '@/lib/i18n';

type Notice = { id: number; text: string; kind: 'success' | 'error' };

/** Shows result messages from forms and dashboard actions in a consistent location. */
export function FeedbackNotifications() {
  const [notices, setNotices] = useState<Notice[]>([]);
  const nextId = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  function dismiss(id: number) {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    setNotices((current) => current.filter((notice) => notice.id !== id));
  }

  useEffect(() => {
    const seen = new WeakMap<Element, string>();
    const selector = '.class-notice-success, .class-notice-error, .signup-feedback.success-message, .signup-feedback.form-error';
    function collect() {
      document.querySelectorAll(selector).forEach((element) => {
        const text = element.textContent?.trim();
        if (!text || seen.get(element) === text) return;
        seen.set(element, text);
        const kind = element.matches('.class-notice-error, .form-error') ? 'error' : 'success';
        const id = ++nextId.current;
        setNotices((current) => [...current.slice(-3), { id, text, kind }]);
        timers.current.set(id, setTimeout(() => dismiss(id), kind === 'error' ? 9000 : 6000));
      });
    }
    collect();
    const observer = new MutationObserver(collect);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
    const pending = timers.current;
    return () => { observer.disconnect(); pending.forEach(clearTimeout); pending.clear(); };
  }, []);

  return <div className="feedback-notifications" aria-label={t('Notifications')}>
    {notices.map((notice) => <div key={notice.id} className={`feedback-toast feedback-toast-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
      <span className="feedback-toast-icon" aria-hidden="true">{notice.kind === 'success' ? '✓' : '!'}</span>
      <span>{notice.text}</span>
      <button type="button" onClick={() => dismiss(notice.id)} aria-label={t('Close')}>×</button>
    </div>)}
  </div>;
}
