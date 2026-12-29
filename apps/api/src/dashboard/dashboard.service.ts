import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { lessonJoinWindow, type LessonKind, type LessonStatus, type StudentDashboardLesson, StudentDashboardProfile, StudentDashboardResponse, StudentProfileInput, TeacherDashboardResponse, TeacherLessonOverview, TeacherLessonsResponse, TeacherStudentDetailResponse, TeacherStudentOverview, TeacherUpcomingLessonsResponse, StudentLessonListResponse, TeacherStudentListResponse, lessonListQuerySchema, teacherStudentListQuerySchema } from '@yassmine/shared';
import { SqlFilter, pageWindow } from '../common/list-query';
import { Database } from '../db/database';
import { availabilitySql } from '../classes/student-sql';
import { avatarDirectory, avatarPublicPrefix } from './avatar-storage';
import { LESSON_CONTEXT_JOINS, LESSON_GOAL, LESSON_LEVEL, addLessonListConditions, lacksCredit, lessonAudienceIncludes } from '../lesson/lesson.queries';
import { JitsiTokenService } from '../meeting/jitsi-token.service';

type LessonListQueryParsed = ReturnType<typeof lessonListQuerySchema.parse>;
type StudentListQueryParsed = ReturnType<typeof teacherStudentListQuerySchema.parse>;
type StudentAccount = { id: string; email: string };
type ProfileRow = StudentDashboardProfile;
type LessonRow = {
  id: string;
  starts_at: Date;
  ends_at: Date;
  level: StudentDashboardLesson['level'];
  goal: string;
  waits_for_teacher: boolean | null;
  status: LessonStatus;
  kind: LessonKind;
  class_name: string | null;
  time_zone: string;
  cancellation_notice_hours: number;
  video_url: string | null;
  announced_at: Date | null;
  charged: boolean | null;
  without_credit: boolean;
};

const profileColumns = `email, display_name AS "displayName", avatar_path AS "avatarPath", time_zone AS "timeZone", locale, learning_goal AS "learningGoal",
  COALESCE(date_of_birth > current_date - interval '18 years', FALSE) AS minor, parent_name AS "parentName", parent_phone AS "parentPhone"`;

type UploadedAvatar = { buffer: Buffer; size: number; mimetype: string };
type AvatarFormat = { extension: 'jpg' | 'png' | 'webp'; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' };
const avatarMaxBytes = 2 * 1024 * 1024;

function avatarFormat(buffer: Buffer): AvatarFormat | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { extension: 'jpg', mimeType: 'image/jpeg' };
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { extension: 'png', mimeType: 'image/png' };
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return { extension: 'webp', mimeType: 'image/webp' };
  return null;
}

@Injectable()
export class DashboardService {
  constructor(@Inject(Database) private readonly db: Database, @Inject(JitsiTokenService) private readonly jitsiTokens: JitsiTokenService) {}

  async profile(account: StudentAccount): Promise<StudentDashboardProfile> {
    const result = await this.db.pool.query<ProfileRow>(
      `SELECT ${profileColumns}
       FROM users WHERE id = $1`,
      [account.id],
    );
    return result.rows[0] ?? { email: account.email, displayName: null, avatarPath: null, timeZone: 'UTC', locale: 'en', learningGoal: null, minor: false, parentName: null, parentPhone: null };
  }

  /** A student's next 12 upcoming, or the last 12 past sessions. */
  async lessons(studentId: string, relation: 'upcoming' | 'past'): Promise<StudentDashboardLesson[]> {
    const filter = new SqlFilter();
    filter.where(lessonAudienceIncludes(filter.param(studentId)));
    // Upcoming: still scheduled. Past: ended and not cancelled (recorded or awaiting the teacher).
    filter.where(relation === 'upcoming' ? "lessons.status = 'scheduled' AND lessons.ends_at > now()" : "lessons.status <> 'cancelled' AND lessons.ends_at <= now()");
    return this.studentLessonRows(studentId, filter, relation, 'LIMIT 12');
  }

  /** A student's sessions with search, filters and pagination . */
  async studentLessonPage(studentId: string, query: LessonListQueryParsed): Promise<StudentLessonListResponse> {
    const filter = new SqlFilter();
    filter.where(lessonAudienceIncludes(filter.param(studentId)));
    addLessonListConditions(filter, query, { searchPeople: false });
    const classesFilter = new SqlFilter();
    classesFilter.where(lessonAudienceIncludes(classesFilter.param(studentId)));
    const [lessons, count, classes] = await Promise.all([
      this.studentLessonRows(studentId, filter, query.relation, pageWindow(query)),
      this.db.pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM lessons ${LESSON_CONTEXT_JOINS} WHERE ${filter.sql}`, filter.params),
      this.db.pool.query<{ id: string; name: string }>(
        `SELECT DISTINCT lesson_class.id, lesson_class.name FROM lessons ${LESSON_CONTEXT_JOINS} WHERE ${classesFilter.sql} AND lesson_class.id IS NOT NULL ORDER BY lesson_class.name`, classesFilter.params),
    ]);
    return { lessons, total: count.rows[0]?.total ?? 0, page: query.page, pageSize: query.pageSize, classes: classes.rows };
  }

  private async studentLessonRows(studentId: string, filter: SqlFilter, relation: 'upcoming' | 'past', window: string): Promise<StudentDashboardLesson[]> {
    const direction = relation === 'upcoming' ? 'ASC' : 'DESC';
    const profile = await this.db.pool.query<{ name: string }>(
      "SELECT COALESCE(display_name, NULLIF(trim(first_name || ' ' || last_name), ''), 'Student') AS name FROM users WHERE id = $1", [studentId],
    );
    const displayName = profile.rows[0]?.name ?? 'Student';
    const result = await this.db.pool.query<LessonRow>(
      `SELECT lessons.id, lessons.starts_at, lessons.ends_at, lessons.status::text AS status, lessons.kind::text AS kind,
              ${LESSON_LEVEL} AS level, ${LESSON_GOAL} AS goal, COALESCE(lessons.video_url, lesson_class.meeting_url) AS video_url, lesson_class.name AS class_name,
              teacher_profiles.time_zone, teacher_profiles.cancellation_notice_hours, attendance.announced_at, attendance.charged, ${lacksCredit(`$${filter.params.length + 1}::uuid`)} AS without_credit,
              FALSE AS waits_for_teacher
       FROM lessons
       JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id
       ${LESSON_CONTEXT_JOINS}
       LEFT JOIN lesson_attendance attendance ON attendance.lesson_id = lessons.id AND attendance.student_id = $${filter.params.length + 1}::uuid
       WHERE ${filter.sql}
       ORDER BY lessons.starts_at ${direction}, lessons.id
       ${window}`,
      [...filter.params, studentId],
    );
    return result.rows.map((lesson) => {
      const cancellationDeadline = new Date(lesson.starts_at.getTime() - lesson.cancellation_notice_hours * 60 * 60 * 1000);
      const upcoming = lesson.status === 'scheduled' && lesson.ends_at.getTime() > Date.now();
      return {
        id: lesson.id,
        startsAt: lesson.starts_at.toISOString(),
        endsAt: lesson.ends_at.toISOString(),
        level: lesson.level,
        goal: lesson.goal,
        teacherTimeZone: lesson.time_zone,
        status: lesson.status,
        kind: lesson.kind,
        className: lesson.class_name,
        absence: lesson.class_name ? {
          announcedAt: lesson.announced_at?.toISOString() ?? null,
          counted: lesson.charged ?? (lesson.announced_at ?? new Date()) > cancellationDeadline,
          freeUntil: cancellationDeadline.toISOString(),
          canChange: lesson.status === 'scheduled' && lesson.starts_at.getTime() > Date.now(),
        } : null,
        // The link is only sent from 5 minutes before the start until the end of the lesson.
        paymentRequired: upcoming && lesson.without_credit,
        videoUrl: lesson.status === 'scheduled' && !lesson.without_credit && lessonJoinWindow(lesson.starts_at, lesson.ends_at).open && lesson.video_url
          ? this.jitsiTokens.withDisplayName(lesson.video_url, displayName) : null,
        joinOpensAt: lessonJoinWindow(lesson.starts_at, lesson.ends_at).opensAt.toISOString(),
        waitsForTeacher: lesson.status === 'scheduled' && lesson.waits_for_teacher === true,
        ...(relation === 'upcoming' && upcoming ? {
          cancellationDeadline: cancellationDeadline.toISOString(),
          // Class sessions are cancelled by the teacher only.
          canCancel: !lesson.class_name && cancellationDeadline.getTime() >= Date.now(),
        } : {}),
      };
    });
  }

  async studentDashboard(account: StudentAccount): Promise<StudentDashboardResponse> {
    const [profile, upcomingLessons, pastLessons, homework, vocabulary, notifications, latestNote, credits, tour] = await Promise.all([
      this.profile(account),
      this.lessons(account.id, 'upcoming'),
      this.lessons(account.id, 'past'),
      this.db.pool.query<{ count: string }>('SELECT count(*)::text AS count FROM lesson_homework WHERE student_id = $1 AND completed_at IS NULL', [account.id]),
      this.db.pool.query<{ count: string }>('SELECT count(*)::text AS count FROM lesson_vocabulary WHERE student_id = $1 AND reviewed_at IS NULL', [account.id]),
      this.db.pool.query<{ count: string }>('SELECT count(*)::text AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL', [account.id]).catch(() => ({ rows: [{ count: '0' }] })),
      this.db.pool.query<{ shared_notes: string }>(
        `SELECT shared_notes FROM lessons WHERE ${lessonAudienceIncludes('$1')} AND shared_notes IS NOT NULL AND status <> 'cancelled'
         ORDER BY starts_at DESC LIMIT 1`,
        [account.id],
      ),
      this.db.pool.query<{ total: number }>('SELECT COALESCE(sum(delta), 0)::int AS total FROM credit_entries WHERE student_id = $1', [account.id]),
      this.db.pool.query<{ seen: boolean }>('SELECT tour_seen_at IS NOT NULL AS seen FROM users WHERE id = $1', [account.id]),
    ]);
    return {
      profile,
      upcomingLessons,
      pastLessons,
      lessonCredits: credits.rows[0]?.total ?? 0,
      homeworkCount: Number(homework.rows[0]?.count ?? 0),
      vocabularyToReview: Number(vocabulary.rows[0]?.count ?? 0),
      latestLessonNote: latestNote.rows[0]?.shared_notes ?? null,
      unreadNotificationsCount: Number(notifications.rows[0]?.count ?? 0),
      tourSeen: tour.rows[0]?.seen ?? true,
    };
  }

  async markTourSeen(studentId: string) {
    await this.db.pool.query('UPDATE users SET tour_seen_at = COALESCE(tour_seen_at, now()) WHERE id = $1', [studentId]);
  }

  async updateStudentProfile(account: StudentAccount, input: StudentProfileInput): Promise<StudentDashboardProfile> {
    const result = await this.db.pool.query<ProfileRow>(
      `UPDATE users
       SET display_name = $2, time_zone = $3, locale = $4, learning_goal = $5, parent_name = $6, parent_phone = $7
       WHERE id = $1
       RETURNING ${profileColumns}`,
      [account.id, input.displayName, input.timeZone, input.locale, input.learningGoal, input.parentName ?? null, input.parentPhone ?? null],
    );
    return result.rows[0] ?? await this.profile(account);
  }

  async uploadAvatar(account: StudentAccount, file: UploadedAvatar | undefined): Promise<StudentDashboardProfile> {
    if (!file || !Buffer.isBuffer(file.buffer) || file.size < 1 || file.size > avatarMaxBytes) {
      throw new BadRequestException({ error: { code: 'INVALID_AVATAR', message: 'Choose a JPEG, PNG or WebP image smaller than 2 MB.' } });
    }
    const format = avatarFormat(file.buffer);
    if (!format) {
      throw new BadRequestException({ error: { code: 'INVALID_AVATAR', message: 'Choose a JPEG, PNG or WebP image smaller than 2 MB.' } });
    }

    const directory = avatarDirectory();
    const filename = `${randomUUID()}.${format.extension}`;
    const avatarPath = `${avatarPublicPrefix}/${filename}`;
    const destination = join(directory, filename);
    await mkdir(directory, { recursive: true });
    await writeFile(destination, file.buffer, { flag: 'wx' });

    let changed: { profile: ProfileRow | undefined; previousPath: string | null | undefined };
    try {
      changed = await this.db.transaction(async (client) => {
        const previous = await client.query<{ avatar_path: string | null }>('SELECT avatar_path FROM users WHERE id = $1 FOR UPDATE', [account.id]);
        const result = await client.query<ProfileRow>(
          `UPDATE users SET avatar_path = $2 WHERE id = $1
           RETURNING ${profileColumns}`,
          [account.id, avatarPath],
        );
        return { profile: result.rows[0], previousPath: previous.rows[0]?.avatar_path };
      });
    } catch (error) {
      await rm(destination, { force: true });
      throw error;
    }
    if (!changed.profile) {
      await rm(destination, { force: true });
      throw new Error('Profile not found after avatar upload.');
    }
    if (changed.previousPath) {
      try { await rm(join(directory, basename(changed.previousPath)), { force: true }); } catch { /* The new avatar remains valid if stale-file cleanup fails. */ }
    }
    return changed.profile;
  }

  private async teacherProfileId(teacherUserId: string) {
    const result = await this.db.pool.query<{ id: string; display_name: string; time_zone: string }>(
      // Someone who shares the space is greeted by their own name.
      `SELECT id, COALESCE((SELECT users.display_name FROM teacher_members JOIN users ON users.id = teacher_members.user_id WHERE teacher_members.user_id = $1), display_name) AS display_name, time_zone
       FROM teacher_profiles WHERE id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1)`,
      [teacherUserId],
    );
    return result.rows[0] ?? null;
  }

  async teacherStudents(teacherUserId: string): Promise<TeacherStudentOverview[]> {
    const filter = new SqlFilter();
    filter.param(teacherUserId);
    return this.teacherStudentRows(filter, '');
  }

  /** The teacher's students with search, filters and pagination. */
  async teacherStudentPage(teacherUserId: string, query: StudentListQueryParsed): Promise<TeacherStudentListResponse> {
    const filter = new SqlFilter();
    filter.param(teacherUserId);
    if (query.q) {
      const pattern = filter.contains(query.q);
      filter.where(`(concat_ws(' ', users.display_name, users.first_name, users.last_name, users.email, users.learning_goal) ILIKE ${pattern} OR active_classes.names ILIKE ${pattern})`);
    }
    if (query.track !== 'all') filter.where(`users.track = ${filter.param(query.track)}::student_track`);
    if (query.schoolStage !== 'all') filter.where(`users.school_stage = ${filter.param(query.schoolStage)}::school_stage`);
    if (query.assessment === 'done') filter.where('level_assessments.completed_at IS NOT NULL');
    if (query.assessment === 'pending') filter.where('level_assessments.completed_at IS NULL');
    if (query.serviceId) filter.where(`EXISTS (SELECT 1 FROM student_services WHERE student_services.student_id = users.id AND student_services.service_id = ${filter.param(query.serviceId)}::uuid)`);
    if (query.membership !== 'all') {
      // With a service, "in a class" means a class for that service.
      const inClass = query.serviceId
        ? `COALESCE(${filter.param(query.serviceId)}::uuid = ANY(active_classes.service_ids), FALSE)`
        : 'active_classes.list IS NOT NULL';
      filter.where(query.membership === 'in_class' ? inClass : `NOT (${inClass})`);
    }
    const [students, count] = await Promise.all([
      this.teacherStudentRows(filter, pageWindow(query)),
      this.db.pool.query<{ total: number }>(`SELECT count(*)::int AS total ${this.teacherStudentsFrom(filter)}`, filter.params),
    ]);
    return { students, total: count.rows[0]?.total ?? 0, page: query.page, pageSize: query.pageSize };
  }

  /** FROM and WHERE of the teacher's students ($1 = teacher user id): everyone who chose a track, waiting or in a class. */
  private teacherStudentsFrom(filter: SqlFilter) {
    return `FROM users
       LEFT JOIN level_assessments ON level_assessments.user_id = users.id
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object('id', classes.id, 'name', classes.name, 'serviceId', classes.service_id) ORDER BY class_members.joined_at, classes.id) AS list,
                string_agg(classes.name, ' ') AS names, array_agg(classes.service_id) AS service_ids
         FROM class_members
         JOIN classes ON classes.id = class_members.class_id
         JOIN teacher_profiles ON teacher_profiles.id = classes.teacher_id
         WHERE class_members.student_id = users.id AND class_members.left_at IS NULL AND teacher_profiles.id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1)
       ) active_classes ON TRUE
       WHERE users.role = 'student'
         AND (users.track IS NOT NULL OR EXISTS (
           SELECT 1 FROM lessons
           JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id
           WHERE lessons.student_id = users.id AND teacher_profiles.id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1)
         ) OR EXISTS (
           SELECT 1 FROM class_members
           JOIN classes ON classes.id = class_members.class_id
           JOIN teacher_profiles ON teacher_profiles.id = classes.teacher_id
           WHERE class_members.student_id = users.id AND teacher_profiles.id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1)
         ))
         AND ${filter.sql}`;
  }

  private async teacherStudentRows(filter: SqlFilter, window: string): Promise<TeacherStudentOverview[]> {
    const result = await this.db.pool.query<{
      id: string; first_name: string | null; last_name: string | null; display_name: string | null; email: string; avatar_path: string | null;
      learning_goal: string | null; parent_name: string | null; parent_phone: string | null; estimated_level: TeacherStudentOverview['estimatedLevel']; assessment_score: number | null;
      focus_areas: TeacherStudentOverview['focusAreas'] | null; additional_needs: string | null; completed_at: Date | null; next_lesson_at: Date | null;
      track: TeacherStudentOverview['track']; school_stage: TeacherStudentOverview['schoolStage']; classes: TeacherStudentOverview['classes'];
      preferred_format: TeacherStudentOverview['preferredFormat']; services: TeacherStudentOverview['services']; availability: TeacherStudentOverview['availability'];
    }>(
      `SELECT users.id, users.first_name, users.last_name, users.display_name, users.email, users.avatar_path, users.learning_goal, users.parent_name, users.parent_phone,
              users.track::text AS track, users.school_stage::text AS school_stage, COALESCE(active_classes.list, '[]'::json) AS classes,
              users.preferred_format::text AS preferred_format,
              COALESCE((SELECT json_agg(json_build_object('id', services.id, 'name', services.name) ORDER BY services.created_at, services.name)
                 FROM student_services JOIN services ON services.id = student_services.service_id WHERE student_services.student_id = users.id), '[]'::json) AS services,
              ${availabilitySql} AS availability,
              level_assessments.estimated_level, level_assessments.score AS assessment_score, level_assessments.focus_areas,
              level_assessments.additional_needs, level_assessments.completed_at,
              (SELECT lessons.starts_at FROM lessons WHERE ${lessonAudienceIncludes('users.id')}
                 AND lessons.status = 'scheduled' AND lessons.starts_at > now()
                 AND lessons.teacher_id = (SELECT id FROM teacher_profiles WHERE id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1))
                 ORDER BY lessons.starts_at LIMIT 1) AS next_lesson_at
       ${this.teacherStudentsFrom(filter)}
       ORDER BY level_assessments.completed_at DESC NULLS LAST, users.created_at DESC, users.id
       ${window}`,
      filter.params,
    );
    return result.rows.map((student) => ({
      id: student.id,
      firstName: student.first_name,
      lastName: student.last_name,
      displayName: student.display_name,
      email: student.email,
      avatarPath: student.avatar_path,
      learningGoal: student.learning_goal,
      parentName: student.parent_name,
      parentPhone: student.parent_phone,
      estimatedLevel: student.estimated_level,
      assessmentScore: student.assessment_score,
      focusAreas: student.focus_areas ?? [],
      additionalNeeds: student.additional_needs,
      assessmentCompletedAt: student.completed_at?.toISOString() ?? null,
      nextLessonAt: student.next_lesson_at?.toISOString() ?? null,
      track: student.track,
      schoolStage: student.school_stage,
      preferredFormat: student.preferred_format,
      services: student.services,
      availability: student.availability,
      classes: student.classes,
    }));
  }

  /** The overviews of the given lessons, in start order. */
  private teacherLessonsByIds(teacherId: string, ids: string[]) {
    return this.teacherLessons(teacherId, 'ids', undefined, ids);
  }

  private async teacherLessons(teacherId: string, relation: 'upcoming' | 'past' | 'next' | 'ids', studentId?: string, ids?: string[]): Promise<TeacherLessonOverview[]> {
    const filter = relation === 'ids'
      ? 'lessons.id = ANY($3::uuid[])'
      : relation === 'upcoming'
      ? "lessons.status = 'scheduled' AND lessons.starts_at > now()"
      : relation === 'next'
        // Not finished yet: a session in progress can still be started.
        ? "lessons.status = 'scheduled' AND lessons.ends_at > now()"
        : "lessons.status <> 'cancelled' AND lessons.starts_at <= now()";
    const direction = relation === 'past' ? 'DESC' : 'ASC';
    const limit = relation === 'next' ? 1 : relation === 'ids' ? 50 : 20;
    const result = await this.db.pool.query<{
      id: string; starts_at: Date; ends_at: Date; student_id: string | null; student_name: string | null; student_email: string | null;
      estimated_level: TeacherLessonOverview['estimatedLevel']; goal: string; status: LessonStatus; kind: LessonKind;
      class_id: string | null; class_name: string | null;
    }>(
      `SELECT lessons.id, lessons.starts_at, lessons.ends_at, lesson_student.id AS student_id,
              lesson_student.display_name AS student_name, lesson_student.email AS student_email,
              lesson_assessment.estimated_level, ${LESSON_GOAL} AS goal, lessons.status::text AS status, lessons.kind::text AS kind,
              lesson_class.id AS class_id, lesson_class.name AS class_name
       FROM lessons
       ${LESSON_CONTEXT_JOINS}
       WHERE lessons.teacher_id = $1 AND (lessons.student_id IS NOT NULL OR lessons.class_id IS NOT NULL) AND ${filter}
         AND ($2::uuid IS NULL OR ${lessonAudienceIncludes('$2')})
       ORDER BY lessons.starts_at ${direction}
       LIMIT ${limit}`,
      relation === 'ids' ? [teacherId, null, ids] : [teacherId, studentId ?? null],
    );
    return result.rows.map((lesson) => ({
      id: lesson.id,
      startsAt: lesson.starts_at.toISOString(),
      endsAt: lesson.ends_at.toISOString(),
      studentId: lesson.student_id,
      studentName: lesson.class_name ?? lesson.student_name ?? lesson.student_email ?? 'Student',
      studentEmail: lesson.student_email,
      classId: lesson.class_id,
      estimatedLevel: lesson.estimated_level,
      goal: lesson.goal,
      status: lesson.status,
      kind: lesson.kind,
    }));
  }

  /**
   * One page of the teacher's sessions with search and filters (overview, lessons page,
   * a student's page). The search also matches students and class members.
   */
  async teacherLessonPage(teacherUserId: string, query: LessonListQueryParsed): Promise<TeacherUpcomingLessonsResponse | null> {
    const profile = await this.teacherProfileId(teacherUserId);
    if (!profile) return null;
    const filter = new SqlFilter();
    filter.where(`lessons.teacher_id = ${filter.param(profile.id)}`).where('(lessons.student_id IS NOT NULL OR lessons.class_id IS NOT NULL)');
    if (query.studentId) filter.where(lessonAudienceIncludes(`${filter.param(query.studentId)}::uuid`));
    addLessonListConditions(filter, query, { searchPeople: true });
    const direction = query.relation === 'upcoming' ? 'ASC' : 'DESC';
    const [rows, count, classes] = await Promise.all([
      this.db.pool.query<{ id: string }>(
        `SELECT lessons.id FROM lessons ${LESSON_CONTEXT_JOINS} WHERE ${filter.sql} ORDER BY lessons.starts_at ${direction}, lessons.id ${pageWindow(query)}`, filter.params),
      this.db.pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM lessons ${LESSON_CONTEXT_JOINS} WHERE ${filter.sql}`, filter.params),
      this.db.pool.query<{ id: string; name: string }>('SELECT id, name FROM classes WHERE teacher_id = $1 ORDER BY archived_at IS NOT NULL, name', [profile.id]),
    ]);
    const ids = rows.rows.map((row) => row.id);
    const found = ids.length ? await this.teacherLessonsByIds(profile.id, ids) : [];
    const lessons = ids.map((id) => found.find((lesson) => lesson.id === id)).filter((lesson): lesson is TeacherLessonOverview => Boolean(lesson));
    return { lessons, total: count.rows[0]?.total ?? 0, page: query.page, pageSize: query.pageSize, classes: classes.rows };
  }

  async teacherDashboard(teacherUserId: string): Promise<TeacherDashboardResponse | null> {
    const profile = await this.teacherProfileId(teacherUserId);
    if (!profile) return null;
    const [students, upcomingLessons, [nextLesson], upcomingCount, pendingRequests, unread, pendingPayments] = await Promise.all([
      this.teacherStudents(teacherUserId),
      this.teacherLessons(profile.id, 'upcoming'),
      this.teacherLessons(profile.id, 'next'),
      this.db.pool.query<{ total: number }>(
        "SELECT count(*)::int AS total FROM lessons WHERE teacher_id = $1 AND status = 'scheduled' AND ends_at > now() AND (student_id IS NOT NULL OR class_id IS NOT NULL)",
        [profile.id],
      ),
      this.db.pool.query<{ total: number }>(
        "SELECT count(*)::int AS total FROM class_requests JOIN classes ON classes.id = class_requests.class_id WHERE classes.teacher_id = $1 AND class_requests.status = 'pending'",
        [profile.id],
      ),
      this.db.pool.query<{ total: number }>('SELECT count(*)::int AS total FROM notifications WHERE user_id = $1 AND read_at IS NULL', [teacherUserId]),
      this.db.pool.query<{ total: number }>("SELECT count(*)::int AS total FROM payments WHERE status = 'pending'"),
    ]);
    return {
      teacherName: profile.display_name,
      timeZone: profile.time_zone,
      activeStudents: students.filter((student) => student.classes.length || student.nextLessonAt).length,
      completedAssessments: students.filter((student) => student.assessmentCompletedAt !== null).length,
      upcomingLessons,
      upcomingCount: upcomingCount.rows[0]?.total ?? 0,
      nextLesson: nextLesson ?? null,
      pendingRequests: pendingRequests.rows[0]?.total ?? 0,
      pendingPayments: pendingPayments.rows[0]?.total ?? 0,
      unreadNotifications: unread.rows[0]?.total ?? 0,
      recentStudents: students.slice(0, 5),
    };
  }

  async teacherAllLessons(teacherUserId: string): Promise<TeacherLessonsResponse | null> {
    const profile = await this.teacherProfileId(teacherUserId);
    if (!profile) return null;
    const [upcomingLessons, pastLessons] = await Promise.all([
      this.teacherLessons(profile.id, 'upcoming'),
      this.teacherLessons(profile.id, 'past'),
    ]);
    return { upcomingLessons, pastLessons };
  }

  async teacherStudentDetail(teacherUserId: string, studentId: string): Promise<TeacherStudentDetailResponse | null> {
    const profile = await this.teacherProfileId(teacherUserId);
    if (!profile) return null;
    const student = (await this.teacherStudents(teacherUserId)).find((candidate) => candidate.id === studentId);
    if (!student) return null;
    const [upcomingLessons, pastLessons] = await Promise.all([
      this.teacherLessons(profile.id, 'upcoming', studentId),
      this.teacherLessons(profile.id, 'past', studentId),
    ]);
    return { student, upcomingLessons, pastLessons };
  }
}
