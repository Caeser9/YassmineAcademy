import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { getLessonMeetUrl, type HomeworkCreateInput, type LessonDetailResponse, type LessonKind, type LessonStatus, type StartMeetResponse, type StudentLearningResponse, type TeacherLessonUpdateInput, type VocabularyCreateInput } from '@yassmine/shared';
import { Database } from '../db/database';
import { EmailService } from '../auth/email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { GuardianService } from '../guardian/guardian.service';
import { LESSON_CONTACT_EMAIL, LESSON_CONTEXT_JOINS, LESSON_GOAL, LESSON_LEVEL } from './lesson.queries';

type Account = { id: string; role: 'student' | 'teacher' | 'admin' | 'guardian' };
type LessonRow = {
  id: string; teacher_id: string; starts_at: Date; ends_at: Date; status: LessonStatus; kind: LessonKind;
  level: LessonDetailResponse['level']; goal: string; time_zone: string; cancellation_notice_hours: number;
  video_url: string | null; shared_notes: string | null; private_notes: string | null;
  student_id: string | null; student_name: string | null; contact_email: string;
};

const notFinished = { error: { code: 'LESSON_NOT_FINISHED', message: 'Attendance and lesson notes can be recorded after the lesson ends.' } };
const cancelledLesson = { error: { code: 'LESSON_CANCELLED', message: 'A cancelled lesson cannot be updated.' } };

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
      `SELECT lessons.id, lessons.teacher_id, lessons.starts_at, lessons.ends_at, lessons.status::text AS status, lessons.kind::text AS kind,
              ${LESSON_LEVEL} AS level, ${LESSON_GOAL} AS goal, teacher_profiles.time_zone, teacher_profiles.cancellation_notice_hours,
              lessons.video_url, lessons.shared_notes, lessons.private_notes, lessons.student_id,
              lesson_student.display_name AS student_name, ${LESSON_CONTACT_EMAIL} AS contact_email
       FROM lessons
       JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id
       ${LESSON_CONTEXT_JOINS}
       WHERE lessons.id = $1`,
      [lessonId],
    );
    const lesson = result.rows[0];
    if (!lesson) throw new NotFoundException({ error: { code: 'LESSON_NOT_FOUND', message: 'Lesson not found.' } });

    if (!lesson.video_url) {
      lesson.video_url = getLessonMeetUrl(lesson.id);
      await this.db.pool.query('UPDATE lessons SET video_url = $1 WHERE id = $2 AND video_url IS NULL', [lesson.video_url, lesson.id]);
    }
    return lesson;
  }

  private async isTeacherOwner(lessonId: string, userId: string) {
    const result = await this.db.pool.query<{ id: string }>(
      `SELECT lessons.id FROM lessons JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id
       WHERE lessons.id = $1 AND teacher_profiles.user_id = $2`, [lessonId, userId],
    );
    return Boolean(result.rowCount);
  }

  private async assertAccess(lesson: LessonRow, account: Account) {
    if (account.role === 'teacher' && await this.isTeacherOwner(lesson.id, account.id)) return;
    if (account.role === 'student' && lesson.student_id === account.id) return;
    if (account.role === 'guardian' && lesson.student_id && await this.guardians.canView(account.id, lesson.student_id)) return;
    throw new ForbiddenException({ error: { code: 'LESSON_ACCESS_DENIED', message: 'You do not have access to this lesson.' } });
  }

  private async assertTeacherOwner(lessonId: string, account: Account) {
    if (account.role !== 'teacher' || !await this.isTeacherOwner(lessonId, account.id)) {
      throw new ForbiddenException({ error: { code: 'TEACHER_ACCESS_REQUIRED', message: 'Teacher access is required.' } });
    }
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

  private cancellationDeadline(lesson: LessonRow) {
    return lesson.starts_at.getTime() - lesson.cancellation_notice_hours * 60 * 60 * 1000;
  }

  async detail(lessonId: string, account: Account): Promise<LessonDetailResponse> {
    const lesson = await this.lessonRow(lessonId);
    await this.assertAccess(lesson, account);
    const isTeacher = account.role === 'teacher';
    const isGuardian = account.role === 'guardian';
    // Guardians see the schedule only, not learning materials or notes (ADR 0001).
    const materials = isGuardian ? { homework: [], vocabulary: [] } : await this.materials(lessonId);
    const canCancel = lesson.status === 'scheduled' && (isTeacher || Date.now() <= this.cancellationDeadline(lesson));
    return {
      id: lesson.id, startsAt: lesson.starts_at.toISOString(), endsAt: lesson.ends_at.toISOString(), status: lesson.status, kind: lesson.kind,
      level: lesson.level, goal: lesson.goal, teacherTimeZone: lesson.time_zone, videoUrl: lesson.video_url,
      sharedNotes: isGuardian ? null : lesson.shared_notes,
      ...(isTeacher ? { privateNotes: lesson.private_notes } : {}),
      ...(isTeacher && lesson.student_id ? { student: { id: lesson.student_id, name: lesson.student_name ?? lesson.contact_email, email: lesson.contact_email } } : {}),
      ...materials, canCancel,
    };
  }

  async updateByTeacher(lessonId: string, account: Account, input: TeacherLessonUpdateInput) {
    await this.assertTeacherOwner(lessonId, account);
    const lesson = await this.lessonRow(lessonId);
    if (lesson.status === 'cancelled') throw new ConflictException(cancelledLesson);
    const recording = input.outcome !== undefined || input.sharedNotes !== undefined || input.privateNotes !== undefined;
    if (recording && lesson.ends_at > new Date()) throw new ConflictException(notFinished);

    const status = input.outcome ?? lesson.status;
    await this.db.pool.query(
      `UPDATE lessons
       SET video_url = $2, status = $3::lesson_status, shared_notes = $4, private_notes = $5,
           completed_at = CASE WHEN $3 IN ('completed', 'no_show') THEN COALESCE(completed_at, now()) ELSE NULL END
       WHERE id = $1`,
      [
        lessonId,
        input.videoUrl === undefined ? lesson.video_url : input.videoUrl,
        status,
        input.sharedNotes === undefined ? lesson.shared_notes : input.sharedNotes,
        input.privateNotes === undefined ? lesson.private_notes : input.privateNotes,
      ],
    );
    return this.detail(lessonId, account);
  }

  async startMeet(lessonId: string, account: Account): Promise<StartMeetResponse> {
    await this.assertTeacherOwner(lessonId, account);
    const lesson = await this.lessonRow(lessonId);
    if (lesson.status !== 'scheduled') {
      throw new ConflictException({ error: { code: 'LESSON_NOT_SCHEDULED', message: 'Google Meet can only be started for a scheduled lesson.' } });
    }

    const meetUrl = lesson.video_url || getLessonMeetUrl(lessonId);
    await this.db.pool.query('UPDATE lessons SET video_url = $1 WHERE id = $2', [meetUrl, lessonId]);

    const teacherProfileResult = await this.db.pool.query<{ display_name: string }>(
      'SELECT display_name FROM teacher_profiles WHERE user_id = $1 LIMIT 1',
      [account.id],
    );
    const teacherName = teacherProfileResult.rows[0]?.display_name || 'Yassmine Academy';

    // A trial booked before signing up is attached to the account with the same email.
    let studentId = lesson.student_id;
    if (!studentId) {
      const studentLookup = await this.db.pool.query<{ id: string }>(
        "SELECT id FROM users WHERE lower(email) = lower($1) AND role = 'student' LIMIT 1",
        [lesson.contact_email],
      );
      if (studentLookup.rowCount) {
        studentId = studentLookup.rows[0]!.id;
        await this.db.pool.query('UPDATE lessons SET student_id = $1 WHERE id = $2 AND student_id IS NULL', [studentId, lessonId]);
      }
    }

    const studentName = lesson.student_name || lesson.contact_email.split('@')[0] || 'Student';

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

    const emailSent = await this.email.sendGoogleMeetNotification(
      lesson.contact_email,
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
    await this.assertTeacherOwner(lessonId, account);
    const lesson = await this.lessonRow(lessonId);
    if (lesson.status === 'cancelled' || lesson.ends_at > new Date() || !lesson.student_id) {
      throw new ConflictException({ error: { code: 'LESSON_NOT_FINISHED', message: 'Materials can be added after a completed lesson.' } });
    }
    return lesson;
  }

  async addHomework(lessonId: string, account: Account, input: HomeworkCreateInput) {
    const lesson = await this.assertFinishedTeacherLesson(lessonId, account);
    await this.db.pool.query('INSERT INTO lesson_homework (lesson_id, teacher_id, student_id, title, instructions, due_at) VALUES ($1, $2, $3, $4, $5, $6)', [lessonId, lesson.teacher_id, lesson.student_id, input.title, input.instructions, input.dueAt ?? null]);
    return this.detail(lessonId, account);
  }

  async addVocabulary(lessonId: string, account: Account, input: VocabularyCreateInput) {
    const lesson = await this.assertFinishedTeacherLesson(lessonId, account);
    await this.db.pool.query('INSERT INTO lesson_vocabulary (lesson_id, teacher_id, student_id, term, definition, example) VALUES ($1, $2, $3, $4, $5, $6)', [lessonId, lesson.teacher_id, lesson.student_id, input.term, input.definition, input.example ?? null]);
    return this.detail(lessonId, account);
  }

  async cancel(lessonId: string, account: Account) {
    const lesson = await this.lessonRow(lessonId);
    await this.assertAccess(lesson, account);
    if (account.role === 'guardian' && (!lesson.student_id || !await this.guardians.canManage(account.id, lesson.student_id))) {
      throw new ForbiddenException({ error: { code: 'GUARDIAN_MANAGEMENT_DENIED', message: 'You can view this student but only the student manages their account.' } });
    }
    if (lesson.status !== 'scheduled') throw new ConflictException({ error: { code: 'LESSON_NOT_SCHEDULED', message: 'Only a scheduled lesson can be cancelled.' } });
    const late = Date.now() > this.cancellationDeadline(lesson);
    if (account.role !== 'teacher' && late) {
      throw new ConflictException({ error: { code: 'CANCELLATION_DEADLINE_PASSED', message: `This lesson can no longer be cancelled online within ${lesson.cancellation_notice_hours} hours of its start.` } });
    }
    const cancelledBy = account.role === 'teacher' ? 'teacher' : account.role === 'guardian' ? 'guardian' : 'student';
    await this.db.pool.query(
      `UPDATE lessons SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, late_cancellation = $3
       WHERE id = $1 AND status = 'scheduled'`,
      [lessonId, cancelledBy, late],
    );
    return { cancelled: true, message: 'The lesson has been cancelled. The time is available again.' };
  }

  async learning(account: Account): Promise<StudentLearningResponse> {
    if (account.role !== 'student') throw new ForbiddenException({ error: { code: 'STUDENT_ACCESS_REQUIRED', message: 'Student access is required.' } });
    const [homework, vocabulary, notes] = await Promise.all([
      this.db.pool.query<{ id: string; title: string; instructions: string; due_at: string | null; completed_at: Date | null }>('SELECT id, title, instructions, due_at::text, completed_at FROM lesson_homework WHERE student_id = $1 ORDER BY completed_at NULLS FIRST, due_at NULLS LAST, created_at DESC', [account.id]),
      this.db.pool.query<{ id: string; term: string; definition: string; example: string | null; reviewed_at: Date | null }>('SELECT id, term, definition, example, reviewed_at FROM lesson_vocabulary WHERE student_id = $1 ORDER BY reviewed_at NULLS FIRST, created_at DESC', [account.id]),
      this.db.pool.query<{ id: string; starts_at: Date; shared_notes: string }>(
        `SELECT id, starts_at, shared_notes FROM lessons
         WHERE student_id = $1 AND shared_notes IS NOT NULL AND status <> 'cancelled'
         ORDER BY starts_at DESC LIMIT 50`,
        [account.id],
      ),
    ]);
    return {
      homework: homework.rows.map((item) => ({ id: item.id, title: item.title, instructions: item.instructions, dueAt: item.due_at, completedAt: item.completed_at?.toISOString() ?? null })),
      vocabulary: vocabulary.rows.map((item) => ({ id: item.id, term: item.term, definition: item.definition, example: item.example, reviewedAt: item.reviewed_at?.toISOString() ?? null })),
      notes: notes.rows.map((item) => ({ lessonId: item.id, startsAt: item.starts_at.toISOString(), notes: item.shared_notes })),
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
