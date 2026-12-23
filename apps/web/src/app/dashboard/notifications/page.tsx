'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { NotificationsResponse } from '@yassmine/shared';
import { FilterSelect, ListEmpty, ListSummary, ListToolbar, Pagination, useServerList } from '../../components/list-controls';

type NotificationFilters = { state: string; type: string };
const initialFilters: NotificationFilters = { state: 'all', type: 'all' };
import { formatDateTime, useStudentDashboard } from '../components/student-dashboard-provider';
import { t } from '@/lib/i18n';

export default function NotificationsPage() {
  const { apiBaseUrl, viewerTimeZone, setDashboard } = useStudentDashboard();
  const [message, setMessage] = useState('');
  const { list, data, setData, error, reload } = useServerList<NotificationsResponse & { total: number; page: number; pageSize: number }, NotificationFilters>(
    `${apiBaseUrl}/v1/notifications`, initialFilters, 10);
  const notifications = data?.notifications ?? [];
  const loading = !data && !error;
  const setNotifications = (update: (items: NotificationsResponse['notifications']) => NotificationsResponse['notifications']) =>
    setData((current) => current ? { ...current, notifications: update(current.notifications) } : current);
  // Keep the unread badge of the menu in step with the server.
  useEffect(() => { if (data) setDashboard((current) => ({ ...current, unreadNotificationsCount: data.unreadCount })); }, [data?.unreadCount]);

  async function markAsRead(id: string) {
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/notifications/${id}/read`, {
        method: 'POST',
        credentials: 'include',
      });
      if (response.ok) {
        setNotifications((prev) =>
          prev.map((item) => (item.id === id ? { ...item, readAt: new Date().toISOString() } : item)),
        );
        setDashboard((current) => ({
          ...current,
          unreadNotificationsCount: Math.max(0, (current.unreadNotificationsCount ?? 1) - 1),
        }));
      }
    } catch {
      // silently ignore single mark read error
    }
  }

  async function markAllAsRead() {
    try {
      const response = await apiFetch(`${apiBaseUrl}/v1/notifications/mark-all-read`, {
        method: 'POST',
        credentials: 'include',
      });
      if (response.ok) {
        const now = new Date().toISOString();
        setNotifications((prev) => prev.map((item) => ({ ...item, readAt: item.readAt ?? now })));
        setDashboard((current) => ({ ...current, unreadNotificationsCount: 0 }));
        reload();
      }
    } catch {
      setMessage(t('The notifications could not be marked as read.'));
    }
  }

  const unreadCount = data?.unreadCount ?? 0;

  return (
    <>
      <section className="dashboard-hero" aria-labelledby="notifications-title">
        <p className="home-eyebrow">{t('Alerts')}</p>
        <h1 id="notifications-title">{t('Your notifications.')}</h1>
        <p>{t('Google Meet invitations, lesson reminders and updates from your teacher.')}</p>
      </section>

      <section className="dashboard-section">
        <div className="dashboard-section-heading">
          <div>
            <p className="dashboard-card-label">{t('History')}</p>
            <h2>{t('Your messages and invitations')}</h2>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              className="text-button"
              onClick={() => void markAllAsRead()}
            >{t('Mark all as read ({unreadCount})', { unreadCount })} </button>
          )}
        </div>

        <ListToolbar list={list} placeholder={t('Title or message')}>
          <FilterSelect label={t('Show')} value={list.filters.state} options={[['all', t('All')], ['unread', t('Unread')], ['read', t('Read')]]} onChange={(value) => list.setFilter('state', value)} />
          <FilterSelect label={t('Type')} value={list.filters.type} options={[['all', t('All')], ['google_meet', t('Google Meet')], ['lesson_update', t('Lessons')], ['general', t('General')]]} onChange={(value) => list.setFilter('type', value)} />
        </ListToolbar>
        {error ? <p className="class-notice class-notice-error" role="alert">{error}</p> : null}
        <ListSummary list={list} noun="notification" />
        {loading ? (
          <p className="teacher-muted">{t('Loading your notifications…')}</p>
        ) : notifications.length === 0 ? (
          <ListEmpty list={list} title={t('No notifications yet')} text={t('When your teacher starts a Google Meet or gives you work, it will appear here.')} />
        ) : (
          <div className="notifications-list">
            {notifications.map((item) => {
              const isUnread = !item.readAt;
              const isMeet = item.type === 'google_meet';

              return (
                <article
                  key={item.id}
                  className={`notification-card ${isUnread ? 'notification-card-unread' : ''}`}
                >
                  <div className="notification-card-header">
                    <div className="notification-type-badge">
                      <span className="notification-icon" aria-hidden="true">
                        {isMeet ? '📹' : '🔔'}
                      </span>
                      <span className="notification-type-label">
                        {isMeet ? t('Google Meet') : t('Notification')}
                      </span>
                      {isUnread && <span className="notification-unread-dot" title={t('Unread')}></span>}
                    </div>
                    <time className="notification-time">
                      {formatDateTime(item.createdAt, viewerTimeZone)}
                    </time>
                  </div>

                  <div className="notification-card-body">
                    <h3>{item.title}</h3>
                    <p>{item.message}</p>
                  </div>

                  <div className="notification-card-footer">
                    {item.linkUrl && (
                      <a
                        href={item.linkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="home-primary-action notification-cta"
                        onClick={() => {
                          if (isUnread) void markAsRead(item.id);
                        }}
                      >
                        {isMeet ? t('Join the Google Meet ↗') : t('Open the link ↗')}
                      </a>
                    )}
                    {isUnread && (
                      <button
                        type="button"
                        className="text-button notification-read-btn"
                        onClick={() => void markAsRead(item.id)}
                      >
                        {t('Mark as read')}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <Pagination list={list} label={t('Notification pages')} />
        {message && <p className="signup-feedback" role="status">{message}</p>}
      </section>
    </>
  );
}
