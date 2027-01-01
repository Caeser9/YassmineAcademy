import { ConflictException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { AttendanceInput, AttendanceResponse, ClassFormat, CreditAdjustInput, CreditBalance, CreditEntryListResponse, LessonAbsence, SchoolStage, TeacherCreditRow, creditEntryListQuerySchema } from '@yassmine/shared';
import { SqlFilter, pageWindow } from '../common/list-query';
import { Database } from '../db/database';
import { ClassMessagesService } from '../classes/class-messages.service';
import { studentName } from '../classes/student-sql';
import { lacksCredit, lessonAudienceIncludes } from '../lesson/lesson.queries';

type EntryQuery = ReturnType<typeof creditEntryListQuerySchema.parse>;
/** What a credit pays for. */
type Pocket = { service_id: string | null; school_stage: SchoolStage | null; format: ClassFormat };
type LockedLesson = Pocket & { id: string; class_id: string | null; status: string; starts_at: Date; ended: boolean; uses_credits: boolean; settled: boolean };

const samePocket = (a: Pocket, b: Pocket) => a.service_id === b.service_id && a.school_stage === b.school_stage && a.format === b.format;
const lessonNotFound = () => new NotFoundException({ error: { code: 'LESSON_NOT_FOUND', message: 'Lesson not found.' } });

/** An absence announced until then is free. */
const FREE_UNTIL = `(lessons.starts_at - teacher_profiles.cancellation_notice_hours * interval '1 hour')`;
/** No absence announced, or too late. */
const LATE = `(attendance.announced_at IS NULL OR attendance.announced_at > ${FREE_UNTIL})`;
/**
 * Does this session cost the student a credit? The teacher's decision comes first; otherwise it
 * does, unless the student could not join for lack of credit, or announced the absence in time,
 * and did not come after all.
 */
const COUNTED = `COALESCE(attendance.charged, attendance.attended IS TRUE OR (attendance.locked_out IS NOT TRUE AND ${LATE}))`;
/** Members of the class when the session took place, with their attendance ($1 = lesson id). */
const ATTENDEES = `FROM lessons
  JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id
  JOIN users ON EXISTS (
    SELECT 1 FROM class_members WHERE class_members.class_id = lessons.class_id AND class_members.student_id = users.id
      AND class_members.joined_at <= lessons.ends_at AND (class_members.left_at IS NULL OR class_members.left_at > lessons.starts_at))
  LEFT JOIN lesson_attendance attendance ON attendance.lesson_id = lessons.id AND attendance.student_id = users.id
  WHERE lessons.id = $1`;

@Injectable()
export class CreditsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CreditsService.name);
  private ticker: NodeJS.Timeout | undefined;
  private ticking = false;

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ClassMessagesService) private readonly messages: ClassMessagesService,
  ) {}

  // ---------- counting sessions ----------

  onModuleInit() {
    this.ticker = setInterval(() => void this.settleFinished(), Math.max(1_000, Number(process.env.CREDITS_TICK_MS ?? 60_000)));
  }

  onModuleDestroy() {
    if (this.ticker) clearInterval(this.ticker);
  }

  /** Counts the sessions that just finished. A class without a service waits until it has one. */
  private async settleFinished() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const due = await this.db.pool.query<{ id: string }>(
        `SELECT lessons.id FROM lessons JOIN classes ON classes.id = lessons.class_id
         WHERE lessons.uses_credits AND lessons.credits_settled_at IS NULL AND lessons.status <> 'cancelled' AND lessons.ends_at <= now()
           AND (classes.service_id IS NOT NULL OR classes.school_stage IS NOT NULL)
         ORDER BY lessons.ends_at LIMIT 50`,
      );
      for (const { id } of due.rows) {
        try {
          const counted = await this.db.transaction((client) => this.settle(client, id));
          for (const { studentId, pocket } of counted) await this.messages.balance(studentId, pocket, await this.balance(studentId, pocket));
        } catch (error) {
          this.logger.error(JSON.stringify({ event: 'credits_settle_failed', lessonId: id, error: error instanceof Error ? error.message : 'Unknown' }));
        }
      }
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'credits_tick_failed', error: error instanceof Error ? error.message : 'Unknown' }));
    } finally {
      this.ticking = false;
    }
  }

  /** Locks the class then the session: always this order, so a service change never deadlocks with us. */
  async lock(client: PoolClient, lessonId: string): Promise<LockedLesson> {
    await client.query('SELECT 1 FROM classes WHERE id = (SELECT class_id FROM lessons WHERE id = $1) FOR SHARE', [lessonId]);
    const result = await client.query<LockedLesson>(
      `SELECT lessons.id, lessons.class_id, lessons.status::text AS status, lessons.starts_at, lessons.ends_at <= now() AS ended, lessons.uses_credits, lessons.credits_settled_at IS NOT NULL AS settled,
              classes.service_id, classes.school_stage::text AS school_stage, classes.format::text AS format
       FROM lessons LEFT JOIN classes ON classes.id = lessons.class_id WHERE lessons.id = $1 FOR UPDATE OF lessons`, [lessonId],
    );
    const lesson = result.rows[0];
    if (!lesson) throw lessonNotFound();
    return lesson;
  }

  /**
   * Makes the ledger match the session: one credit for each student it counts for, none for the
   * others or when it is cancelled, and in the right service. Safe to run again at any time; it
   * only adds the missing entries. Returns the students who were just charged.
   */
  async settle(client: PoolClient, lessonId: string, students: string[] | null = null) {
    const lesson = await this.lock(client, lessonId);
    if (!lesson.class_id || !lesson.uses_credits || !lesson.ended || (!lesson.service_id && !lesson.school_stage)) return [];
    const target: Pocket = { service_id: lesson.service_id, school_stage: lesson.school_stage, format: lesson.format };
    if (!lesson.settled && lesson.status !== 'cancelled') {
      // Decided once, with the credits each student had during the session.
      await client.query(
        `INSERT INTO lesson_attendance (lesson_id, student_id, locked_out) SELECT lessons.id, users.id, TRUE ${ATTENDEES} AND ${lacksCredit('users.id')}
         ON CONFLICT (lesson_id, student_id) DO UPDATE SET locked_out = TRUE`, [lessonId],
      );
    }
    const attendees = await client.query<{ id: string; counted: boolean }>(
      `SELECT users.id, ${COUNTED} AS counted ${ATTENDEES} AND ($2::uuid[] IS NULL OR users.id = ANY($2::uuid[]))`, [lessonId, students],
    );
    const counted = new Set(lesson.status === 'cancelled' ? [] : attendees.rows.filter((row) => row.counted).map((row) => row.id));
    const existing = await client.query<Pocket & { student_id: string; total: number }>(
      `SELECT student_id, service_id, school_stage::text AS school_stage, format::text AS format, sum(delta)::int AS total FROM credit_entries
       WHERE lesson_id = $1 AND ($2::uuid[] IS NULL OR student_id = ANY($2::uuid[]))
       GROUP BY student_id, service_id, credit_entries.school_stage, credit_entries.format HAVING sum(delta) <> 0`, [lessonId, students],
    );
    const add = (studentId: string, pocket: Pocket, delta: number) => client.query(
      "INSERT INTO credit_entries (student_id, service_id, school_stage, format, delta, kind, lesson_id) VALUES ($1, $2, $3, $4, $5, 'session', $6)",
      [studentId, pocket.service_id, pocket.school_stage, pocket.format, delta, lessonId],
    );
    for (const entry of existing.rows) {
      if (counted.has(entry.student_id) && samePocket(entry, target)) counted.delete(entry.student_id);
      else await add(entry.student_id, entry, -entry.total);
    }
    for (const studentId of counted) await add(studentId, target, -1);
    await client.query('UPDATE lessons SET credits_settled_at = COALESCE(credits_settled_at, now()) WHERE id = $1', [lessonId]);
    return [...counted].map((studentId) => ({ studentId, pocket: target }));
  }

  /** After a class's service is corrected: its counted sessions move to the new service, for these students. */
  async moveClass(client: PoolClient, classId: string, students: string[]) {
    if (!students.length) return;
    const lessons = await client.query<{ id: string }>('SELECT id FROM lessons WHERE class_id = $1 AND credits_settled_at IS NOT NULL ORDER BY id', [classId]);
    for (const { id } of lessons.rows) await this.settle(client, id, students);
  }

  // ---------- balances and history ----------

  private async balance(studentId: string, pocket: Pocket) {
    const result = await this.db.pool.query<{ total: number }>(
      `SELECT COALESCE(sum(delta), 0)::int AS total FROM credit_entries
       WHERE student_id = $1 AND service_id IS NOT DISTINCT FROM $2::uuid AND school_stage IS NOT DISTINCT FROM $3::school_stage AND format = $4::class_format`,
      [studentId, pocket.service_id, pocket.school_stage, pocket.format],
    );
    return result.rows[0]!.total;
  }

  /** Every service with credits, a class, or a wish of the student (of every student without an id). */
  private async balanceRows(studentId: string | null) {
    const result = await this.db.pool.query<Pocket & {
      student_id: string; name: string; email: string; service_name: string | null; balance: number; completed: number; used: boolean; in_class: boolean; price: number | null;
    }>(
      `WITH memberships AS (
         SELECT class_members.student_id, classes.service_id, classes.school_stage, classes.format
         FROM class_members JOIN classes ON classes.id = class_members.class_id
         WHERE class_members.left_at IS NULL AND (classes.service_id IS NOT NULL OR classes.school_stage IS NOT NULL)
       ), pockets AS (
         SELECT student_id, service_id, school_stage, format FROM credit_entries
         UNION SELECT student_id, service_id, school_stage, format FROM memberships
         UNION SELECT users.id, student_services.service_id, NULL::school_stage, users.preferred_format
               FROM users JOIN student_services ON student_services.student_id = users.id WHERE users.track = 'training'
         UNION SELECT users.id, NULL::uuid, users.school_stage, 'group'::class_format FROM users WHERE users.track = 'support'
       )
       SELECT pockets.student_id, ${studentName} AS name, users.email, pockets.service_id, services.name AS service_name,
              pockets.school_stage::text AS school_stage, pockets.format::text AS format, COALESCE(entries.total, 0)::int AS balance,
              COALESCE(-entries.session_delta, 0)::int AS completed, entries.total IS NOT NULL AS used,
              EXISTS (SELECT 1 FROM memberships WHERE memberships.student_id = pockets.student_id AND memberships.format = pockets.format
                AND memberships.service_id IS NOT DISTINCT FROM pockets.service_id AND memberships.school_stage IS NOT DISTINCT FROM pockets.school_stage) AS in_class,
              (SELECT amount_millimes FROM session_prices WHERE session_prices.service_id IS NOT DISTINCT FROM pockets.service_id
                AND session_prices.school_stage IS NOT DISTINCT FROM pockets.school_stage AND session_prices.format = pockets.format
                ORDER BY session_prices.id DESC LIMIT 1) AS price
       FROM pockets JOIN users ON users.id = pockets.student_id LEFT JOIN services ON services.id = pockets.service_id
       LEFT JOIN LATERAL (
         SELECT sum(delta) AS total, sum(delta) FILTER (WHERE kind = 'session') AS session_delta FROM credit_entries WHERE credit_entries.student_id = pockets.student_id AND credit_entries.format = pockets.format
           AND credit_entries.service_id IS NOT DISTINCT FROM pockets.service_id AND credit_entries.school_stage IS NOT DISTINCT FROM pockets.school_stage
       ) entries ON TRUE
       WHERE users.role = 'student' AND ($1::uuid IS NULL OR users.id = $1::uuid)
       ORDER BY balance, name, service_name NULLS FIRST, pockets.format`, [studentId],
    );
    return result.rows.map((row) => ({
      used: row.used,
      student: { id: row.student_id, name: row.name, email: row.email },
      balance: {
        service: row.service_id ? { id: row.service_id, name: row.service_name! } : null, format: row.format, schoolStage: row.school_stage,
        balance: row.balance, inClass: row.in_class, priceMillimes: row.price,
        ...(row.school_stage ? { sessionsCompleted: row.completed, sessionsTotal: Math.max(0, row.balance + row.completed) } : {}),
      } satisfies CreditBalance,
    }));
  }

  async balances(studentId: string): Promise<CreditBalance[]> {
    return (await this.balanceRows(studentId)).map((row) => row.balance);
  }

  /** Students in a class or with credits, the lowest balance first. */
  async overview(): Promise<TeacherCreditRow[]> {
    return (await this.balanceRows(null)).filter((row) => row.used || row.balance.inClass).map((row) => ({ student: row.student, ...row.balance }));
  }

  async entries(studentId: string, query: EntryQuery): Promise<CreditEntryListResponse> {
    const filter = new SqlFilter();
    filter.where(`credit_entries.student_id = ${filter.param(studentId)}`);
    if (query.kind === 'added') filter.where("credit_entries.kind <> 'session'");
    if (query.kind === 'session') filter.where("credit_entries.kind = 'session'");
    if (query.q) {
      const pattern = filter.contains(query.q);
      filter.where(`concat_ws(' ', services.name, classes.name, credit_entries.note) ILIKE ${pattern}`);
    }
    const from = `FROM credit_entries LEFT JOIN services ON services.id = credit_entries.service_id
      LEFT JOIN lessons ON lessons.id = credit_entries.lesson_id LEFT JOIN classes ON classes.id = lessons.class_id WHERE ${filter.sql}`;
    const [rows, count] = await Promise.all([
      this.db.pool.query<{
        id: string; delta: number; kind: 'manual' | 'session' | 'payment'; note: string | null; created_at: Date; service_name: string | null;
        format: ClassFormat; school_stage: SchoolStage | null; class_name: string | null; starts_at: Date | null;
      }>(
        `SELECT credit_entries.id::text AS id, credit_entries.delta, credit_entries.kind, credit_entries.note, credit_entries.created_at, services.name AS service_name,
                credit_entries.format::text AS format, credit_entries.school_stage::text AS school_stage, classes.name AS class_name, lessons.starts_at
         ${from} ORDER BY credit_entries.id DESC ${pageWindow(query)}`, filter.params),
      this.db.pool.query<{ total: number }>(`SELECT count(*)::int AS total ${from}`, filter.params),
    ]);
    return {
      entries: rows.rows.map((row) => ({
        id: row.id, sessions: row.delta, kind: row.kind, note: row.note, createdAt: row.created_at.toISOString(), serviceName: row.service_name,
        format: row.format, schoolStage: row.school_stage, className: row.class_name, lessonStartsAt: row.starts_at?.toISOString() ?? null,
      })),
      total: count.rows[0]?.total ?? 0, page: query.page, pageSize: query.pageSize,
    };
  }

  /** The teacher corrects a balance by hand, without a payment. */
  async adjust(teacherUserId: string, studentId: string, input: CreditAdjustInput): Promise<CreditBalance[]> {
    const student = await this.db.pool.query("SELECT 1 FROM users WHERE id = $1 AND role = 'student'", [studentId]);
    const service = input.serviceId ? await this.db.pool.query('SELECT 1 FROM services WHERE id = $1', [input.serviceId]) : null;
    if (!student.rowCount || service?.rowCount === 0) throw new NotFoundException({ error: { code: 'STUDENT_OR_SERVICE_NOT_FOUND', message: 'Student or service not found.' } });
    const pocket: Pocket = { service_id: input.serviceId ?? null, school_stage: input.schoolStage ?? null, format: input.format };
    const added = await this.db.pool.query(
      `INSERT INTO credit_entries (student_id, service_id, school_stage, format, delta, kind, note, created_by, request_id)
       VALUES ($1, $2, $3, $4, $5, 'manual', $6, $7, $8) ON CONFLICT (request_id) DO NOTHING`,
      [studentId, pocket.service_id, pocket.school_stage, pocket.format, input.sessions, input.note, teacherUserId, input.requestId],
    );
    if (added.rowCount && input.sessions > 0) await this.messages.creditsAdded(studentId, pocket, input.sessions, await this.balance(studentId, pocket));
    return this.balances(studentId);
  }

  // ---------- joining without credit ----------

  /** Which of these students have no credit left for this session. */
  async withoutCredit(lessonId: string, students: string[]): Promise<string[]> {
    const result = await this.db.pool.query<{ id: string }>(
      `SELECT users.id FROM lessons JOIN users ON users.id = ANY($2::uuid[]) WHERE lessons.id = $1 AND ${lacksCredit('users.id')}`, [lessonId, students],
    );
    return result.rows.map((row) => row.id);
  }

  // ---------- announced absences ----------

  /** What a student can do about a session of their class; null for other lessons. */
  async absence(lessonId: string, studentId: string): Promise<LessonAbsence | null> {
    const result = await this.db.pool.query<{ announced_at: Date | null; counted: boolean; free_until: Date; can_change: boolean }>(
      `SELECT attendance.announced_at, COALESCE(attendance.charged, COALESCE(attendance.announced_at, now()) > ${FREE_UNTIL}) AS counted, ${FREE_UNTIL} AS free_until,
              (lessons.status = 'scheduled' AND lessons.starts_at > now()) AS can_change
       ${ATTENDEES} AND users.id = $2`, [lessonId, studentId],
    );
    const row = result.rows[0];
    return row ? { announcedAt: row.announced_at?.toISOString() ?? null, counted: row.counted, freeUntil: row.free_until.toISOString(), canChange: row.can_change } : null;
  }

  async setAbsence(lessonId: string, studentId: string, absent: boolean, reason: string | null): Promise<LessonAbsence> {
    const change = await this.db.transaction(async (client) => {
      const lesson = await this.lock(client, lessonId);
      const member = await client.query(`SELECT 1 FROM lessons WHERE lessons.id = $1 AND lessons.class_id IS NOT NULL AND ${lessonAudienceIncludes('$2')}`, [lessonId, studentId]);
      if (!member.rowCount) throw lessonNotFound();
      if (lesson.status !== 'scheduled' || lesson.starts_at <= new Date()) {
        throw new ConflictException({ error: { code: 'ABSENCE_TOO_LATE', message: 'An absence can only be announced before a scheduled session starts.' } });
      }
      const previous = await client.query<{ announced_at: Date | null }>('SELECT announced_at FROM lesson_attendance WHERE lesson_id = $1 AND student_id = $2', [lessonId, studentId]);
      if (Boolean(previous.rows[0]?.announced_at) === absent) return null;
      await client.query(
        `INSERT INTO lesson_attendance (lesson_id, student_id, announced_at, announced_by, reason) VALUES ($1, $2, CASE WHEN $3::boolean THEN now() END, $4, $5)
         ON CONFLICT (lesson_id, student_id) DO UPDATE SET announced_at = EXCLUDED.announced_at, announced_by = EXCLUDED.announced_by, reason = EXCLUDED.reason`,
        [lessonId, studentId, absent, studentId, absent ? reason : null],
      );
      return { firstTime: !previous.rowCount };
    });
    const absence = (await this.absence(lessonId, studentId))!;
    // One email per student and session, even if they change their mind several times.
    if (change) await this.messages.absence(lessonId, studentId, { absent, counted: absence.counted, reason, email: change.firstTime });
    return absence;
  }

  // ---------- attendance, recorded by the teacher ----------

  private async assertTeacher(teacherUserId: string, lessonId: string) {
    const owned = await this.db.pool.query(
      'SELECT 1 FROM lessons JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id WHERE lessons.id = $1 AND teacher_profiles.id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $2)', [lessonId, teacherUserId],
    );
    if (!owned.rowCount) throw lessonNotFound();
  }

  async attendance(teacherUserId: string, lessonId: string): Promise<AttendanceResponse> {
    await this.assertTeacher(teacherUserId, lessonId);
    const [lesson, students] = await Promise.all([
      this.db.pool.query<{ uses_credits: boolean; has_service: boolean }>(
        `SELECT lessons.uses_credits, (classes.service_id IS NOT NULL OR classes.school_stage IS NOT NULL) AS has_service
         FROM lessons LEFT JOIN classes ON classes.id = lessons.class_id WHERE lessons.id = $1`, [lessonId]),
      this.db.pool.query<{ id: string; name: string; attended: boolean | null; charged: boolean | null; announced_at: Date | null; late: boolean; reason: string | null; counted: boolean; without_credit: boolean; join_allowed: boolean }>(
        `SELECT users.id, ${studentName} AS name, COALESCE(attendance.join_allowed, FALSE) AS join_allowed,
                (${lacksCredit('users.id')} OR COALESCE(attendance.locked_out, FALSE)) AS without_credit, attendance.attended, attendance.charged, attendance.announced_at, ${LATE} AS late, attendance.reason, ${COUNTED} AS counted
         ${ATTENDEES} ORDER BY name, users.id`, [lessonId]),
    ]);
    return {
      credits: !lesson.rows[0]!.uses_credits ? 'before_credits' : lesson.rows[0]!.has_service ? 'counted' : 'no_service',
      students: students.rows.map((row) => ({
        id: row.id, name: row.name, attended: row.attended, charged: row.charged, withoutCredit: row.without_credit, joinAllowed: row.join_allowed,
        counted: row.counted && !(row.without_credit && row.charged === null && row.attended !== true),
        absence: row.announced_at ? { announcedAt: row.announced_at.toISOString(), late: row.late, reason: row.reason } : null,
      })),
    };
  }

  async recordAttendance(teacherUserId: string, lessonId: string, studentId: string, input: AttendanceInput): Promise<AttendanceResponse> {
    await this.assertTeacher(teacherUserId, lessonId);
    const opened = await this.db.transaction(async (client) => {
      const lesson = await this.lock(client, lessonId);
      const member = await client.query(`SELECT 1 ${ATTENDEES} AND users.id = $2`, [lessonId, studentId]);
      if (!member.rowCount) throw new NotFoundException({ error: { code: 'STUDENT_NOT_IN_CLASS', message: 'This student was not in the class for this session.' } });
      if (lesson.status === 'cancelled') throw new ConflictException({ error: { code: 'LESSON_CANCELLED', message: 'A cancelled lesson cannot be updated.' } });
      if (input.attended !== null && !lesson.ended) throw new ConflictException({ error: { code: 'LESSON_NOT_FINISHED', message: 'Attendance can be recorded after the lesson ends.' } });
      const before = await client.query<{ join_allowed: boolean }>('SELECT join_allowed FROM lesson_attendance WHERE lesson_id = $1 AND student_id = $2', [lessonId, studentId]);
      await client.query(
        `INSERT INTO lesson_attendance (lesson_id, student_id, attended, charged, join_allowed) VALUES ($1, $2, $3, $4, COALESCE($5::boolean, FALSE))
         ON CONFLICT (lesson_id, student_id) DO UPDATE SET attended = EXCLUDED.attended, charged = EXCLUDED.charged, join_allowed = COALESCE($5::boolean, lesson_attendance.join_allowed)`,
        [lessonId, studentId, input.attended, input.charged, input.joinAllowed ?? null],
      );
      // A session not counted yet is left to the background job, which counts it for everyone.
      if (lesson.settled) await this.settle(client, lessonId, [studentId]);
      return input.joinAllowed === true && !before.rows[0]?.join_allowed && !lesson.ended;
    });
    if (opened) await this.messages.joinAllowed(lessonId, studentId);
    return this.attendance(teacherUserId, lessonId);
  }
}
