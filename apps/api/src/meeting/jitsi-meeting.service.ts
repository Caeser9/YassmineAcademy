import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { LESSON_JOIN_LEAD_MINUTES } from '@yassmine/shared';
import { Database } from '../db/database';

const baseUrl = () => {
  const value = process.env.JITSI_BASE_URL?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    return url.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
};

@Injectable()
export class JitsiMeetingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JitsiMeetingService.name);
  private ticker: NodeJS.Timeout | undefined;
  private ticking = false;

  constructor(@Inject(Database) private readonly db: Database) {}

  onModuleInit() {
    if (!baseUrl()) return;
    const every = Number(process.env.JITSI_MEETING_TICK_MS ?? 30_000);
    this.ticker = setInterval(() => void this.prepareDueLinks(), Math.max(1_000, every));
  }

  onModuleDestroy() {
    if (this.ticker) clearInterval(this.ticker);
  }

  /** Give each scheduled session a private, unguessable Jitsi room when its join window opens. */
  async prepareDueLinks() {
    if (this.ticking || !baseUrl()) return;
    this.ticking = true;
    try {
      const due = await this.db.pool.query<{ id: string }>(
        `SELECT lessons.id FROM lessons
         LEFT JOIN classes ON classes.id = lessons.class_id
         WHERE lessons.status = 'scheduled' AND lessons.video_url IS NULL AND classes.meeting_url IS NULL
           AND lessons.starts_at <= now() + ($1::int * interval '1 minute') AND lessons.ends_at > now()
         ORDER BY lessons.starts_at LIMIT 20`,
        [LESSON_JOIN_LEAD_MINUTES],
      );
      for (const lesson of due.rows) await this.ensureLessonLink(lesson.id);
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'jitsi_meeting_tick_failed', error: error instanceof Error ? error.message : String(error) }));
    } finally {
      this.ticking = false;
    }
  }

  /** Persist the room URL once so concurrent requests and retries reuse the same room. */
  async ensureLessonLink(lessonId: string): Promise<string | null> {
    const base = baseUrl();
    if (!base) return null;
    return this.db.transaction(async (client) => {
      const row = (await client.query<{ id: string; starts_at: Date; ends_at: Date; status: string; video_url: string | null; class_meeting_url: string | null }>(
        `SELECT lessons.id, lessons.starts_at, lessons.ends_at, lessons.status::text AS status, lessons.video_url,
                classes.meeting_url AS class_meeting_url
         FROM lessons LEFT JOIN classes ON classes.id = lessons.class_id
         WHERE lessons.id = $1 FOR UPDATE OF lessons`,
        [lessonId],
      )).rows[0];
      if (!row || row.video_url || row.class_meeting_url || row.status !== 'scheduled') return row?.video_url ?? null;
      const opensAt = row.starts_at.getTime() - LESSON_JOIN_LEAD_MINUTES * 60_000;
      if (Date.now() < opensAt || Date.now() >= row.ends_at.getTime()) return null;

      const room = `ya-${randomBytes(18).toString('hex')}`;
      const meetingUrl = `${base}/${room}`;
      await client.query('UPDATE lessons SET video_url = $2 WHERE id = $1 AND video_url IS NULL', [row.id, meetingUrl]);
      return meetingUrl;
    });
  }
}
