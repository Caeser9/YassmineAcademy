'use client';

import { apiFetch } from '@/lib/api-fetch';

import { useEffect, useState } from 'react';
import type { ApiError, NotificationItem, NotificationsResponse } from '@yassmine/shared';
import { formatDateTime, useStudentDashboard } from '../components/student-dashboard-provider';

export default function NotificationsPage() {
  const { apiBaseUrl, viewerTimeZone, setDashboard } = useStudentDashboard();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');

  const loadNotifications = () => {
    setLoading(true);
    apiFetch(`${apiBaseUrl}/v1/notifications`, { credentials: 'include' })
      .then(async (response) => {
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error((payload as ApiError | null)?.error?.message ?? 'Impossible de charger vos notifications.');
        }
        return payload as NotificationsResponse;
      })
      .then((data) => {
        setNotifications(data.notifications);
        setDashboard((current) => ({ ...current, unreadNotificationsCount: data.unreadCount }));
      })
      .catch((error: unknown) => {
        setMessage(error instanceof Error ? error.message : 'Erreur de chargement.');
      })
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    loadNotifications();
  }, [apiBaseUrl]);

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
      }
    } catch {
      setMessage('Impossible de marquer toutes les notifications comme lues.');
    }
  }

  const unreadCount = notifications.filter((n) => !n.readAt).length;

  return (
    <>
      <section className="dashboard-hero" aria-labelledby="notifications-title">
        <p className="home-eyebrow">Centre d&apos;alertes</p>
        <h1 id="notifications-title">Historique des notifications.</h1>
        <p>Retrouvez toutes les invitations Google Meet, rappels de leçons et mises à jour de votre professeur.</p>
      </section>

      <section className="dashboard-section">
        <div className="dashboard-section-heading">
          <div>
            <p className="dashboard-card-label">Historique</p>
            <h2>Vos messages et invitations ({notifications.length})</h2>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              className="text-button"
              onClick={() => void markAllAsRead()}
            >
              Tout marquer comme lu ({unreadCount})
            </button>
          )}
        </div>

        {loading ? (
          <p className="teacher-muted">Chargement des notifications…</p>
        ) : notifications.length === 0 ? (
          <article className="dashboard-empty">
            <h3>Aucune notification pour le moment</h3>
            <p>Lorsque votre professeur démarre un Google Meet ou vous assigne du travail, une alerte apparaîtra ici.</p>
          </article>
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
                        {isMeet ? 'Google Meet' : 'Notification'}
                      </span>
                      {isUnread && <span className="notification-unread-dot" title="Non lue"></span>}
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
                        {isMeet ? 'Rejoindre la réunion Google Meet ↗' : 'Ouvrir le lien ↗'}
                      </a>
                    )}
                    {isUnread && (
                      <button
                        type="button"
                        className="text-button notification-read-btn"
                        onClick={() => void markAsRead(item.id)}
                      >
                        Marquer comme lue
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {message && <p className="signup-feedback" role="status">{message}</p>}
      </section>
    </>
  );
}
