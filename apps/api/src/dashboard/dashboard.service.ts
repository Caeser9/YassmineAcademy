import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { lessonJoinWindow, type LessonKind, type LessonStatus, type StudentDashboardLesson, StudentDashboardProfile, StudentDashboardResponse, StudentProfileInput, TeacherDashboardResponse, TeacherLessonOverview, TeacherLessonsResponse, TeacherStudentDetailResponse, TeacherStudentOverview, TeacherUpcomingLessonsResponse, teacherUpcomingQuerySchema } from '@yassmine/shared';
import { Database } from '../db/database';
import { avatarDirectory, avatarPublicPrefix } from './avatar-storage';
import { LESSON_CONTEXT_JOINS, LESSON_GOAL, LESSON_LEVEL, lessonAudienceIncludes } from '../lesson/lesson.queries';

type TeacherUpcomingQueryParsed = ReturnType<typeof teacherUpcomingQuerySchema.parse>;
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
};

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
  constructor(@Inject(Database) private readonly db: Database) {}

  async profile(account: StudentAccount): Promise<StudentDashboardProfile> {
    const result = await this.db.pool.query<ProfileRow>(
      `SELECT email, display_name AS "displayName", avatar_path AS "avatarPath", time_zone AS "timeZone", locale, learning_goal AS "learningGoal"
       FROM users WHERE id = $1`,
      [account.id],
    );
    return result.rows[0] ?? { email: account.email, displayName: null, avatarPath: null, timeZone: 'UTC', locale: 'en', learningGoal: null };
  }

  async lessons(studentId: string, relation: 'upcoming' | 'past'): Promise<StudentDashboardLesson[]> {
    // Upcoming: still scheduled. Past: ended and not cancelled (recorded or awaiting the teacher).
    const filter = relation === 'upcoming'
      ? "lessons.status = 'scheduled' AND lessons.ends_at > now()"
      : "lessons.status <> 'cancelled' AND lessons.ends_at <= now()";
    const direction = relation === 'upcoming' ? 'ASC' : 'DESC';
    const result = await this.db.pool.query<LessonRow>(
      `SELECT lessons.id, lessons.starts_at, lessons.ends_at, lessons.status::text AS status, lessons.kind::text AS kind,
              ${LESSON_LEVEL} AS level, ${LESSON_GOAL} AS goal, COALESCE(lessons.video_url, lesson_class.meeting_url) AS video_url, lesson_class.name AS class_name,
              teacher_profiles.time_zone, teacher_profiles.cancellation_notice_hours,
              (COALESCE(lessons.video_url, lesson_class.meeting_url) IS NULL AND google_connections.creation_mode = 'manual') AS waits_for_teacher
       FROM lessons
       JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id
       LEFT JOIN google_connections ON google_connections.teacher_id = lessons.teacher_id
       ${LESSON_CONTEXT_JOINS}
       WHERE ${lessonAudienceIncludes('$1')} AND ${filter}
       ORDER BY lessons.starts_at ${direction}
       LIMIT 12`,
      [studentId],
    );
    return result.rows.map((lesson) => {
      const cancellationDeadline = new Date(lesson.starts_at.getTime() - lesson.cancellation_notice_hours * 60 * 60 * 1000);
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
        // The link is only sent from 5 minutes before the start until the end of the lesson.
        videoUrl: lesson.status === 'scheduled' && lessonJoinWindow(lesson.starts_at, lesson.ends_at).open ? lesson.video_url : null,
        joinOpensAt: lessonJoinWindow(lesson.starts_at, lesson.ends_at).opensAt.toISOString(),
        waitsForTeacher: lesson.status === 'scheduled' && lesson.waits_for_teacher === true,
        ...(relation === 'upcoming' ? {
          cancellationDeadline: cancellationDeadline.toISOString(),
          // Class sessions are cancelled by the teacher only.
          canCancel: !lesson.class_name && cancellationDeadline.getTime() >= Date.now(),
        } : {}),
      };
    });
  }

  async studentDashboard(account: StudentAccount): Promise<StudentDashboardResponse> {
    const [profile, upcomingLessons, pastLessons, homework, vocabulary, notifications, latestNote] = await Promise.all([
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
    ]);
    return {
      profile,
      upcomingLessons,
      pastLessons,
      lessonCredits: 0,
      homeworkCount: Number(homework.rows[0]?.count ?? 0),
      vocabularyToReview: Number(vocabulary.rows[0]?.count ?? 0),
      latestLessonNote: latestNote.rows[0]?.shared_notes ?? null,
      unreadNotificationsCount: Number(notifications.rows[0]?.count ?? 0),
    };
  }

  async updateStudentProfile(account: StudentAccount, input: StudentProfileInput): Promise<StudentDashboardProfile> {
    const result = await this.db.pool.query<ProfileRow>(
      `UPDATE users
       SET display_name = $2, time_zone = $3, locale = $4, learning_goal = $5
       WHERE id = $1
       RETURNING email, display_name AS "displayName", avatar_path AS "avatarPath", time_zone AS "timeZone", locale, learning_goal AS "learningGoal"`,
      [account.id, input.displayName, input.timeZone, input.locale, input.learningGoal],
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
           RETURNING email, display_name AS "displayName", avatar_path AS "avatarPath", time_zone AS "timeZone", locale, learning_goal AS "learningGoal"`,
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
      'SELECT id, display_name, time_zone FROM teacher_profiles WHERE user_id = $1',
      [teacherUserId],
    );
    return result.rows[0] ?? null;
  }

  async teacherStudents(teacherUserId: string): Promise<TeacherStudentOverview[]> {
    const result = await this.db.pool.query<{
      id: string; first_name: string | null; last_name: string | null; display_name: string | null; email: string; avatar_path: string | null;
      learning_goal: string | null; estimated_level: TeacherStudentOverview['estimatedLevel']; assessment_score: number | null;
      focus_areas: TeacherStudentOverview['focusAreas'] | null; additional_needs: string | null; completed_at: Date | null; next_lesson_at: Date | null;
    }>(
      `SELECT users.id, users.first_name, users.last_name, users.display_name, users.email, users.avatar_path, users.learning_goal,
              level_assessments.estimated_level, level_assessments.score AS assessment_score, level_assessments.focus_areas,
              level_assessments.additional_needs, level_assessments.completed_at,
              (SELECT lessons.starts_at FROM lessons WHERE ${lessonAudienceIncludes('users.id')}
                 AND lessons.status = 'scheduled' AND lessons.starts_at > now()
                 AND lessons.teacher_id = (SELECT id FROM teacher_profiles WHERE user_id = $1)
                 ORDER BY lessons.starts_at LIMIT 1) AS next_lesson_at
       FROM users LEFT JOIN level_assessments ON level_assessments.user_id = users.id
       WHERE users.role = 'student'
         AND (EXISTS (
           SELECT 1 FROM lessons
           JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id
           WHERE lessons.student_id = users.id AND teacher_profiles.user_id = $1
         ) OR EXISTS (
           SELECT 1 FROM class_members
           JOIN classes ON classes.id = class_members.class_id
           JOIN teacher_profiles ON teacher_profiles.id = classes.teacher_id
           WHERE class_members.student_id = users.id AND teacher_profiles.user_id = $1
         ))
       ORDER BY level_assessments.completed_at DESC NULLS LAST, users.created_at DESC`,
      [teacherUserId],
    );
    return result.rows.map((student) => ({
      id: student.id,
      firstName: student.first_name,
      lastName: student.last_name,
      displayName: student.display_name,
      email: student.email,
      avatarPath: student.avatar_path,
      learningGoal: student.learning_goal,
      estimatedLevel: student.estimated_level,
      assessmentScore: student.assessment_score,
      focusAreas: student.focus_areas ?? [],
      additionalNeeds: student.additional_needs,
      assessmentCompletedAt: student.completed_at?.toISOString() ?? null,
      nextLessonAt: student.next_lesson_at?.toISOString() ?? null,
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
   * One page of the teacher's upcoming sessions (not finished yet), with search and filters.
   * The search matches the class name, the student of an individual lesson, and the current
   * members of a class.
   */
  async teacherUpcomingPage(teacherUserId: string, query: TeacherUpcomingQueryParsed): Promise<TeacherUpcomingLessonsResponse | null> {
    const profile = await this.teacherProfileId(teacherUserId);
    if (!profile) return null;
    const params: unknown[] = [profile.id];
    const where = [`lessons.teacher_id = $1`, `lessons.status = 'scheduled'`, `lessons.ends_at > now()`, `(lessons.student_id IS NOT NULL OR lessons.class_id IS NOT NULL)`];
    const add = (value: unknown) => { params.push(value); return `$${params.length}`; };
    if (query.type === 'class') where.push('lessons.class_id IS NOT NULL');
    if (query.type === 'individual') where.push('lessons.class_id IS NULL');
    if (query.classId) where.push(`lessons.class_id = ${add(query.classId)}::uuid`);
    if (query.from) where.push(`lessons.starts_at >= ${add(query.from)}::timestamptz`);
    if (query.to) where.push(`lessons.starts_at < ${add(query.to)}::timestamptz`);
    if (query.q) {
      // Literal search: % and _ typed by the teacher are not wildcards.
      const pattern = add(`%${query.q.replace(/[\\%_]/g, (character) => `\\${character}`)}%`);
      const person = (alias: string) => `concat_ws(' ', ${alias}.display_name, ${alias}.first_name, ${alias}.last_name, ${alias}.email) ILIKE ${pattern}`;
      where.push(`(lesson_class.name ILIKE ${pattern} OR ${person('lesson_student')} OR trial_details.email ILIKE ${pattern}
        OR EXISTS (SELECT 1 FROM class_members JOIN users member ON member.id = class_members.student_id
                   WHERE class_members.class_id = lessons.class_id AND class_members.left_at IS NULL AND ${person('member')}))`);
    }
    const filter = where.join(' AND ');
    const offset = (query.page - 1) * query.pageSize;
    const [rows, count, classes] = await Promise.all([
      this.db.pool.query<{ id: string }>(
        `SELECT lessons.id FROM lessons ${LESSON_CONTEXT_JOINS} WHERE ${filter} ORDER BY lessons.starts_at, lessons.id LIMIT ${query.pageSize} OFFSET ${offset}`, params),
      this.db.pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM lessons ${LESSON_CONTEXT_JOINS} WHERE ${filter}`, params),
      this.db.pool.query<{ id: string; name: string }>(
        `SELECT DISTINCT classes.id, classes.name FROM classes JOIN lessons ON lessons.class_id = classes.id
         WHERE classes.teacher_id = $1 AND lessons.status = 'scheduled' AND lessons.ends_at > now() ORDER BY classes.name`, [profile.id]),
    ]);
    const lessons = rows.rows.length ? await this.teacherLessonsByIds(profile.id, rows.rows.map((row) => row.id)) : [];
    return { lessons, total: count.rows[0]?.total ?? 0, page: query.page, pageSize: query.pageSize, classes: classes.rows };
  }

  async teacherDashboard(teacherUserId: string): Promise<TeacherDashboardResponse | null> {
    const profile = await this.teacherProfileId(teacherUserId);
    if (!profile) return null;
    const [students, upcomingLessons, [nextLesson], upcomingCount] = await Promise.all([
      this.teacherStudents(teacherUserId),
      this.teacherLessons(profile.id, 'upcoming'),
      this.teacherLessons(profile.id, 'next'),
      this.db.pool.query<{ total: number }>(
        "SELECT count(*)::int AS total FROM lessons WHERE teacher_id = $1 AND status = 'scheduled' AND ends_at > now() AND (student_id IS NOT NULL OR class_id IS NOT NULL)",
        [profile.id],
      ),
    ]);
    return {
      teacherName: profile.display_name,
      timeZone: profile.time_zone,
      activeStudents: students.length,
      completedAssessments: students.filter((student) => student.assessmentCompletedAt !== null).length,
      upcomingLessons,
      upcomingCount: upcomingCount.rows[0]?.total ?? 0,
      nextLesson: nextLesson ?? null,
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
