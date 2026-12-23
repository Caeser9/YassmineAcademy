'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { NotificationItem, NotificationsResponse } from '@yassmine/shared';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useServerList } from '../../../components/list-controls';
import { formatTeacherDate, useTeacherDashboard } from '../components/teacher-dashboard-provider';
import { t } from '@/lib/i18n';

/** Our own links are stored with the public address; only the path is used, so they work on any host. */
function localPath(link: string) {
  try { const url = new URL(link); return `${url.pathname}${url.search}${url.hash}`; } catch { return null; }
}

export default function TeacherNotificationsPage() {
  const { apiBaseUrl, viewerTimeZone, unreadNotifications, setUnreadNotifications } = useTeacherDashboard();
  const [message, setMessage] = useState('');
  const { list, data, error, reload } = useServerList<NotificationsResponse & { total: number; page: number; pageSize: number }, { state: string }>(
    `${apiBaseUrl}/v1/notifications`, { state: 'all' }, 10, { reloadKey: unreadNotifications });
  useEffect(() => { if (data) setUnreadNotifications(data.unreadCount); }, [data, setUnreadNotifications]);

  async function markRead(path: string) {
    setMessage('');
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/notifications/${path}`, { method: 'POST', credentials: 'include' });
      if (!response.ok) throw new Error();
      reload();
    } catch { setMessage(t('The notification could not be marked as read. Try again.')); }
  }

  async function open(item: NotificationItem, path: string) {
    // Leaving the page must not wait on, or fail because of, the read mark.
    if (!item.readAt) await apiFetch(`${apiBaseUrl}/v1/notifications/${item.id}/read`, { method: 'POST', credentials: 'include' }).catch(() => undefined);
    window.location.assign(path);
  }

  return <>
    <section className="dashboard-hero"><p className="home-eyebrow">{t('Notifications')}</p><h1>{t('What is new.')}</h1><p>{t('New students waiting for a class, requests to join your groups, and announced absences.')}</p></section>
    <section className="dashboard-section" aria-label={t('Notifications')}>
      {unreadNotifications ? <button className="text-button" type="button" onClick={() => void markRead('mark-all-read')}>{t('Mark all as read ({unreadNotifications})', { unreadNotifications })}</button> : null}
      <ListToolbar list={list} placeholder={t('Student, group or service')}>
        <FilterSelect label={t('Show')} value={list.filters.state} options={[['all', t('All')], ['unread', t('Unread')], ['read', t('Read')]]} onChange={(value) => list.setFilter('state', value)} />
      </ListToolbar>
      {error || message ? <p className="class-notice class-notice-error" role="alert">{error || message}</p> : null}
      <ListSummary list={list} noun="notification" />
      {data?.notifications.length ? <div className="notifications-list">{data.notifications.map((item) => {
        const path = item.linkUrl ? localPath(item.linkUrl) : null;
        return <article key={item.id} className={`notification-card${item.readAt ? '' : ' notification-card-unread'}`}>
          <div className="notification-card-header">
            <span className="notification-type-label">{item.readAt ? t('Read') : t('New')}</span>
            <time className="notification-time" dateTime={item.createdAt}>{formatTeacherDate(item.createdAt, viewerTimeZone)}</time>
          </div>
          <div className="notification-card-body"><h3>{item.title}</h3><p className="notification-lines">{item.message}</p></div>
          <div className="notification-card-footer">
            {path ? <button className="register-button compact" type="button" onClick={() => void open(item, path)}>{path.includes('/students/') ? t('View student profile') : path.includes('/lessons/') ? t('Open the session') : t('Open')}</button> : null}
            {!item.readAt ? <button className="text-button" type="button" onClick={() => void markRead(`${item.id}/read`)}>{t('Mark as read')}</button> : null}
          </div>
        </article>;
      })}</div> : data && !list.loading ? <ListEmpty list={list} title={t('No notification yet')} text={t('You will be told here when a student waits for a class or asks to join a group.')} /> : null}
      <Pagination list={list} label={t('Notification pages')} />
    </section>
  </>;
}
