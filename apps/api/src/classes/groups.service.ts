import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AvailabilitySlot, ClassFormat, ClassRequestView, OpenGroup, OpenGroupsResponse, SchoolStage, StudentTrack, WaitingStudent } from '@yassmine/shared';
import { Database } from '../db/database';
import { ClassMessagesService, classPriceSql } from './class-messages.service';
import { ClassesService } from './classes.service';
import { availabilitySql, studentName } from './student-sql';

type GroupRow = {
  id: string; name: string; track: StudentTrack; service_name: string | null; level: OpenGroup['level']; school_stage: OpenGroup['schoolStage'];
  slots: OpenGroup['slots']; starts_on: string; ends_on: string; sessions_left: number; next_session: Date | null; price: number | null;
  capacity: number; members: number; request_status: 'pending' | 'accepted' | 'declined' | 'cancelled' | null;
};

const requestGone = () => new ConflictException({ error: { code: 'REQUEST_NOT_PENDING', message: 'This request is no longer waiting for an answer.' } });

/** Groups a student can ask to join, their requests, and the times when they are free. */
@Injectable()
export class GroupsService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ClassesService) private readonly classes: ClassesService,
    @Inject(ClassMessagesService) private readonly messages: ClassMessagesService,
  ) {}

  /**
   * Open groups for the student's school level, or for a service they want, when they have no
   * class for it yet. A full group is only shown to a student who already asked to join it.
   * Other students are never named.
   */
  private async groups(studentId: string): Promise<OpenGroup[]> {
    const result = await this.db.pool.query<GroupRow>(
      `SELECT * FROM (
         SELECT classes.id, classes.name, classes.track::text AS track, services.name AS service_name, classes.level, classes.school_stage::text AS school_stage,
                classes.starts_on::text AS starts_on, classes.ends_on::text AS ends_on, classes.capacity, ${classPriceSql} AS price,
                (SELECT json_agg(json_build_object('weekday', weekday, 'startTime', to_char(start_time, 'HH24:MI'), 'durationMinutes', duration_minutes) ORDER BY weekday, start_time)
                   FROM class_schedule_slots WHERE class_id = classes.id) AS slots,
                (SELECT count(*)::int FROM lessons WHERE class_id = classes.id AND status = 'scheduled' AND starts_at > now()) AS sessions_left,
                (SELECT min(starts_at) FROM lessons WHERE class_id = classes.id AND status = 'scheduled' AND starts_at > now()) AS next_session,
                (SELECT count(*)::int FROM class_members WHERE class_id = classes.id AND left_at IS NULL) AS members,
                (SELECT status FROM class_requests WHERE class_id = classes.id AND student_id = users.id ORDER BY created_at DESC LIMIT 1) AS request_status
         FROM users JOIN classes ON classes.track = users.track LEFT JOIN services ON services.id = classes.service_id
         WHERE users.id = $1 AND classes.archived_at IS NULL AND classes.open_to_requests AND classes.format = 'group'
           AND ((classes.track = 'support' AND classes.school_stage = users.school_stage)
             OR (classes.track = 'training' AND users.preferred_format = 'group'
                 AND EXISTS (SELECT 1 FROM student_services WHERE student_id = users.id AND service_id = classes.service_id)))
           AND NOT EXISTS (
             SELECT 1 FROM class_members JOIN classes own ON own.id = class_members.class_id
             WHERE class_members.student_id = users.id AND class_members.left_at IS NULL
               AND own.track = classes.track AND own.service_id IS NOT DISTINCT FROM classes.service_id)
       ) AS open_groups
       WHERE sessions_left > 0 AND (members < capacity OR request_status = 'pending')
       ORDER BY next_session, name`, [studentId],
    );
    return result.rows.map((row) => ({
      id: row.id, name: row.name, track: row.track, serviceName: row.service_name, level: row.level, schoolStage: row.school_stage,
      slots: row.slots ?? [], startsOn: row.starts_on, endsOn: row.ends_on, sessionsLeft: row.sessions_left, nextSessionAt: row.next_session!.toISOString(),
      priceMillimes: row.price, capacity: row.capacity, placesLeft: Math.max(0, row.capacity - row.members),
      request: row.request_status === 'pending' || row.request_status === 'declined' ? row.request_status : null,
    }));
  }

  async openGroups(studentId: string): Promise<OpenGroupsResponse> {
    const [student, groups] = await Promise.all([
      this.db.pool.query<{ track: StudentTrack | null; preferred_format: ClassFormat | null; level: OpenGroupsResponse['estimatedLevel']; availability: AvailabilitySlot[]; time_zone: string | null }>(
        `SELECT users.track::text AS track, users.preferred_format::text AS preferred_format, level_assessments.estimated_level AS level, ${availabilitySql} AS availability,
                (SELECT time_zone FROM teacher_profiles WHERE is_default LIMIT 1) AS time_zone
         FROM users LEFT JOIN level_assessments ON level_assessments.user_id = users.id WHERE users.id = $1`, [studentId],
      ),
      this.groups(studentId),
    ]);
    const row = student.rows[0];
    return {
      timeZone: row?.time_zone ?? 'Africa/Tunis', track: row?.track ?? null, preferredFormat: row?.preferred_format ?? null,
      estimatedLevel: row?.level ?? null, availability: row?.availability ?? [], groups,
    };
  }

  async request(studentId: string, classId: string, message: string | null): Promise<OpenGroupsResponse> {
    const group = (await this.groups(studentId)).find((candidate) => candidate.id === classId);
    if (!group) throw new NotFoundException({ error: { code: 'GROUP_NOT_AVAILABLE', message: 'This group is not available any more. Choose another one.' } });
    if (group.request === 'declined') throw new ConflictException({ error: { code: 'REQUEST_DECLINED', message: 'The teacher already answered a request for this group. Choose another one.' } });
    const created = await this.db.pool.query(
      `INSERT INTO class_requests (class_id, student_id, requested_by, message) VALUES ($1, $2, $3, $4)
       ON CONFLICT (class_id, student_id) WHERE status = 'pending' DO NOTHING`, [classId, studentId, studentId, message],
    );
    // One email per student and group, even when they withdraw and ask again.
    const asked = await this.db.pool.query<{ total: number }>('SELECT count(*)::int AS total FROM class_requests WHERE class_id = $1 AND student_id = $2', [classId, studentId]);
    if (created.rowCount && asked.rows[0]?.total === 1) await this.messages.requested(classId, studentId, message);
    return this.openGroups(studentId);
  }

  async withdraw(studentId: string, classId: string): Promise<OpenGroupsResponse> {
    await this.db.pool.query("UPDATE class_requests SET status = 'cancelled', resolved_at = now() WHERE class_id = $1 AND student_id = $2 AND status = 'pending'", [classId, studentId]);
    return this.openGroups(studentId);
  }

  async setAvailability(studentId: string, slots: AvailabilitySlot[]): Promise<OpenGroupsResponse> {
    await this.db.transaction(async (client) => {
      // Two saves at once must not mix their times.
      await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [studentId]);
      await client.query('DELETE FROM student_availability WHERE student_id = $1', [studentId]);
      for (const slot of slots) await client.query('INSERT INTO student_availability (student_id, weekday, starts_at, ends_at) VALUES ($1, $2, $3, $4)', [studentId, slot.weekday, slot.startsAt, slot.endsAt]);
    });
    return this.openGroups(studentId);
  }

  // ---------- teacher ----------

  /** Students who want something they have no class for yet, newest first: one row per service. */
  async waiting(): Promise<WaitingStudent[]> {
    const result = await this.db.pool.query<{
      id: string; name: string; email: string; level: WaitingStudent['estimatedLevel']; availability: AvailabilitySlot[];
      service_id: string | null; service_name: string | null; format: ClassFormat; school_stage: SchoolStage | null; since: Date;
    }>(
      `SELECT users.id, ${studentName} AS name, users.email, level_assessments.estimated_level AS level, ${availabilitySql} AS availability,
              services.id AS service_id, services.name AS service_name, COALESCE(users.preferred_format::text, 'group') AS format,
              users.school_stage::text AS school_stage, COALESCE(student_services.created_at, users.onboarding_profile_completed_at, users.created_at) AS since
       FROM users LEFT JOIN level_assessments ON level_assessments.user_id = users.id
       LEFT JOIN student_services ON users.track = 'training' AND student_services.student_id = users.id
       LEFT JOIN services ON services.id = student_services.service_id
       WHERE users.role = 'student' AND (users.track = 'support' OR (services.id IS NOT NULL AND services.archived_at IS NULL))
         AND NOT EXISTS (
           SELECT 1 FROM class_members JOIN classes ON classes.id = class_members.class_id
           WHERE class_members.student_id = users.id AND class_members.left_at IS NULL AND classes.track = users.track
             AND classes.service_id IS NOT DISTINCT FROM services.id)
       ORDER BY since DESC, name, service_name`,
    );
    return result.rows.map((row) => ({
      id: row.id, name: row.name, email: row.email, estimatedLevel: row.level, availability: row.availability,
      service: row.service_id ? { id: row.service_id, name: row.service_name! } : null, format: row.format, schoolStage: row.school_stage, since: row.since.toISOString(),
    }));
  }

  async pending(teacherUserId: string): Promise<ClassRequestView[]> {
    const result = await this.db.pool.query<{
      id: string; class_id: string; class_name: string; service_name: string | null; capacity: number; members: number; student_id: string; student_name: string;
      email: string; level: ClassRequestView['student']['estimatedLevel']; goal: string | null; availability: AvailabilitySlot[]; message: string | null; created_at: Date;
      class_level: ClassRequestView['class']['level'];
    }>(
      `SELECT class_requests.id, classes.id AS class_id, classes.name AS class_name, classes.level AS class_level, services.name AS service_name, classes.capacity,
              (SELECT count(*)::int FROM class_members WHERE class_id = classes.id AND left_at IS NULL) AS members,
              users.id AS student_id, ${studentName} AS student_name, users.email, level_assessments.estimated_level AS level,
              users.learning_goal AS goal, ${availabilitySql} AS availability, class_requests.message, class_requests.created_at
       FROM class_requests JOIN classes ON classes.id = class_requests.class_id JOIN teacher_profiles ON teacher_profiles.id = classes.teacher_id
       JOIN users ON users.id = class_requests.student_id LEFT JOIN services ON services.id = classes.service_id
       LEFT JOIN level_assessments ON level_assessments.user_id = users.id
       WHERE teacher_profiles.id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1) AND class_requests.status = 'pending'
       ORDER BY class_requests.created_at, class_requests.id`, [teacherUserId],
    );
    return result.rows.map((row) => ({
      id: row.id, message: row.message, createdAt: row.created_at.toISOString(),
      class: { id: row.class_id, name: row.class_name, serviceName: row.service_name, level: row.class_level, placesLeft: Math.max(0, row.capacity - row.members) },
      student: { id: row.student_id, name: row.student_name, email: row.email, estimatedLevel: row.level, learningGoal: row.goal, availability: row.availability },
    }));
  }

  private async ownedRequest(teacherUserId: string, requestId: string) {
    const result = await this.db.pool.query<{ class_id: string; student_id: string; status: string }>(
      `SELECT class_requests.class_id, class_requests.student_id, class_requests.status
       FROM class_requests JOIN classes ON classes.id = class_requests.class_id JOIN teacher_profiles ON teacher_profiles.id = classes.teacher_id
       WHERE class_requests.id = $1 AND teacher_profiles.id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $2)`, [requestId, teacherUserId],
    );
    const request = result.rows[0];
    if (!request) throw new NotFoundException({ error: { code: 'REQUEST_NOT_FOUND', message: 'Request not found.' } });
    if (request.status !== 'pending') throw requestGone();
    return request;
  }

  async accept(teacherUserId: string, requestId: string) {
    const request = await this.ownedRequest(teacherUserId, requestId);
    await this.db.transaction(async (client) => {
      // Joining the class also accepts its pending request; if the student just withdrew it, nothing is kept.
      await this.classes.insertMember(client, request.class_id, request.student_id);
      const current = await client.query<{ status: string }>('SELECT status FROM class_requests WHERE id = $1', [requestId]);
      if (current.rows[0]?.status !== 'accepted') throw requestGone();
    });
    await this.messages.added(request.class_id, [request.student_id]);
    return this.pending(teacherUserId);
  }

  async decline(teacherUserId: string, requestId: string) {
    const request = await this.ownedRequest(teacherUserId, requestId);
    const declined = await this.db.pool.query("UPDATE class_requests SET status = 'declined', resolved_at = now() WHERE id = $1 AND status = 'pending'", [requestId]);
    if (!declined.rowCount) throw requestGone();
    await this.messages.declined(request.class_id, request.student_id);
    return this.pending(teacherUserId);
  }
}
