import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { NotificationItem, NotificationsResponse, NotificationType, notificationListQuerySchema } from '@yassmine/shared';
import { Database } from '../db/database';
import { SqlFilter, pageWindow } from '../common/list-query';

type NotificationListQuery = ReturnType<typeof notificationListQuerySchema.parse>;

type NotificationRow = {
  id: string;
  lesson_id: string | null;
  type: NotificationType;
  title: string;
  message: string;
  link_url: string | null;
  read_at: Date | null;
  created_at: Date;
};

@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(@Inject(Database) private readonly db: Database) {}

  async onModuleInit() {
    await this.ensureTable();
  }

  async ensureTable() {
    try {
      await this.db.pool.query(`
        CREATE TABLE IF NOT EXISTS notifications (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          lesson_id UUID REFERENCES lessons(id) ON DELETE SET NULL,
          type TEXT NOT NULL DEFAULT 'google_meet' CHECK (type IN ('google_meet', 'lesson_update', 'general')),
          title TEXT NOT NULL CHECK (char_length(title) BETWEEN 2 AND 160),
          message TEXT NOT NULL CHECK (char_length(message) BETWEEN 2 AND 1000),
          link_url TEXT CHECK (link_url IS NULL OR link_url ~* '^https?://'),
          read_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON notifications (user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS notifications_user_unread_idx ON notifications (user_id, read_at) WHERE read_at IS NULL;
      `);
      this.logger.log('Notifications table verified.');
    } catch (error) {
      this.logger.warn(`Could not verify notifications table: ${error instanceof Error ? error.message : 'Unknown'}`);
    }
  }

  private async fetchList(userId: string, query?: NotificationListQuery): Promise<NotificationsResponse> {
    const filter = new SqlFilter();
    filter.where(`user_id = ${filter.param(userId)}`);
    if (query?.state === 'unread') filter.where('read_at IS NULL');
    if (query?.state === 'read') filter.where('read_at IS NOT NULL');
    if (query && query.type !== 'all') filter.where(`type = ${filter.param(query.type)}`);
    if (query?.q) { const pattern = filter.contains(query.q); filter.where(`(title ILIKE ${pattern} OR message ILIKE ${pattern})`); }
    const [listResult, countResult, totalResult] = await Promise.all([
      this.db.pool.query<NotificationRow>(
        `SELECT id, lesson_id, type, title, message, link_url, read_at, created_at
         FROM notifications
         WHERE ${filter.sql}
         ORDER BY created_at DESC, id
         ${query ? pageWindow(query) : 'LIMIT 50'}`,
        filter.params,
      ),
      this.db.pool.query<{ count: string }>(
        `SELECT COUNT(*) AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL`,
        [userId],
      ),
      query ? this.db.pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM notifications WHERE ${filter.sql}`, filter.params) : null,
    ]);

    const notifications: NotificationItem[] = listResult.rows.map((row) => ({
      id: row.id,
      lessonId: row.lesson_id,
      type: row.type,
      title: row.title,
      message: row.message,
      linkUrl: row.link_url,
      readAt: row.read_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString(),
    }));

    return {
      notifications,
      unreadCount: Number(countResult.rows[0]?.count ?? 0),
      ...(query ? { total: totalResult?.rows[0]?.total ?? 0, page: query.page, pageSize: query.pageSize } : {}),
    };
  }

  /** Without a query: the latest 50. With one: a filtered page with its total. */
  async list(userId: string, query?: NotificationListQuery): Promise<NotificationsResponse> {
    try {
      return await this.fetchList(userId, query);
    } catch (error: unknown) {
      const candidate = error as { code?: unknown } | null;
      if (candidate?.code === '42P01') {
        await this.ensureTable();
        return await this.fetchList(userId, query);
      }
      throw error;
    }
  }

  async markAsRead(userId: string, notificationId: string): Promise<boolean> {
    try {
      const result = await this.db.pool.query(
        `UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL`,
        [notificationId, userId],
      );
      return Boolean(result.rowCount);
    } catch (error: unknown) {
      const candidate = error as { code?: unknown } | null;
      if (candidate?.code === '42P01') {
        await this.ensureTable();
        return false;
      }
      throw error;
    }
  }

  async markAllAsRead(userId: string): Promise<number> {
    try {
      const result = await this.db.pool.query(
        `UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`,
        [userId],
      );
      return result.rowCount ?? 0;
    } catch (error: unknown) {
      const candidate = error as { code?: unknown } | null;
      if (candidate?.code === '42P01') {
        await this.ensureTable();
        return 0;
      }
      throw error;
    }
  }

  async create(data: {
    userId: string;
    lessonId?: string | null;
    type: NotificationType;
    title: string;
    message: string;
    linkUrl?: string | null;
  }): Promise<string> {
    try {
      const result = await this.db.pool.query<{ id: string }>(
        `INSERT INTO notifications (user_id, lesson_id, type, title, message, link_url)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [data.userId, data.lessonId ?? null, data.type, data.title, data.message, data.linkUrl ?? null],
      );
      return result.rows[0]!.id;
    } catch (error: unknown) {
      const candidate = error as { code?: unknown } | null;
      if (candidate?.code === '42P01') {
        await this.ensureTable();
        const retryResult = await this.db.pool.query<{ id: string }>(
          `INSERT INTO notifications (user_id, lesson_id, type, title, message, link_url)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [data.userId, data.lessonId ?? null, data.type, data.title, data.message, data.linkUrl ?? null],
        );
        return retryResult.rows[0]!.id;
      }
      throw error;
    }
  }
}
