import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import type { StudentDashboardLesson, StudentDashboardProfile, StudentDashboardResponse, StudentProfileInput, TeacherDashboardResponse, TeacherLessonOverview, TeacherLessonsResponse, TeacherStudentDetailResponse, TeacherStudentOverview } from '@yassmine/shared';
import { Database } from '../db/database';
import { avatarDirectory, avatarPublicPrefix } from './avatar-storage';

type StudentAccount = { id: string; email: string };
type ProfileRow = StudentDashboardProfile;
type LessonRow = {
  id: string;
  starts_at: Date;
  ends_at: Date;
  level: StudentDashboardLesson['level'];
  goal: string;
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
    const comparison = relation === 'upcoming' ? '>' : '<=';
    const direction = relation === 'upcoming' ? 'ASC' : 'DESC';
    const result = await this.db.pool.query<LessonRow>(
      `SELECT trial_bookings.id, trial_bookings.starts_at, trial_bookings.ends_at, trial_bookings.level, trial_bookings.goal,
              trial_bookings.video_url,
              teacher_profiles.time_zone, teacher_profiles.cancellation_notice_hours
       FROM trial_bookings
       JOIN teacher_profiles ON teacher_profiles.id = trial_bookings.teacher_id
       WHERE trial_bookings.student_id = $1
         AND trial_bookings.status = 'confirmed'
         AND trial_bookings.ends_at ${comparison} now()
       ORDER BY trial_bookings.starts_at ${direction}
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
        videoUrl: lesson.video_url,
        ...(relation === 'upcoming' ? {
          cancellationDeadline: cancellationDeadline.toISOString(),
          canCancel: cancellationDeadline.getTime() >= Date.now(),
        } : {}),
      };
    });
  }

  async studentDashboard(account: StudentAccount): Promise<StudentDashboardResponse> {
    const [profile, upcomingLessons, pastLessons, homework, vocabulary, notifications] = await Promise.all([
      this.profile(account),
      this.lessons(account.id, 'upcoming'),
      this.lessons(account.id, 'past'),
      this.db.pool.query<{ count: string }>('SELECT count(*)::text AS count FROM lesson_homework WHERE student_id = $1 AND completed_at IS NULL', [account.id]),
      this.db.pool.query<{ count: string }>('SELECT count(*)::text AS count FROM lesson_vocabulary WHERE student_id = $1 AND reviewed_at IS NULL', [account.id]),
      this.db.pool.query<{ count: string }>('SELECT count(*)::text AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL', [account.id]).catch(() => ({ rows: [{ count: '0' }] })),
    ]);
    return {
      profile,
      upcomingLessons,
      pastLessons,
      lessonCredits: 0,
      homeworkCount: Number(homework.rows[0]?.count ?? 0),
      vocabularyToReview: Number(vocabulary.rows[0]?.count ?? 0),
      latestLessonNote: null,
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
              (SELECT trial_bookings.starts_at FROM trial_bookings WHERE trial_bookings.student_id = users.id
                 AND trial_bookings.status = 'confirmed' AND trial_bookings.starts_at > now()
                 AND trial_bookings.teacher_id = (SELECT id FROM teacher_profiles WHERE user_id = $1)
                 ORDER BY trial_bookings.starts_at LIMIT 1) AS next_lesson_at
       FROM users LEFT JOIN level_assessments ON level_assessments.user_id = users.id
       WHERE users.role = 'student'
         AND EXISTS (
           SELECT 1 FROM trial_bookings
           JOIN teacher_profiles ON teacher_profiles.id = trial_bookings.teacher_id
           WHERE trial_bookings.student_id = users.id AND teacher_profiles.user_id = $1
         )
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

  private async teacherLessons(teacherId: string, relation: 'upcoming' | 'past', studentId?: string): Promise<TeacherLessonOverview[]> {
    const comparison = relation === 'upcoming' ? '>' : '<=';
    const direction = relation === 'upcoming' ? 'ASC' : 'DESC';
    const result = await this.db.pool.query<{
      id: string; starts_at: Date; ends_at: Date; student_id: string; student_name: string | null; student_email: string;
      estimated_level: TeacherLessonOverview['estimatedLevel']; goal: string;
    }>(
      `SELECT trial_bookings.id, trial_bookings.starts_at, trial_bookings.ends_at, users.id AS student_id,
              users.display_name AS student_name, users.email AS student_email, level_assessments.estimated_level, trial_bookings.goal
       FROM trial_bookings
       JOIN users ON users.id = trial_bookings.student_id
       LEFT JOIN level_assessments ON level_assessments.user_id = users.id
       WHERE trial_bookings.teacher_id = $1 AND trial_bookings.status = 'confirmed'
         AND trial_bookings.starts_at ${comparison} now()
         AND ($2::uuid IS NULL OR trial_bookings.student_id = $2)
       ORDER BY trial_bookings.starts_at ${direction}
       LIMIT 20`,
      [teacherId, studentId ?? null],
    );
    return result.rows.map((lesson) => ({
      id: lesson.id,
      startsAt: lesson.starts_at.toISOString(),
      endsAt: lesson.ends_at.toISOString(),
      studentId: lesson.student_id,
      studentName: lesson.student_name ?? lesson.student_email,
      studentEmail: lesson.student_email,
      estimatedLevel: lesson.estimated_level,
      goal: lesson.goal,
    }));
  }

  async teacherDashboard(teacherUserId: string): Promise<TeacherDashboardResponse | null> {
    const profile = await this.teacherProfileId(teacherUserId);
    if (!profile) return null;
    const [students, upcomingLessons] = await Promise.all([
      this.teacherStudents(teacherUserId),
      this.teacherLessons(profile.id, 'upcoming'),
    ]);
    return {
      teacherName: profile.display_name,
      timeZone: profile.time_zone,
      activeStudents: students.length,
      completedAssessments: students.filter((student) => student.assessmentCompletedAt !== null).length,
      upcomingLessons,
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
