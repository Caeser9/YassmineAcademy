import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PoolClient } from 'pg';
import {
  maxClassCapacity, sessionMinutes,
  type ClassCandidatesQuery, type ClassCandidatesResponse, type ClassCreateInput, type ClassEnrolmentInput, type ClassFormat, type ClassMember, type ClassScheduleConflict, type ClassScheduleInput,
  type ClassScheduleSlot, type ClassScheduleTime, type ClassSession, type ClassSummary, type CourseUnitFile, type CourseUnitInput, type CourseUnitView,
  type SchoolStage, type StudentCourseResponse, type StudentTrack, type TeacherClassDetailResponse,
} from '@yassmine/shared';
import { Database } from '../db/database';
import { ServicesService } from '../services/services.service';
import { CreditsService } from '../credits/credits.service';
import { ClassMessagesService } from './class-messages.service';
import { availabilitySql, studentName } from './student-sql';
import { addCivilDays, timeParts, zonedDate } from '../common/zoned-time';
import { courseFileMaxBytes, courseFilesDirectory, detectCourseFileType, safeFileName } from './course-files';

type Account = { id: string; role: string };
type ClassRow = {
  id: string; teacher_id: string; name: string; track: StudentTrack; format: ClassFormat; school_stage: SchoolStage | null;
  capacity: number; starts_on: string; ends_on: string; archived_at: Date | null; time_zone: string; meeting_url: string | null;
  service_id: string | null; service_name: string | null; level: ClassSummary['level']; open_to_requests: boolean;
};
type UploadedCourseFile = { buffer: Buffer; size: number; originalname: string };

const notFound = () => new NotFoundException({ error: { code: 'CLASS_NOT_FOUND', message: 'Class not found.' } });
const memberError: Record<string, { code: string; message: string }> = {
  class_members_capacity: { code: 'CLASS_FULL', message: 'This class is full.' },
  class_members_open_class: { code: 'CLASS_ARCHIVED', message: 'This class is archived.' },
  class_members_track: { code: 'STUDENT_TRACK_MISMATCH', message: 'This student is not enrolled in this track.' },
  class_members_stage: { code: 'STUDENT_STAGE_MISMATCH', message: 'This student is not at the school level of this class.' },
  class_members_service: { code: 'STUDENT_SERVICE_MISMATCH', message: 'This student did not choose this service in this format.' },
  class_members_no_service: { code: 'CLASS_SERVICE_MISSING', message: 'Choose the service of this class before adding students.' },
  class_members_one_per_service: { code: 'STUDENT_ALREADY_IN_CLASS', message: 'This student is already in a class for this service.' },
  class_members_once_per_class: { code: 'STUDENT_ALREADY_IN_CLASS', message: 'This student is already in this class.' },
};

@Injectable()
export class ClassesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ClassesService.name);
  private supportTimer?: NodeJS.Timeout;
  private extendingSupport = false;

  onModuleInit() {
    this.supportTimer = setInterval(() => void this.extendSupportSchedules(), 60 * 60 * 1000);
    this.supportTimer.unref();
    void this.extendSupportSchedules();
  }

  onModuleDestroy() { if (this.supportTimer) clearInterval(this.supportTimer); }

  /** Extend the generated horizon without touching existing sessions or their history. */
  private async extendSupportSchedules() {
    if (this.extendingSupport) return;
    this.extendingSupport = true;
    try {
      const due = await this.db.pool.query<{ id: string }>("SELECT id FROM classes WHERE track = 'support' AND archived_at IS NULL AND ends_on < current_date + 30");
      for (const { id } of due.rows) {
        try {
          await this.db.transaction(async (client) => {
            await client.query('SELECT id FROM classes WHERE id = $1 FOR UPDATE', [id]);
            const row = await this.classRow(id, client);
            const dates = await client.query<{ first: string; last: string }>(
              `SELECT GREATEST(ends_on + 1, current_date)::text AS first,
               (GREATEST(ends_on, current_date) + 90)::text AS last FROM classes WHERE id = $1`, [id]);
            // Recheck after taking the lock, since another API instance may have extended it.
            const range = dates.rows[0]!;
            const active = await client.query("SELECT 1 FROM classes WHERE id = $1 AND track = 'support' AND archived_at IS NULL AND ends_on < current_date + 30", [id]);
            if (!active.rowCount) return;
            const slots = await client.query<{ weekday: number; start_time: string; duration_minutes: number }>(
              "SELECT weekday, to_char(start_time, 'HH24:MI') AS start_time, duration_minutes FROM class_schedule_slots WHERE class_id = $1", [id]);
            await this.generateSessions(client, { ...row, starts_on: range.first, ends_on: range.last },
              slots.rows.map((slot) => ({ weekday: slot.weekday, startTime: slot.start_time, durationMinutes: slot.duration_minutes })), true);
            await client.query('UPDATE classes SET ends_on = $2 WHERE id = $1', [id, range.last]);
          });
        } catch (error) { this.logger.error(`Could not extend support class ${id}: ${error instanceof Error ? error.message : String(error)}`); }
      }
    } catch (error) { this.logger.error(`Could not load support schedules: ${error instanceof Error ? error.message : String(error)}`); }
    finally { this.extendingSupport = false; }
  }
  constructor(@Inject(Database) private readonly db: Database, @Inject(ServicesService) private readonly services: ServicesService,
    @Inject(ClassMessagesService) private readonly messages: ClassMessagesService,
    @Inject(CreditsService) private readonly credits: CreditsService) {}

  // ---------- reading ----------

  private async teacherProfile(teacherUserId: string) {
    const result = await this.db.pool.query<{ id: string; time_zone: string }>('SELECT id, time_zone FROM teacher_profiles WHERE id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1)', [teacherUserId]);
    const profile = result.rows[0];
    if (!profile) throw new NotFoundException({ error: { code: 'TEACHER_PROFILE_MISSING', message: 'The teacher profile has not been activated.' } });
    return profile;
  }

  private async classRow(classId: string, query: Database['pool'] | PoolClient = this.db.pool): Promise<ClassRow> {
    const result = await query.query<ClassRow>(
      `SELECT classes.id, classes.teacher_id, classes.name, classes.track::text AS track, classes.format::text AS format,
              classes.school_stage::text AS school_stage, classes.capacity, classes.starts_on::text AS starts_on,
              classes.ends_on::text AS ends_on, classes.archived_at, teacher_profiles.time_zone, classes.meeting_url,
              classes.service_id, services.name AS service_name, classes.level, classes.open_to_requests
       FROM classes JOIN teacher_profiles ON teacher_profiles.id = classes.teacher_id
       LEFT JOIN services ON services.id = classes.service_id
       WHERE classes.id = $1`,
      [classId],
    );
    const row = result.rows[0];
    if (!row) throw notFound();
    return row;
  }

  /** Loads a class and checks that it belongs to the signed-in teacher. */
  private async ownedClass(teacherUserId: string, classId: string, query: Database['pool'] | PoolClient = this.db.pool) {
    const profile = await this.teacherProfile(teacherUserId);
    const row = await this.classRow(classId, query);
    if (row.teacher_id !== profile.id) throw notFound();
    return row;
  }

  private async slots(classId: string): Promise<ClassScheduleSlot[]> {
    const result = await this.db.pool.query<{ weekday: number; start_time: string; duration_minutes: number }>(
      'SELECT weekday, to_char(start_time, \'HH24:MI\') AS start_time, duration_minutes FROM class_schedule_slots WHERE class_id = $1 ORDER BY weekday, start_time',
      [classId],
    );
    return result.rows.map((slot) => ({ weekday: slot.weekday, startTime: slot.start_time, durationMinutes: slot.duration_minutes }));
  }

  private async summary(row: ClassRow): Promise<ClassSummary> {
    const [counts, slots] = await Promise.all([
      this.db.pool.query<{ members: number; done: number; total: number; month_done: number; month_total: number; units: number; next_session: Date | null }>(
        `SELECT
           (SELECT count(*)::int FROM class_members WHERE class_id = $1 AND left_at IS NULL) AS members,
           (SELECT count(*)::int FROM lessons WHERE class_id = $1 AND status <> 'cancelled' AND ends_at <= now()) AS done,
           (SELECT count(*)::int FROM lessons WHERE class_id = $1 AND status <> 'cancelled') AS total,
           (SELECT count(*)::int FROM lessons WHERE class_id = $1 AND status <> 'cancelled' AND ends_at <= now()
             AND date_trunc('month', starts_at AT TIME ZONE $2) = date_trunc('month', now() AT TIME ZONE $2)) AS month_done,
           (SELECT count(*)::int FROM lessons WHERE class_id = $1 AND status <> 'cancelled'
             AND date_trunc('month', starts_at AT TIME ZONE $2) = date_trunc('month', now() AT TIME ZONE $2)) AS month_total,
           (SELECT count(*)::int FROM course_units WHERE class_id = $1) AS units,
           (SELECT min(starts_at) FROM lessons WHERE class_id = $1 AND status = 'scheduled' AND starts_at > now()) AS next_session`,
        [row.id, row.time_zone],
      ),
      this.slots(row.id),
    ]);
    const count = counts.rows[0]!;
    return {
      id: row.id, name: row.name, track: row.track, format: row.format, schoolStage: row.school_stage, capacity: row.capacity,
      service: row.service_id ? { id: row.service_id, name: row.service_name! } : null,
      level: row.level, openToRequests: row.open_to_requests,
      memberCount: count.members, startsOn: row.starts_on, endsOn: row.ends_on, archived: row.archived_at !== null,
      timeZone: row.time_zone, slots, meetingUrl: row.meeting_url, nextSessionAt: count.next_session?.toISOString() ?? null,
      sessionsDone: count.done, sessionsTotal: count.total, unitCount: count.units,
      monthSessionsDone: count.month_done, monthSessionsTotal: count.month_total,
    };
  }

  async list(teacherUserId: string): Promise<ClassSummary[]> {
    const profile = await this.teacherProfile(teacherUserId);
    const ids = await this.db.pool.query<{ id: string }>(
      'SELECT id FROM classes WHERE teacher_id = $1 ORDER BY archived_at NULLS FIRST, created_at DESC',
      [profile.id],
    );
    return Promise.all(ids.rows.map(async ({ id }) => this.summary(await this.classRow(id))));
  }

  private async members(classId: string): Promise<ClassMember[]> {
    const result = await this.db.pool.query<{ id: string; name: string; email: string; joined_at: Date }>(
      `SELECT users.id, ${studentName} AS name, users.email, class_members.joined_at
       FROM class_members JOIN users ON users.id = class_members.student_id
       WHERE class_members.class_id = $1 AND class_members.left_at IS NULL
       ORDER BY name`,
      [classId],
    );
    return result.rows.map((member) => ({ id: member.id, name: member.name, email: member.email, joinedAt: member.joined_at.toISOString() }));
  }

  private async sessions(classId: string): Promise<ClassSession[]> {
    const result = await this.db.pool.query<{ id: string; starts_at: Date; ends_at: Date; status: ClassSession['status'] }>(
      'SELECT id, starts_at, ends_at, status::text AS status FROM lessons WHERE class_id = $1 ORDER BY starts_at',
      [classId],
    );
    return result.rows.map((lesson) => ({ id: lesson.id, startsAt: lesson.starts_at.toISOString(), endsAt: lesson.ends_at.toISOString(), status: lesson.status }));
  }

  /**
   * Unit N unlocks when the class's N-th non-cancelled session has ended. `full` returns
   * the content of every unit (teacher view); otherwise locked units only show their title.
   */
  private async units(classId: string, full: boolean): Promise<CourseUnitView[]> {
    const [units, files, sessions] = await Promise.all([
      this.db.pool.query<{ id: string; position: number; title: string; body: string | null; availability: CourseUnitView['availability'] }>(
        'SELECT id, position, title, body, availability FROM course_units WHERE class_id = $1 ORDER BY position', [classId],
      ),
      this.db.pool.query<{ id: string; unit_id: string; original_name: string; mime_type: string; size_bytes: number }>(
        `SELECT course_unit_files.id, unit_id, original_name, mime_type, size_bytes
         FROM course_unit_files JOIN course_units ON course_units.id = course_unit_files.unit_id
         WHERE course_units.class_id = $1 ORDER BY course_unit_files.created_at`, [classId],
      ),
      this.db.pool.query<{ ends_at: Date }>(
        "SELECT ends_at FROM lessons WHERE class_id = $1 AND status <> 'cancelled' ORDER BY starts_at", [classId],
      ),
    ]);
    const now = Date.now();
    const done = sessions.rows.filter((session) => session.ends_at.getTime() <= now).length;
    return units.rows.map((unit) => {
      const unlocked = unit.availability === 'open' || (unit.availability === 'automatic' && unit.position <= done);
      const unitFiles: CourseUnitFile[] = files.rows.filter((file) => file.unit_id === unit.id)
        .map((file) => ({ id: file.id, name: file.original_name, mimeType: file.mime_type, sizeBytes: file.size_bytes }));
      return {
        id: unit.id, position: unit.position, title: unit.title, unlocked, availability: unit.availability,
        unlocksAt: unit.availability === 'automatic' ? sessions.rows[unit.position - 1]?.ends_at.toISOString() ?? null : null,
        ...(unlocked || full ? { body: unit.body, files: unitFiles } : {}),
      };
    });
  }

  async detail(teacherUserId: string, classId: string): Promise<TeacherClassDetailResponse> {
    const row = await this.ownedClass(teacherUserId, classId);
    const [summary, members, sessions, units] = await Promise.all([this.summary(row), this.members(classId), this.sessions(classId), this.units(classId, true)]);
    return { class: summary, members, sessions, units };
  }

  async candidates(teacherUserId: string, classId: string): Promise<ClassCandidatesResponse> {
    const row = await this.ownedClass(teacherUserId, classId);
    if (row.track === 'support') return this.waitingStudents({ track: 'support', schoolStage: row.school_stage! });
    // A class from before services existed takes no new student until it has one.
    return row.service_id ? this.waitingStudents({ track: 'training', format: row.format, serviceId: row.service_id }) : { students: [] };
  }

  /** Students who want this kind of class and have none yet. Mirrors the class_members_guard trigger. */
  async waitingStudents(query: ClassCandidatesQuery): Promise<ClassCandidatesResponse> {
    const support = query.track === 'support';
    const result = await this.db.pool.query<{ id: string; name: string; email: string; estimated_level: ClassCandidatesResponse['students'][number]['estimatedLevel']; availability: ClassCandidatesResponse['students'][number]['availability'] }>(
      `SELECT users.id, ${studentName} AS name, users.email, level_assessments.estimated_level, ${availabilitySql} AS availability
       FROM users LEFT JOIN level_assessments ON level_assessments.user_id = users.id
       WHERE users.role = 'student' AND users.track = $1::student_track
         AND ${support ? 'users.school_stage = $2::school_stage' : `users.preferred_format = $2::class_format
         AND EXISTS (SELECT 1 FROM student_services WHERE student_services.student_id = users.id AND student_services.service_id = $3::uuid)`}
         AND NOT EXISTS (
           SELECT 1 FROM class_members JOIN classes ON classes.id = class_members.class_id
           WHERE class_members.student_id = users.id AND class_members.left_at IS NULL AND classes.track = $1::student_track
           ${support ? '' : 'AND classes.service_id = $3::uuid'})
       ORDER BY name, users.id`,
      query.track === 'support' ? [query.track, query.schoolStage] : [query.track, query.format, query.serviceId],
    );
    return { students: result.rows.map((student) => ({ id: student.id, name: student.name, email: student.email, estimatedLevel: student.estimated_level, availability: student.availability })) };
  }

  // ---------- classes and schedule ----------

  /**
   * Creates one session per weekly slot between the start and end dates (future times only).
   * Any overlap with another lesson or a declared unavailability is reported, and nothing is kept.
   */
  private async generateSessions(client: PoolClient, row: ClassRow, slots: ClassScheduleTime[], allowEmpty = false) {
    const [startYear, startMonth, startDay] = row.starts_on.split('-').map(Number) as [number, number, number];
    const totalDays = Math.round((Date.parse(`${row.ends_on}T00:00:00Z`) - Date.parse(`${row.starts_on}T00:00:00Z`)) / 86_400_000);
    const conflicts: ClassScheduleConflict[] = [];
    let created = 0;
    let past = 0;
    for (let offset = 0; offset <= totalDays; offset += 1) {
      const day = addCivilDays(startYear, startMonth, startDay, offset);
      for (const slot of slots.filter((candidate) => candidate.weekday === day.weekday)) {
        const time = timeParts(slot.startTime);
        const startsAt = zonedDate(day.year, day.month, day.day, time.hour, time.minute, row.time_zone);
        if (startsAt.getTime() <= Date.now()) { past += 1; continue; }
        const endsAt = new Date(startsAt.getTime() + (slot.durationMinutes ?? sessionMinutes[row.track]) * 60_000);
        const blocked = await client.query(
          'SELECT 1 FROM teacher_unavailabilities WHERE teacher_id = $1 AND starts_at < $3 AND ends_at > $2 LIMIT 1',
          [row.teacher_id, startsAt, endsAt],
        );
        if (blocked.rowCount) { conflicts.push({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), reason: 'unavailable' }); continue; }
        await client.query('SAVEPOINT class_session');
        try {
          await client.query(
            `INSERT INTO lessons (teacher_id, class_id, kind, starts_at, ends_at) VALUES ($1, $2, 'paid', $3, $4)`,
            [row.teacher_id, row.id, startsAt, endsAt],
          );
          await client.query('RELEASE SAVEPOINT class_session');
          created += 1;
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT class_session');
          if ((error as { code?: string }).code !== '23P01') throw error;
          conflicts.push({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), reason: 'lesson' });
        }
      }
    }
    if (conflicts.length) {
      throw new ConflictException({ error: {
        code: 'SCHEDULE_CONFLICT',
        message: `${conflicts.length} session${conflicts.length > 1 ? 's' : ''} would overlap another lesson or an unavailability. Change the times or dates.`,
        conflicts,
      } });
    }
    if (!created && !allowEmpty) {
      const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const chosen = [...new Set(slots.map((slot) => names[slot.weekday]))].join(' or ');
      throw new BadRequestException({ error: { code: 'NO_SESSIONS', message: past
        ? `Every ${chosen} between ${row.starts_on} and ${row.ends_on} is already past. Choose a later last day.`
        : `There is no ${chosen} between ${row.starts_on} and ${row.ends_on}. Choose a longer period or another day.` } });
    }
  }

  private async replaceSlots(client: PoolClient, classId: string, track: StudentTrack, slots: ClassScheduleTime[]) {
    await client.query('DELETE FROM class_schedule_slots WHERE class_id = $1', [classId]);
    for (const slot of slots) {
      await client.query(
        'INSERT INTO class_schedule_slots (class_id, weekday, start_time, duration_minutes) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        [classId, slot.weekday, slot.startTime, slot.durationMinutes ?? sessionMinutes[track]],
      );
    }
  }

  async create(teacherUserId: string, input: ClassCreateInput): Promise<TeacherClassDetailResponse> {
    const profile = await this.teacherProfile(teacherUserId);
    const capacity = input.capacity ?? maxClassCapacity(input.track, input.format);
    if (input.serviceId) await this.services.assertOffered(input.serviceId, input.format);
    const classId = await this.db.transaction(async (client) => {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO classes (teacher_id, name, track, format, school_stage, capacity, starts_on, ends_on, meeting_url, service_id, level, open_to_requests)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [profile.id, input.name, input.track, input.format, input.track === 'support' ? input.schoolStage : null, capacity, input.startsOn, input.endsOn, input.meetingUrl ?? null, input.serviceId ?? null, input.level ?? null, input.openToRequests ?? false],
      );
      const id = inserted.rows[0]!.id;
      await this.replaceSlots(client, id, input.track, input.slots);
      await this.generateSessions(client, await this.classRow(id, client), input.slots);
      // Sorted, so two classes created at once lock the students in the same order.
      for (const studentId of [...new Set(input.studentIds ?? [])].sort()) await this.insertMember(client, id, studentId);
      return id;
    });
    await this.messages.added(classId, [...new Set(input.studentIds ?? [])]);
    return this.detail(teacherUserId, classId);
  }

  /** Replaces the weekly times and dates. Past sessions are kept; future scheduled ones are regenerated. */
  async updateSchedule(teacherUserId: string, classId: string, input: ClassScheduleInput): Promise<TeacherClassDetailResponse> {
    await this.db.transaction(async (client) => {
      const row = await this.ownedClass(teacherUserId, classId, client);
      if (row.archived_at) throw new ConflictException({ error: { code: 'CLASS_ARCHIVED', message: 'This class is archived.' } });
      if (row.track === 'training' && Date.parse(input.endsOn) - Date.parse(input.startsOn) > 400 * 86_400_000) throw new BadRequestException('A class can last at most 400 days.');
      await client.query('UPDATE classes SET starts_on = $2, ends_on = $3 WHERE id = $1', [classId, input.startsOn, input.endsOn]);
      // Sessions are created again: an absence already announced is kept when its time does not change.
      const absences = await client.query<{ rows: string }>(
        `SELECT COALESCE(json_agg(json_build_object('starts_at', lessons.starts_at, 'student_id', attendance.student_id, 'announced_at', attendance.announced_at,
                  'announced_by', attendance.announced_by, 'reason', attendance.reason, 'charged', attendance.charged, 'join_allowed', attendance.join_allowed)), '[]')::text AS rows
         FROM lesson_attendance attendance JOIN lessons ON lessons.id = attendance.lesson_id
         WHERE lessons.class_id = $1 AND lessons.status = 'scheduled' AND lessons.starts_at > now()`, [classId],
      );
      await client.query("DELETE FROM lessons WHERE class_id = $1 AND status = 'scheduled' AND starts_at > now()", [classId]);
      await this.replaceSlots(client, classId, row.track, input.slots);
      await this.generateSessions(client, await this.classRow(classId, client), input.slots);
      await client.query(
        `INSERT INTO lesson_attendance (lesson_id, student_id, announced_at, announced_by, reason, charged, join_allowed)
         SELECT lessons.id, kept.student_id, kept.announced_at, kept.announced_by, kept.reason, kept.charged, kept.join_allowed
         FROM json_to_recordset($2::json) AS kept (starts_at timestamptz, student_id uuid, announced_at timestamptz, announced_by uuid, reason text, charged boolean, join_allowed boolean)
         JOIN lessons ON lessons.class_id = $1 AND lessons.starts_at = kept.starts_at AND lessons.status = 'scheduled'
         ON CONFLICT DO NOTHING`, [classId, absences.rows[0]!.rows],
      );
    });
    return this.detail(teacherUserId, classId);
  }

  /** Only the name changes: sessions, members and the course plan stay as they are. */
  async rename(teacherUserId: string, classId: string, name: string): Promise<TeacherClassDetailResponse> {
    await this.ownedClass(teacherUserId, classId);
    await this.db.pool.query('UPDATE classes SET name = $2 WHERE id = $1', [classId, name]);
    return this.detail(teacherUserId, classId);
  }

  async updateMeeting(teacherUserId: string, classId: string, meetingUrl: string | null): Promise<TeacherClassDetailResponse> {
    await this.ownedClass(teacherUserId, classId);
    await this.db.pool.query('UPDATE classes SET meeting_url = $2 WHERE id = $1', [classId, meetingUrl]);
    return this.detail(teacherUserId, classId);
  }

  /** Archives the class: members leave it and future sessions are cancelled. History is kept. */
  async archive(teacherUserId: string, classId: string): Promise<TeacherClassDetailResponse> {
    const told = await this.db.transaction(async (client) => {
      const row = await this.ownedClass(teacherUserId, classId, client);
      if (row.archived_at) return [];
      await client.query(
        `UPDATE lessons SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'teacher'
         WHERE class_id = $1 AND status = 'scheduled' AND starts_at > now()`,
        [classId],
      );
      await client.query('UPDATE class_members SET left_at = now() WHERE class_id = $1 AND left_at IS NULL', [classId]);
      await client.query('UPDATE classes SET archived_at = now() WHERE id = $1', [classId]);
      return this.closeRequests(client, classId);
    });
    await this.messages.closed(classId, told);
    return this.detail(teacherUserId, classId);
  }

  async addMember(teacherUserId: string, classId: string, studentId: string): Promise<TeacherClassDetailResponse> {
    await this.ownedClass(teacherUserId, classId);
    await this.db.transaction((client) => this.insertMember(client, classId, studentId));
    await this.messages.added(classId, [studentId]);
    return this.detail(teacherUserId, classId);
  }

  /** Adds a student inside the caller's transaction, and settles their requests for this service. */
  async insertMember(client: PoolClient, classId: string, studentId: string) {
    try {
      await client.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [classId, studentId]);
    } catch (error) {
      const known = memberError[(error as { constraint?: string }).constraint ?? ''];
      if (known) throw new ConflictException({ error: known });
      if ((error as { code?: string }).code === '23503') throw new NotFoundException({ error: { code: 'STUDENT_NOT_FOUND', message: 'Student not found.' } });
      throw error;
    }
    await client.query(
      `UPDATE class_requests SET status = CASE WHEN class_requests.class_id = $1 THEN 'accepted' ELSE 'cancelled' END, resolved_at = now()
       FROM classes other, classes joined
       WHERE other.id = class_requests.class_id AND joined.id = $1 AND class_requests.student_id = $2 AND class_requests.status = 'pending'
         AND other.track = joined.track AND other.service_id IS NOT DISTINCT FROM joined.service_id`, [classId, studentId],
    );
  }

  /** Cancels the pending requests of a class that changed or closed, and returns who to tell. */
  private async closeRequests(client: PoolClient, classId: string) {
    const closed = await client.query<{ student_id: string }>(
      "UPDATE class_requests SET status = 'cancelled', resolved_at = now() WHERE class_id = $1 AND status = 'pending' RETURNING student_id", [classId],
    );
    return closed.rows.map((request) => request.student_id);
  }

  /** The level shown to students, and whether they can ask to join. */
  async setEnrolment(teacherUserId: string, classId: string, input: ClassEnrolmentInput): Promise<TeacherClassDetailResponse> {
    const row = await this.ownedClass(teacherUserId, classId);
    if (row.archived_at) throw new ConflictException({ error: memberError.class_members_open_class! });
    if (input.level && row.track !== 'training') throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'School support classes use the school level.' } });
    if (input.openToRequests && row.format !== 'group') throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Only a group can be open to requests.' } });
    const told = await this.db.transaction(async (client) => {
      await client.query('UPDATE classes SET level = $2, open_to_requests = $3 WHERE id = $1', [classId, input.level, input.openToRequests]);
      return input.openToRequests ? [] : this.closeRequests(client, classId);
    });
    await this.messages.closed(classId, told);
    return this.detail(teacherUserId, classId);
  }

  /**
   * Sets or corrects the service of an English course class. Its students stay, and get the new
   * service in their choices. The old one is removed only if it came from this class: a service
   * the student chose themself is kept, and they wait for a class again.
   */
  async setService(teacherUserId: string, classId: string, serviceId: string): Promise<TeacherClassDetailResponse> {
    const row = await this.ownedClass(teacherUserId, classId);
    if (row.track !== 'training') throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'School support classes have no service.' } });
    if (row.archived_at) throw new ConflictException({ error: memberError.class_members_open_class! });
    await this.services.assertOffered(serviceId, row.format);
    const told = await this.db.transaction(async (client) => {
      const locked = await client.query<{ service_id: string | null }>('SELECT service_id FROM classes WHERE id = $1 FOR UPDATE', [classId]);
      const members = await client.query<{ student_id: string }>('SELECT student_id FROM class_members WHERE class_id = $1 AND left_at IS NULL', [classId]);
      const ids = members.rows.map((member) => member.student_id);
      const previous = locked.rows[0]?.service_id ?? null;
      if (previous === serviceId) return [];
      // Same lock and order as adding members, so no other class can take these students meanwhile.
      await client.query('SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE', [ids]);
      const elsewhere = await client.query<{ name: string }>(
        `SELECT ${studentName} AS name FROM class_members JOIN classes ON classes.id = class_members.class_id JOIN users ON users.id = class_members.student_id
         WHERE class_members.student_id = ANY($1::uuid[]) AND class_members.left_at IS NULL AND classes.id <> $2 AND classes.service_id = $3 ORDER BY name`,
        [ids, classId, serviceId],
      );
      if (elsewhere.rowCount) {
        const names = elsewhere.rows.map((student) => student.name).join(', ');
        throw new ConflictException({ error: { code: 'STUDENT_ALREADY_IN_CLASS', message: `Already in another class for this service: ${names}. Remove them from one of the two classes first.` } });
      }
      await client.query('UPDATE classes SET service_id = $2 WHERE id = $1', [classId, serviceId]);
      await client.query('DELETE FROM student_services WHERE added_by_class_id = $1 AND service_id = $2', [classId, previous]);
      await client.query('INSERT INTO student_services (student_id, service_id, added_by_class_id) SELECT unnest($1::uuid[]), $2, $3 ON CONFLICT DO NOTHING', [ids, serviceId, classId]);
      await this.credits.moveClass(client, classId, ids);
      // They asked for the previous service.
      return this.closeRequests(client, classId);
    });
    await this.messages.closed(classId, told);
    return this.detail(teacherUserId, classId);
  }

  async removeMember(teacherUserId: string, classId: string, studentId: string): Promise<TeacherClassDetailResponse> {
    await this.ownedClass(teacherUserId, classId);
    const result = await this.db.pool.query(
      'UPDATE class_members SET left_at = now() WHERE class_id = $1 AND student_id = $2 AND left_at IS NULL', [classId, studentId],
    );
    if (!result.rowCount) throw new NotFoundException({ error: { code: 'STUDENT_NOT_IN_CLASS', message: 'This student is not in the class.' } });
    return this.detail(teacherUserId, classId);
  }

  // ---------- course plan ----------

  private async ownedUnit(teacherUserId: string, unitId: string) {
    const result = await this.db.pool.query<{ class_id: string }>('SELECT class_id FROM course_units WHERE id = $1', [unitId]);
    const unit = result.rows[0];
    if (!unit) throw new NotFoundException({ error: { code: 'UNIT_NOT_FOUND', message: 'Course unit not found.' } });
    await this.ownedClass(teacherUserId, unit.class_id);
    return unit.class_id;
  }

  async addUnit(teacherUserId: string, classId: string, input: CourseUnitInput): Promise<TeacherClassDetailResponse> {
    await this.db.transaction(async (client) => {
      await this.ownedClass(teacherUserId, classId, client);
      await client.query('SELECT id FROM classes WHERE id = $1 FOR UPDATE', [classId]);
      await client.query(
        `INSERT INTO course_units (class_id, position, title, body)
         VALUES ($1, (SELECT COALESCE(max(position), 0) + 1 FROM course_units WHERE class_id = $1), $2, $3)`,
        [classId, input.title, input.body?.trim() || null],
      );
    });
    return this.detail(teacherUserId, classId);
  }

  async updateUnit(teacherUserId: string, unitId: string, input: CourseUnitInput): Promise<TeacherClassDetailResponse> {
    const classId = await this.ownedUnit(teacherUserId, unitId);
    await this.db.pool.query('UPDATE course_units SET title = $2, body = $3, updated_at = now() WHERE id = $1', [unitId, input.title, input.body?.trim() || null]);
    return this.detail(teacherUserId, classId);
  }

  async setUnitAvailability(teacherUserId: string, unitId: string, availability: CourseUnitView['availability']): Promise<TeacherClassDetailResponse> {
    const classId = await this.ownedUnit(teacherUserId, unitId);
    await this.db.pool.query('UPDATE course_units SET availability = $2, updated_at = now() WHERE id = $1', [unitId, availability]);
    return this.detail(teacherUserId, classId);
  }

  async deleteUnit(teacherUserId: string, unitId: string): Promise<TeacherClassDetailResponse> {
    const classId = await this.ownedUnit(teacherUserId, unitId);
    const keys = await this.db.transaction(async (client) => {
      const files = await client.query<{ storage_key: string }>('SELECT storage_key FROM course_unit_files WHERE unit_id = $1', [unitId]);
      const removed = await client.query<{ position: number }>('DELETE FROM course_units WHERE id = $1 RETURNING position', [unitId]);
      await client.query('SET CONSTRAINTS course_units_position_unique DEFERRED');
      await client.query('UPDATE course_units SET position = position - 1 WHERE class_id = $1 AND position > $2', [classId, removed.rows[0]!.position]);
      return files.rows.map((file) => file.storage_key);
    });
    await Promise.all(keys.map((key) => rm(join(courseFilesDirectory(), key), { force: true })));
    return this.detail(teacherUserId, classId);
  }

  async reorderUnits(teacherUserId: string, classId: string, unitIds: string[]): Promise<TeacherClassDetailResponse> {
    await this.db.transaction(async (client) => {
      await this.ownedClass(teacherUserId, classId, client);
      const current = await client.query<{ id: string }>('SELECT id FROM course_units WHERE class_id = $1', [classId]);
      const known = new Set(current.rows.map((unit) => unit.id));
      if (unitIds.length !== known.size || new Set(unitIds).size !== unitIds.length || !unitIds.every((id) => known.has(id))) {
        throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Send every unit of the class exactly once.' } });
      }
      await client.query('SET CONSTRAINTS course_units_position_unique DEFERRED');
      for (const [index, id] of unitIds.entries()) {
        await client.query('UPDATE course_units SET position = $2, updated_at = now() WHERE id = $1', [id, index + 1]);
      }
    });
    return this.detail(teacherUserId, classId);
  }

  async addFile(teacherUserId: string, unitId: string, file: UploadedCourseFile | undefined): Promise<TeacherClassDetailResponse> {
    const classId = await this.ownedUnit(teacherUserId, unitId);
    const invalid = new BadRequestException({ error: { code: 'INVALID_COURSE_FILE', message: 'Upload a PDF, image, Word, PowerPoint, Excel, MP3/M4A audio or text file of 20 MB or less.' } });
    if (!file || !Buffer.isBuffer(file.buffer) || file.size < 1 || file.size > courseFileMaxBytes) throw invalid;
    const name = safeFileName(Buffer.from(file.originalname, 'latin1').toString('utf8'));
    const mimeType = detectCourseFileType(name, file.buffer);
    if (!mimeType) throw invalid;
    const key = randomUUID();
    await mkdir(courseFilesDirectory(), { recursive: true });
    await writeFile(join(courseFilesDirectory(), key), file.buffer, { flag: 'wx' });
    try {
      await this.db.pool.query(
        'INSERT INTO course_unit_files (unit_id, original_name, mime_type, size_bytes, storage_key) VALUES ($1, $2, $3, $4, $5)',
        [unitId, name, mimeType, file.size, key],
      );
    } catch (error) {
      await rm(join(courseFilesDirectory(), key), { force: true });
      throw error;
    }
    return this.detail(teacherUserId, classId);
  }

  async deleteFile(teacherUserId: string, fileId: string): Promise<TeacherClassDetailResponse> {
    const result = await this.db.pool.query<{ unit_id: string; storage_key: string }>('SELECT unit_id, storage_key FROM course_unit_files WHERE id = $1', [fileId]);
    const file = result.rows[0];
    if (!file) throw new NotFoundException({ error: { code: 'FILE_NOT_FOUND', message: 'File not found.' } });
    const classId = await this.ownedUnit(teacherUserId, file.unit_id);
    await this.db.pool.query('DELETE FROM course_unit_files WHERE id = $1', [fileId]);
    await rm(join(courseFilesDirectory(), file.storage_key), { force: true });
    return this.detail(teacherUserId, classId);
  }

  /** Streams a course file to the class teacher, or to a current member once its unit is unlocked. */
  async downloadFile(account: Account, fileId: string) {
    const result = await this.db.pool.query<{ storage_key: string; original_name: string; mime_type: string; class_id: string; unit_id: string; is_teacher: boolean }>(
      `SELECT course_unit_files.storage_key, course_unit_files.original_name, course_unit_files.mime_type, course_units.class_id,
              course_units.id AS unit_id, EXISTS (SELECT 1 FROM teacher_access WHERE teacher_access.teacher_id = classes.teacher_id AND teacher_access.user_id = $2) AS is_teacher
       FROM course_unit_files
       JOIN course_units ON course_units.id = course_unit_files.unit_id
       JOIN classes ON classes.id = course_units.class_id
       WHERE course_unit_files.id = $1`,
      [fileId, account.id],
    );
    const file = result.rows[0];
    const denied = new ForbiddenException({ error: { code: 'FILE_ACCESS_DENIED', message: 'This material is not available yet.' } });
    if (!file) throw new NotFoundException({ error: { code: 'FILE_NOT_FOUND', message: 'File not found.' } });
    if (!(account.role === 'teacher' && file.is_teacher)) {
      if (account.role !== 'student') throw denied;
      const member = await this.db.pool.query('SELECT 1 FROM class_members WHERE class_id = $1 AND student_id = $2 AND left_at IS NULL', [file.class_id, account.id]);
      if (!member.rowCount) throw denied;
      const unit = (await this.units(file.class_id, false)).find((candidate) => candidate.id === file.unit_id);
      if (!unit?.unlocked) throw denied;
    }
    return { name: file.original_name, mimeType: file.mime_type, content: await readFile(join(courseFilesDirectory(), file.storage_key)) };
  }

  // ---------- student view ----------

  async studentCourse(studentId: string, requestedId?: string): Promise<StudentCourseResponse> {
    const membership = await this.db.pool.query<{ id: string; name: string }>(
      `SELECT classes.id, classes.name FROM class_members JOIN classes ON classes.id = class_members.class_id
       WHERE class_members.student_id = $1 AND class_members.left_at IS NULL ORDER BY class_members.joined_at, classes.id`, [studentId],
    );
    const classes = membership.rows;
    if (requestedId && !classes.some((item) => item.id === requestedId)) throw notFound();
    const classId = requestedId ?? classes[0]?.id;
    if (!classId) return { classes, class: null, units: [] };
    const [summary, units] = await Promise.all([this.summary(await this.classRow(classId)), this.units(classId, false)]);
    const support = summary.track === 'support' ? (await this.credits.balances(studentId)).find((balance) => balance.schoolStage === summary.schoolStage && !balance.service) : undefined;
    // The meeting link reaches students only through a lesson, once its join window is open.
    return { classes, class: { ...summary, meetingUrl: null }, units,
      ...(summary.track === 'support' ? { supportProgress: { completed: support?.sessionsCompleted ?? 0, total: support?.sessionsTotal ?? 0 } } : {}) };
  }
}
