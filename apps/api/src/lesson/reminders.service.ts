import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { LESSON_JOIN_LEAD_MINUTES } from '@yassmine/shared';
import { Database } from '../db/database';
import { ClassMessagesService } from '../classes/class-messages.service';
import { lessonAudienceIncludes } from './lesson.queries';

export type ReminderKind = 'day' | 'hour';

/** When the reminder of a homework leaves, the day before its due date (academy time), and until when it is still sent on the due date. */
const HOMEWORK_FROM = '17:00';
const HOMEWORK_UNTIL = '20:00';

/**
 * Reminds students of their homework the day before it is due, unless they confirmed it.
 *
 * Reminds students of their sessions, 24 hours then 1 hour before. After a stop of the server, a
 * late reminder is still sent while it is useful: the first one until 2 hours before the
 * session, the second one until the students can join.
 */
@Injectable()
export class RemindersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RemindersService.name);
  private ticker: NodeJS.Timeout | undefined;
  private ticking = false;

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ClassMessagesService) private readonly messages: ClassMessagesService,
  ) {}

  onModuleInit() {
    this.ticker = setInterval(() => void this.tick(), Math.max(1_000, Number(process.env.REMINDERS_TICK_MS ?? 60_000)));
  }

  onModuleDestroy() {
    if (this.ticker) clearInterval(this.ticker);
  }

  private async tick() {
    if (this.ticking) return;
    this.ticking = true;
    // Each kind on its own: a failure of one never stops the other.
    await this.sendDue();
    await this.sendHomework();
    this.ticking = false;
  }

  /** One message per student, with all the homework to remind. Not for a student who left the class. */
  private async sendHomework() {
    try {
      const claimed = await this.db.pool.query<{ id: string; student_id: string }>(
        `UPDATE lesson_homework SET reminded_at = now()
         FROM teacher_profiles, lessons
         WHERE teacher_profiles.id = lesson_homework.teacher_id AND lessons.id = lesson_homework.lesson_id
           AND lesson_homework.completed_at IS NULL AND lesson_homework.reminded_at IS NULL AND lesson_homework.due_at IS NOT NULL
           AND now() >= ((lesson_homework.due_at - 1 + $1::time) AT TIME ZONE teacher_profiles.time_zone)
           AND now() < ((lesson_homework.due_at + $2::time) AT TIME ZONE teacher_profiles.time_zone)
           AND (lessons.class_id IS NULL OR EXISTS (SELECT 1 FROM class_members
                WHERE class_members.class_id = lessons.class_id AND class_members.student_id = lesson_homework.student_id AND class_members.left_at IS NULL))
         RETURNING lesson_homework.id, lesson_homework.student_id`, [HOMEWORK_FROM, HOMEWORK_UNTIL],
      );
      const students = new Map<string, string[]>();
      for (const row of claimed.rows) students.set(row.student_id, [...(students.get(row.student_id) ?? []), row.id]);
      for (const [studentId, homeworkIds] of students) await this.messages.homeworkReminder(studentId, homeworkIds);
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'homework_reminders_failed', error: error instanceof Error ? error.message : 'Unknown' }));
    }
  }

  private async sendDue() {
    try {
      // Recorded before sending: two servers, or a restart, never send the same reminder twice.
      // Students who announced their absence are left alone.
      const claimed = await this.db.pool.query<{ lesson_id: string; student_id: string; kind: ReminderKind }>(
        `INSERT INTO lesson_reminders (lesson_id, student_id, kind)
         SELECT lessons.id, users.id, due.kind
         FROM lessons
         JOIN (VALUES ('day', interval '2 hours', interval '24 hours'), ('hour', $1 * interval '1 minute', interval '1 hour')) AS due (kind, until, since)
           ON lessons.starts_at > now() + due.until AND lessons.starts_at <= now() + due.since
         JOIN users ON users.role = 'student' AND ${lessonAudienceIncludes('users.id')}
         WHERE lessons.status = 'scheduled'
           AND NOT EXISTS (SELECT 1 FROM lesson_attendance away WHERE away.lesson_id = lessons.id AND away.student_id = users.id AND away.announced_at IS NOT NULL)
         ON CONFLICT DO NOTHING
         RETURNING lesson_id, student_id, kind`,
        [LESSON_JOIN_LEAD_MINUTES],
      );
      for (const row of claimed.rows) await this.messages.reminder(row.lesson_id, row.student_id, row.kind);
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'reminders_tick_failed', error: error instanceof Error ? error.message : 'Unknown' }));
    }
  }
}
