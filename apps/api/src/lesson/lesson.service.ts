import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { getLessonMeetUrl, type HomeworkCreateInput, type LessonDetailResponse, type StartMeetResponse, type StudentLearningResponse, type TeacherLessonUpdateInput, type VocabularyCreateInput } from '@yassmine/shared';
import { Database } from '../db/database';
import { EmailService } from '../auth/email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { GuardianService } from '../guardian/guardian.service';

type Account = { id: string; role: 'student' | 'teacher' | 'admin' | 'guardian' };
type LessonRow = {
  id: string; starts_at: Date; ends_at: Date; status: 'confirmed' | 'cancelled'; level: LessonDetailResponse['level']; goal: string;
  time_zone: string; video_url: string | null; attendance_status: LessonDetailResponse['attendanceStatus']; lesson_notes: string | null;
  student_id: string | null; student_name: string | null; student_email: string;
};

@Injectable()
export class LessonService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(EmailService) private readonly email: EmailService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(GuardianService) private readonly guardians: GuardianService,
  ) {}

  private async lessonRow(lessonId: string): Promise<LessonRow> {
    const result = await this.db.pool.query<LessonRow>(
      `SELECT trial_bookings.id, trial_bookings.starts_at, trial_bookings.ends_at, trial_bookings.status::text,
              trial_bookings.level, trial_bookings.goal, teacher_profiles.time_zone, trial_bookings.video_url,
              trial_bookings.attendance_status, trial_bookings.lesson_notes, users.id AS student_id,
              users.display_name AS student_name, trial_bookings.email AS student_email
       FROM trial_bookings
       JOIN teacher_profiles ON teacher_profiles.id = trial_bookings.teacher_id
       LEFT JOIN users ON users.id = trial_bookings.student_id
       WHERE trial_bookings.id = $1`,
      [lessonId],
    );
    const lesson = result.rows[0];
    if (!lesson) throw new NotFoundException({ error: { code: 'LESSON_NOT_FOUND', message: 'Lesson not found.' } });

    if (!lesson.video_url) {
      lesson.video_url = getLessonMeetUrl(lesson.id);
      await this.db.pool.query('UPDATE trial_bookings SET video_url = $1 WHERE id = $2 AND video_url IS NULL', [lesson.video_url, lesson.id]);
    }
    return lesson;
  }

  private async isTeacherOwner(lessonId: string, userId: string) {
    const result = await this.db.pool.query<{ id: string }>(
      `SELECT trial_bookings.id FROM trial_bookings JOIN teacher_profiles ON teacher_profiles.id = trial_bookings.teacher_id
       WHERE trial_bookings.id = $1 AND teacher_profiles.user_id = $2`, [lessonId, userId],
    );
    return Boolean(result.rowCount);
  }

  private async assertAccess(lesson: LessonRow, account: Account) {
    if (account.role === 'teacher' && await this.isTeacherOwner(lesson.id, account.id)) return;
    if (account.role === 'student' && lesson.student_id === account.id) return;
    if (account.role === 'guardian' && lesson.student_id && await this.guardians.canView(account.id, lesson.student_id)) return;
    throw new ForbiddenException({ error: { code: 'LESSON_ACCESS_DENIED', message: 'You do not have access to this lesson.' } });
  }

  private async materials(lessonId: string) {
    const [homework, vocabulary] = await Promise.all([
      this.db.pool.query<{ id: string; title: string; instructions: string; due_at: string | null; completed_at: Date | null }>('SELECT id, title, instructions, due_at::text, completed_at FROM lesson_homework WHERE lesson_id = $1 ORDER BY created_at', [lessonId]),
      this.db.pool.query<{ id: string; term: string; definition: string; example: string | null; reviewed_at: Date | null }>('SELECT id, term, definition, example, reviewed_at FROM lesson_vocabulary WHERE lesson_id = $1 ORDER BY created_at', [lessonId]),
    ]);
    return {
      homework: homework.rows.map((item) => ({ id: item.id, title: item.title, instructions: item.instructions, dueAt: item.due_at, completedAt: item.completed_at?.toISOString() ?? null })),
      vocabulary: vocabulary.rows.map((item) => ({ id: item.id, term: item.term, definition: item.definition, example: item.example, reviewedAt: item.reviewed_at?.toISOString() ?? null })),
    };
  }

  async detail(lessonId: string, account: Account): Promise<LessonDetailResponse> {
    const lesson = await this.lessonRow(lessonId);
    await this.assertAccess(lesson, account);
    const isTeacher = account.role === 'teacher';
    const isGuardian = account.role === 'guardian';
    const materials = isGuardian ? { homework: [], vocabulary: [] } : await this.materials(lessonId);
    const canCancel = lesson.status === 'confirmed' && (isTeacher || lesson.starts_at.getTime() >= Date.now() + 12 * 60 * 60 * 1000);
    return {
      id: lesson.id, startsAt: lesson.starts_at.toISOString(), endsAt: lesson.ends_at.toISOString(), status: lesson.status,
      level: lesson.level, goal: lesson.goal, teacherTimeZone: lesson.time_zone, videoUrl: lesson.video_url,
      attendanceStatus: lesson.attendance_status,
      lessonNotes: isTeacher ? lesson.lesson_notes : null,
      ...(isTeacher && lesson.student_id ? { student: { id: lesson.student_id, name: lesson.student_name ?? lesson.student_email, email: lesson.student_email } } : {}),
      ...materials, canCancel,
    };
  }

  async updateByTeacher(lessonId: string, account: Account, input: TeacherLessonUpdateInput) {
    if (account.role !== 'teacher' || !await this.isTeacherOwner(lessonId, account.id)) throw new ForbiddenException({ error: { code: 'TEACHER_ACCESS_REQUIRED', message: 'Teacher access is required.' } });
    const lesson = await this.lessonRow(lessonId);
    if (lesson.status !== 'confirmed') throw new ConflictException({ error: { code: 'LESSON_CANCELLED', message: 'A cancelled lesson cannot be updated.' } });
    const recordingFields = input.attendanceStatus !== undefined || input.lessonNotes !== undefined;
    if (recordingFields && lesson.ends_at > new Date()) throw new ConflictException({ error: { code: 'LESSON_NOT_FINISHED', message: 'Attendance and lesson notes can be recorded after the lesson ends.' } });
    const videoUrl = input.videoUrl === undefined ? lesson.video_url : input.videoUrl;
    const attendance = input.attendanceStatus ?? lesson.attendance_status;
    const notes = input.lessonNotes === undefined ? lesson.lesson_notes : input.lessonNotes;
    await this.db.pool.query('UPDATE trial_bookings SET video_url = $1, attendance_status = $2, lesson_notes = $3 WHERE id = $4', [videoUrl, attendance, notes, lessonId]);
    return this.detail(lessonId, account);
  }

  async startMeet(lessonId: string, account: Account): Promise<StartMeetResponse> {
    if (account.role !== 'teacher' || !await this.isTeacherOwner(lessonId, account.id)) {
      throw new ForbiddenException({ error: { code: 'TEACHER_ACCESS_REQUIRED', message: 'Teacher access is required.' } });
    }
    const lesson = await this.lessonRow(lessonId);
    if (lesson.status !== 'confirmed') {
      throw new ConflictException({ error: { code: 'LESSON_CANCELLED', message: 'Cannot start Google Meet for a cancelled lesson.' } });
    }

    const meetUrl = lesson.video_url || getLessonMeetUrl(lessonId);

    // 1. Ensure trial_bookings has video_url
    await this.db.pool.query('UPDATE trial_bookings SET video_url = $1 WHERE id = $2', [meetUrl, lessonId]);

    // 2. Fetch teacher profile display name
    const teacherProfileResult = await this.db.pool.query<{ display_name: string }>(
      'SELECT display_name FROM teacher_profiles WHERE user_id = $1 LIMIT 1',
      [account.id],
    );
    const teacherName = teacherProfileResult.rows[0]?.display_name || 'Yassmine Academy';

    // 3. Link student_id if null but registered
    let studentId = lesson.student_id;
    if (!studentId) {
      const studentLookup = await this.db.pool.query<{ id: string }>(
        'SELECT id FROM users WHERE lower(email) = lower($1) LIMIT 1',
        [lesson.student_email],
      );
      if (studentLookup.rowCount) {
        studentId = studentLookup.rows[0]!.id;
        await this.db.pool.query('UPDATE trial_bookings SET student_id = $1 WHERE id = $2', [studentId, lessonId]);
      }
    }

    const studentName = lesson.student_name || lesson.student_email.split('@')[0] || 'Élève';

    // 4. Create notification in DB
    let notificationId: string | undefined;
    if (studentId) {
      notificationId = await this.notifications.create({
        userId: studentId,
        lessonId,
        type: 'google_meet',
        title: 'Cours en direct sur Google Meet',
        message: `Votre professeur ${teacherName} a lancé la réunion Google Meet pour votre leçon. Cliquez pour rejoindre !`,
        linkUrl: meetUrl,
      });
    }

    // 5. Send notification email
    const emailSent = await this.email.sendGoogleMeetNotification(
      lesson.student_email,
      studentName,
      meetUrl,
      lesson.starts_at,
      lesson.time_zone,
      teacherName,
    );

    return {
      success: true,
      meetUrl,
      emailSent,
      notificationId,
      message: emailSent
        ? 'Réunion Google Meet lancée avec succès ! L\'élève a reçu un email et une notification.'
        : 'Réunion Google Meet lancée avec succès ! La notification a été enregistrée sur le tableau de bord.',
    };
  }

  private async assertFinishedTeacherLesson(lessonId: string, account: Account) {
    if (account.role !== 'teacher' || !await this.isTeacherOwner(lessonId, account.id)) throw new ForbiddenException({ error: { code: 'TEACHER_ACCESS_REQUIRED', message: 'Teacher access is required.' } });
    const lesson = await this.lessonRow(lessonId);
    if (lesson.status !== 'confirmed' || lesson.ends_at > new Date() || !lesson.student_id) throw new ConflictException({ error: { code: 'LESSON_NOT_FINISHED', message: 'Materials can be added after a completed lesson.' } });
    const profile = await this.db.pool.query<{ teacher_id: string }>('SELECT teacher_id FROM trial_bookings WHERE id = $1', [lessonId]);
    return { lesson, teacherId: profile.rows[0]!.teacher_id };
  }

  async addHomework(lessonId: string, account: Account, input: HomeworkCreateInput) {
    const { lesson, teacherId } = await this.assertFinishedTeacherLesson(lessonId, account);
    await this.db.pool.query('INSERT INTO lesson_homework (lesson_id, teacher_id, student_id, title, instructions, due_at) VALUES ($1, $2, $3, $4, $5, $6)', [lessonId, teacherId, lesson.student_id, input.title, input.instructions, input.dueAt ?? null]);
    return this.detail(lessonId, account);
  }

  async addVocabulary(lessonId: string, account: Account, input: VocabularyCreateInput) {
    const { lesson, teacherId } = await this.assertFinishedTeacherLesson(lessonId, account);
    await this.db.pool.query('INSERT INTO lesson_vocabulary (lesson_id, teacher_id, student_id, term, definition, example) VALUES ($1, $2, $3, $4, $5, $6)', [lessonId, teacherId, lesson.student_id, input.term, input.definition, input.example ?? null]);
    return this.detail(lessonId, account);
  }

  async cancel(lessonId: string, account: Account) {
    const lesson = await this.lessonRow(lessonId);
    await this.assertAccess(lesson, account);
    if (account.role === 'guardian' && (!lesson.student_id || !await this.guardians.canManage(account.id, lesson.student_id))) {
      throw new ForbiddenException({ error: { code: 'GUARDIAN_MANAGEMENT_DENIED', message: 'You can view this student but only the student manages their account.' } });
    }
    if (lesson.status !== 'confirmed') throw new ConflictException({ error: { code: 'LESSON_CANCELLED', message: 'This lesson is already cancelled.' } });
    if (account.role === 'student' && lesson.starts_at.getTime() < Date.now() + 12 * 60 * 60 * 1000) throw new ConflictException({ error: { code: 'CANCELLATION_DEADLINE_PASSED', message: 'This lesson can no longer be cancelled online within 12 hours of its start.' } });
    await this.db.pool.query("UPDATE trial_bookings SET status = 'cancelled', cancelled_at = now() WHERE id = $1 AND status = 'confirmed'", [lessonId]);
    return { cancelled: true, message: 'The lesson has been cancelled. The time is available again.' };
  }

  async learning(account: Account): Promise<StudentLearningResponse> {
    if (account.role !== 'student') throw new ForbiddenException({ error: { code: 'STUDENT_ACCESS_REQUIRED', message: 'Student access is required.' } });
    const [homework, vocabulary] = await Promise.all([
      this.db.pool.query<{ id: string; title: string; instructions: string; due_at: string | null; completed_at: Date | null }>('SELECT id, title, instructions, due_at::text, completed_at FROM lesson_homework WHERE student_id = $1 ORDER BY completed_at NULLS FIRST, due_at NULLS LAST, created_at DESC', [account.id]),
      this.db.pool.query<{ id: string; term: string; definition: string; example: string | null; reviewed_at: Date | null }>('SELECT id, term, definition, example, reviewed_at FROM lesson_vocabulary WHERE student_id = $1 ORDER BY reviewed_at NULLS FIRST, created_at DESC', [account.id]),
    ]);
    return {
      homework: homework.rows.map((item) => ({ id: item.id, title: item.title, instructions: item.instructions, dueAt: item.due_at, completedAt: item.completed_at?.toISOString() ?? null })),
      vocabulary: vocabulary.rows.map((item) => ({ id: item.id, term: item.term, definition: item.definition, example: item.example, reviewedAt: item.reviewed_at?.toISOString() ?? null })),
      notes: [],
    };
  }

  async completeHomework(id: string, account: Account) {
    if (account.role !== 'student') throw new ForbiddenException();
    await this.db.pool.query('UPDATE lesson_homework SET completed_at = COALESCE(completed_at, now()) WHERE id = $1 AND student_id = $2', [id, account.id]);
    return this.learning(account);
  }

  async reviewVocabulary(id: string, account: Account) {
    if (account.role !== 'student') throw new ForbiddenException();
    await this.db.pool.query('UPDATE lesson_vocabulary SET reviewed_at = COALESCE(reviewed_at, now()) WHERE id = $1 AND student_id = $2', [id, account.id]);
    return this.learning(account);
  }
}
