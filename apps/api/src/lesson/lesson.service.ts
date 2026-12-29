import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { lessonJoinWindow, LESSON_JOIN_LEAD_MINUTES, type HomeworkCreateInput, type LessonDetailResponse, type LessonHomework, type LessonKind, type LessonStatus, type StartMeetResponse, type StudentLearningResponse, type TeacherLessonUpdateInput, type VocabularyCreateInput } from '@yassmine/shared';
import { Database } from '../db/database';
import { EmailService } from '../auth/email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ClassMessagesService } from '../classes/class-messages.service';
import { CreditsService } from '../credits/credits.service';
import { JitsiMeetingService } from '../meeting/jitsi-meeting.service';
import { JitsiTokenService } from '../meeting/jitsi-token.service';
import { LESSON_CONTACT_EMAIL, LESSON_CONTEXT_JOINS, LESSON_GOAL, LESSON_LEVEL, HOMEWORK_COLUMNS, homeworkView, lessonAudienceIncludes, type HomeworkRow } from './lesson.queries';
import { studentName } from '../classes/student-sql';

type Account = { id: string; role: 'student' | 'teacher' | 'admin' };
type LessonRow = {
  id: string; teacher_id: string; starts_at: Date; ends_at: Date; status: LessonStatus; kind: LessonKind;
  level: LessonDetailResponse['level']; goal: string; time_zone: string; cancellation_notice_hours: number;
  video_url: string | null; shared_notes: string | null; private_notes: string | null;
  student_id: string | null; student_name: string | null; contact_email: string | null;
  class_id: string | null; class_name: string | null; students_notified_at: Date | null;
};

const notFinished = { error: { code: 'LESSON_NOT_FINISHED', message: 'Attendance and lesson notes can be recorded after the lesson ends.' } };
const cancelledLesson = { error: { code: 'LESSON_CANCELLED', message: 'A cancelled lesson cannot be updated.' } };

@Injectable()
export class LessonService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(EmailService) private readonly email: EmailService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(JitsiMeetingService) private readonly jitsi: JitsiMeetingService,
    @Inject(JitsiTokenService) private readonly jitsiTokens: JitsiTokenService,
    @Inject(CreditsService) private readonly credits: CreditsService,
    @Inject(ClassMessagesService) private readonly messages: ClassMessagesService,
  ) {}

  private async lessonRow(lessonId: string): Promise<LessonRow> {
    const result = await this.db.pool.query<LessonRow>(
      `SELECT lessons.id, lessons.teacher_id, lessons.starts_at, lessons.ends_at, lessons.status::text AS status, lessons.kind::text AS kind,
              ${LESSON_LEVEL} AS level, ${LESSON_GOAL} AS goal, teacher_profiles.time_zone, teacher_profiles.cancellation_notice_hours,
              COALESCE(lessons.video_url, lesson_class.meeting_url) AS video_url, lessons.shared_notes, lessons.private_notes, lessons.student_id,
              lesson_student.display_name AS student_name, ${LESSON_CONTACT_EMAIL} AS contact_email,
              lessons.class_id, lesson_class.name AS class_name, lessons.students_notified_at
       FROM lessons
       JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id
       ${LESSON_CONTEXT_JOINS}
       WHERE lessons.id = $1`,
      [lessonId],
    );
    const lesson = result.rows[0];
    if (!lesson) throw new NotFoundException({ error: { code: 'LESSON_NOT_FOUND', message: 'Lesson not found.' } });

    return lesson;
  }

  private async isTeacherOwner(lessonId: string, userId: string) {
    const result = await this.db.pool.query<{ id: string }>(
      `SELECT lessons.id FROM lessons JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id
       WHERE lessons.id = $1 AND teacher_profiles.id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $2)`, [lessonId, userId],
    );
    return Boolean(result.rowCount);
  }

  /** Students attending the lesson: its own student, or the class members at the time of the session. */
  private async audience(lessonId: string, studentId: string) {
    const result = await this.db.pool.query(`SELECT 1 FROM lessons WHERE lessons.id = $1 AND ${lessonAudienceIncludes('$2')}`, [lessonId, studentId]);
    return Boolean(result.rowCount);
  }

  private async classAttendees(lesson: LessonRow) {
    if (!lesson.class_id) return lesson.student_id ? [lesson.student_id] : [];
    const result = await this.db.pool.query<{ student_id: string }>(
      `SELECT audience.student_id FROM class_members audience JOIN lessons ON lessons.id = $1
       WHERE audience.class_id = lessons.class_id AND audience.joined_at <= lessons.ends_at
         AND (audience.left_at IS NULL OR audience.left_at > lessons.starts_at)`,
      [lesson.id],
    );
    return result.rows.map((row) => row.student_id);
  }

  private async assertAccess(lesson: LessonRow, account: Account) {
    if (account.role === 'teacher' && await this.isTeacherOwner(lesson.id, account.id)) return;
    if (account.role === 'student' && await this.audience(lesson.id, account.id)) return;
    throw new ForbiddenException({ error: { code: 'LESSON_ACCESS_DENIED', message: 'You do not have access to this lesson.' } });
  }

  private async assertTeacherOwner(lessonId: string, account: Account) {
    if (account.role !== 'teacher' || !await this.isTeacherOwner(lessonId, account.id)) {
      throw new ForbiddenException({ error: { code: 'TEACHER_ACCESS_REQUIRED', message: 'Teacher access is required.' } });
    }
  }

  /**
   * A student sees their own copies; the teacher sees each item once (class materials are
   * stored once per member, all with the same creation time).
   */
  private async materials(lessonId: string, studentId: string | null) {
    const [homework, vocabulary] = await Promise.all([
      this.db.pool.query<HomeworkRow & { created_at: Date; student_id: string; student_name: string }>(
        `SELECT ${HOMEWORK_COLUMNS}, lesson_homework.created_at, lesson_homework.student_id, ${studentName} AS student_name
         FROM lesson_homework JOIN teacher_profiles ON teacher_profiles.id = lesson_homework.teacher_id JOIN users ON users.id = lesson_homework.student_id
         WHERE lesson_homework.lesson_id = $1 AND ($2::uuid IS NULL OR lesson_homework.student_id = $2)
         ORDER BY lesson_homework.created_at, lesson_homework.title, student_name, lesson_homework.id`,
        [lessonId, studentId],
      ),
      this.db.pool.query<{ id: string; term: string; definition: string; example: string | null; reviewed_at: Date | null }>(
        studentId
          ? 'SELECT id, term, definition, example, reviewed_at FROM lesson_vocabulary WHERE lesson_id = $1 AND student_id = $2 ORDER BY created_at'
          : 'SELECT DISTINCT ON (created_at, term) id, term, definition, example, NULL::timestamptz AS reviewed_at FROM lesson_vocabulary WHERE lesson_id = $1 ORDER BY created_at, term',
        studentId ? [lessonId, studentId] : [lessonId],
      ),
    ]);
    return {
      homework: studentId ? homework.rows.map(homeworkView) : this.homeworkForTeacher(homework.rows),
      vocabulary: vocabulary.rows.map((item) => ({ id: item.id, term: item.term, definition: item.definition, example: item.example, reviewedAt: item.reviewed_at?.toISOString() ?? null })),
    };
  }

  /** One item per homework, with what each student confirmed. */
  private homeworkForTeacher(rows: (HomeworkRow & { created_at: Date; student_id: string; student_name: string })[]): LessonHomework[] {
    const items = new Map<string, LessonHomework & { students: NonNullable<LessonHomework['students']> }>();
    for (const row of rows) {
      const key = `${row.created_at.toISOString()} ${row.title}`;
      const item = items.get(key) ?? { ...homeworkView(row), completedAt: null, onTime: null, overdue: false, students: [] };
      item.students.push({ id: row.student_id, name: row.student_name, completedAt: row.completed_at?.toISOString() ?? null, onTime: row.on_time });
      item.overdue ||= row.overdue;
      items.set(key, item);
    }
    return [...items.values()];
  }

  private cancellationDeadline(lesson: LessonRow) {
    return lesson.starts_at.getTime() - lesson.cancellation_notice_hours * 60 * 60 * 1000;
  }

  async detail(lessonId: string, account: Account): Promise<LessonDetailResponse> {
    let lesson = await this.lessonRow(lessonId);
    // From 5 minutes before the start, make sure the Jitsi room exists (created on demand if the background job has not run yet).
    if (!lesson.video_url && lesson.status === 'scheduled' && lessonJoinWindow(lesson.starts_at, lesson.ends_at).open && await this.jitsi.ensureLessonLink(lessonId)) {
      lesson = await this.lessonRow(lessonId);
    }
    await this.assertAccess(lesson, account);
    const isTeacher = account.role === 'teacher';
    const materials = await this.materials(lessonId, isTeacher ? null : account.id);
    // Class sessions affect the whole group: only the teacher cancels them.
    const canCancel = lesson.status === 'scheduled' && (isTeacher || (!lesson.class_id && Date.now() <= this.cancellationDeadline(lesson)));
    // Students get the meeting link only from 5 minutes before the start until the end.
    const join = lessonJoinWindow(lesson.starts_at, lesson.ends_at);
        const paymentRequired = account.role === 'student' && lesson.status === 'scheduled' && !join.ended && (await this.credits.withoutCredit(lessonId, [account.id])).length > 0;
    let videoUrl = isTeacher || (join.open && lesson.status === 'scheduled' && !paymentRequired) ? lesson.video_url : null;
    if (videoUrl && account.role === 'student') {
      const profile = await this.db.pool.query<{ name: string }>(
        "SELECT COALESCE(display_name, NULLIF(trim(first_name || ' ' || last_name), ''), 'Student') AS name FROM users WHERE id = $1",
        [account.id],
      );
      videoUrl = this.jitsiTokens.withDisplayName(videoUrl, profile.rows[0]?.name ?? 'Student');
    }
    const waitsForTeacher = false;
    return {
      id: lesson.id, startsAt: lesson.starts_at.toISOString(), endsAt: lesson.ends_at.toISOString(), status: lesson.status, kind: lesson.kind,
      level: lesson.level, goal: lesson.goal, teacherTimeZone: lesson.time_zone, videoUrl, joinOpensAt: join.opensAt.toISOString(), waitsForTeacher, classId: lesson.class_id,
      sharedNotes: lesson.shared_notes,
      className: lesson.class_name,
      ...(isTeacher ? { privateNotes: lesson.private_notes, studentsNotifiedAt: lesson.students_notified_at?.toISOString() ?? null } : {}),
      ...(isTeacher && lesson.student_id ? { student: { id: lesson.student_id, name: lesson.student_name ?? lesson.contact_email ?? 'Student', email: lesson.contact_email ?? '' } } : {}),
      ...(account.role === 'student' && lesson.class_id ? { absence: await this.credits.absence(lessonId, account.id), paymentRequired } : {}),
      ...materials, canCancel,
    };
  }

  async updateByTeacher(lessonId: string, account: Account, input: TeacherLessonUpdateInput) {
    await this.assertTeacherOwner(lessonId, account);
    const lesson = await this.lessonRow(lessonId);
    if (lesson.status === 'cancelled') throw new ConflictException(cancelledLesson);
    const storedLink = await this.db.pool.query<{ video_url: string | null }>('SELECT video_url FROM lessons WHERE id = $1', [lessonId]);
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
        // Only the lesson's own link is stored here; the class link stays on the class.
        input.videoUrl === undefined ? storedLink.rows[0]?.video_url ?? null : input.videoUrl,
        status,
        input.sharedNotes === undefined ? lesson.shared_notes : input.sharedNotes,
        input.privateNotes === undefined ? lesson.private_notes : input.privateNotes,
      ],
    );
    return this.detail(lessonId, account);
  }

  /**
   * "Start lesson": makes sure the meeting exists and tells the students, once per session.
   * Clicking again only returns the link; resendMeetNotification tells them again on purpose.
   */
  async startMeet(lessonId: string, account: Account): Promise<StartMeetResponse> {
    const { lesson, meetUrl: roomUrl } = await this.openMeeting(lessonId, account);
    const teacher = await this.db.pool.query<{ display_name: string }>(
      'SELECT display_name FROM teacher_profiles WHERE id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1) LIMIT 1', [account.id],
    );
    const meetUrl = this.jitsiTokens.moderatorUrl(roomUrl, teacher.rows[0]?.display_name || 'Yassmine Academy', lesson.ends_at);
    // Atomic claim: of two simultaneous clicks, only one sends the notifications.
    const claimed = await this.db.pool.query<{ students_notified_at: Date }>(
      'UPDATE lessons SET students_notified_at = now() WHERE id = $1 AND students_notified_at IS NULL RETURNING students_notified_at',
      [lessonId],
    );
    if (!claimed.rowCount) {
      return {
        success: true, meetUrl, emailSent: false, notified: false, notifiedAt: lesson.students_notified_at?.toISOString() ?? null,
        message: 'Meeting reopened. Your students were already notified.', withoutCredit: 0,
      };
    }
    try {
      const notified = await this.notifyStudents(lesson, roomUrl, account, claimed.rows[0]!.students_notified_at);
      return { ...notified, meetUrl };
    } catch (error) {
      // Nothing could be sent: the next click tries again.
      await this.db.pool.query('UPDATE lessons SET students_notified_at = NULL WHERE id = $1', [lessonId]);
      throw error;
    }
  }

  /** Tells the students again (the teacher asked for it). At most once every 2 minutes. */
  async resendMeetNotification(lessonId: string, account: Account): Promise<StartMeetResponse> {
    const { lesson, meetUrl: roomUrl } = await this.openMeeting(lessonId, account, { createLink: false });
    const teacher = await this.db.pool.query<{ display_name: string }>(
      'SELECT display_name FROM teacher_profiles WHERE id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1) LIMIT 1', [account.id],
    );
    const meetUrl = this.jitsiTokens.moderatorUrl(roomUrl, teacher.rows[0]?.display_name || 'Yassmine Academy', lesson.ends_at);
    const claimed = await this.db.pool.query<{ students_notified_at: Date }>(
      `UPDATE lessons SET students_notified_at = now()
       WHERE id = $1 AND students_notified_at IS NOT NULL AND students_notified_at < now() - interval '2 minutes'
       RETURNING students_notified_at`,
      [lessonId],
    );
    if (!claimed.rowCount) {
      throw new ConflictException({ error: { code: lesson.students_notified_at ? 'NOTIFICATION_TOO_RECENT' : 'LESSON_NOT_STARTED', message: lesson.students_notified_at
        ? 'Your students were notified less than 2 minutes ago. Wait a moment before sending again.'
        : 'Start the lesson first: your students are notified at that moment.' } });
    }
    const notified = await this.notifyStudents(lesson, roomUrl, account, claimed.rows[0]!.students_notified_at);
    return { ...notified, meetUrl };
  }

  private async openMeeting(lessonId: string, account: Account, options: { createLink: boolean } = { createLink: true }) {
    await this.assertTeacherOwner(lessonId, account);
    const lesson = await this.lessonRow(lessonId);
    if (lesson.status !== 'scheduled') {
      throw new ConflictException({ error: { code: 'LESSON_NOT_SCHEDULED', message: 'A meeting can only be started for a scheduled lesson.' } });
    }

    if (!lessonJoinWindow(lesson.starts_at, lesson.ends_at).open) {
      throw new ConflictException({ error: { code: 'LESSON_NOT_OPEN', message: `You can start the lesson from ${LESSON_JOIN_LEAD_MINUTES} minutes before it begins.` } });
    }
    const meetUrl = lesson.video_url ?? (options.createLink ? await this.jitsi.ensureLessonLink(lessonId) : null);
    if (!meetUrl) {
      throw new ConflictException({ error: { code: 'MEETING_LINK_MISSING', message: 'No meeting link is available. Check the Jitsi server configuration or add a fixed link in the class settings.' } });
    }
    return { lesson, meetUrl };
  }

  private async notifyStudents(lesson: LessonRow, meetUrl: string, account: Account, notifiedAt: Date): Promise<StartMeetResponse> {
    const lessonId = lesson.id;

    const teacherProfileResult = await this.db.pool.query<{ display_name: string }>(
      'SELECT display_name FROM teacher_profiles WHERE id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1) LIMIT 1',
      [account.id],
    );
    const teacherName = teacherProfileResult.rows[0]?.display_name || 'Yassmine Academy';

    // An old trial booked before signing up is attached to the account with the same email.
    if (!lesson.student_id && !lesson.class_id && lesson.contact_email) {
      const studentLookup = await this.db.pool.query<{ id: string }>(
        "SELECT id FROM users WHERE lower(email) = lower($1) AND role = 'student' LIMIT 1",
        [lesson.contact_email],
      );
      if (studentLookup.rowCount) {
        lesson.student_id = studentLookup.rows[0]!.id;
        await this.db.pool.query('UPDATE lessons SET student_id = $1 WHERE id = $2 AND student_id IS NULL', [lesson.student_id, lessonId]);
      }
    }

    // Every attending student is notified, by email too; a trial goes to its contact.
    // Students who said they will be absent are not called to the meeting.
    const away = await this.db.pool.query<{ student_id: string }>('SELECT student_id FROM lesson_attendance WHERE lesson_id = $1 AND announced_at IS NOT NULL', [lessonId]);
    const expected = (await this.classAttendees(lesson)).filter((studentId) => !away.rows.some((row) => row.student_id === studentId));
    // The link never goes to a student without credit: they are told to pay instead.
    const withoutCredit = await this.credits.withoutCredit(lessonId, expected);
    const attendees = expected.filter((studentId) => !withoutCredit.includes(studentId));
    await this.messages.lockedOut(lessonId, withoutCredit);
    const contacts = await this.db.pool.query<{ id: string; name: string; email: string }>(
      "SELECT id, COALESCE(display_name, first_name, 'Student') AS name, email FROM users WHERE id = ANY($1::uuid[])", [attendees],
    );

    let notificationId: string | undefined;
    let emailSent = false;
    for (const contact of contacts.rows) {
      const namedMeetUrl = this.jitsiTokens.withDisplayName(meetUrl, contact.name);
      const created = await this.notifications.create({
        userId: contact.id,
        lessonId,
        type: 'google_meet',
        title: 'Cours en direct',
        message: `Votre professeur ${teacherName} a lancé la réunion pour votre leçon. Cliquez pour rejoindre !`,
        linkUrl: namedMeetUrl,
      });
      notificationId ??= created;
      const recipient = !lesson.class_id && lesson.contact_email ? lesson.contact_email : contact.email;
      emailSent = await this.email.sendMeetingNotification(recipient, contact.name, namedMeetUrl, lesson.starts_at, lesson.time_zone, teacherName) || emailSent;
    }
    if (!contacts.rowCount && lesson.contact_email) {
      const name = lesson.contact_email.split('@')[0] || 'Student';
      emailSent = await this.email.sendMeetingNotification(lesson.contact_email, name, this.jitsiTokens.withDisplayName(meetUrl, name), lesson.starts_at, lesson.time_zone, teacherName);
    }

    return {
      success: true,
      meetUrl,
      emailSent,
      notificationId,
      notified: true,
      notifiedAt: notifiedAt.toISOString(),
      withoutCredit: withoutCredit.length,
      message: emailSent
        ? 'Réunion lancée avec succès ! L\'élève a reçu un email et une notification.'
        : 'Réunion lancée avec succès ! La notification a été enregistrée sur le tableau de bord.',
    };
  }

  private async assertFinishedTeacherLesson(lessonId: string, account: Account) {
    await this.assertTeacherOwner(lessonId, account);
    const lesson = await this.lessonRow(lessonId);
    if (lesson.status === 'cancelled' || lesson.ends_at > new Date() || (!lesson.student_id && !lesson.class_id)) {
      throw new ConflictException({ error: { code: 'LESSON_NOT_FINISHED', message: 'Materials can be added after a completed lesson.' } });
    }
    return lesson;
  }

  private async attendeesOrFail(lesson: LessonRow) {
    const attendees = await this.classAttendees(lesson);
    if (!attendees.length) throw new ConflictException({ error: { code: 'NO_STUDENTS', message: 'No student attended this session.' } });
    return attendees;
  }

  /** Homework and vocabulary are copied to every student of the session, so each tracks their own progress. */
  async addHomework(lessonId: string, account: Account, input: HomeworkCreateInput) {
    const lesson = await this.assertFinishedTeacherLesson(lessonId, account);
    const attendees = await this.attendeesOrFail(lesson);
    await this.db.transaction(async (client) => {
      for (const studentId of attendees) {
        await client.query('INSERT INTO lesson_homework (lesson_id, teacher_id, student_id, title, instructions, due_at) VALUES ($1, $2, $3, $4, $5, $6)', [lessonId, lesson.teacher_id, studentId, input.title, input.instructions, input.dueAt ?? null]);
      }
    });
    return this.detail(lessonId, account);
  }

  async addVocabulary(lessonId: string, account: Account, input: VocabularyCreateInput) {
    const lesson = await this.assertFinishedTeacherLesson(lessonId, account);
    const attendees = await this.attendeesOrFail(lesson);
    await this.db.transaction(async (client) => {
      for (const studentId of attendees) {
        await client.query('INSERT INTO lesson_vocabulary (lesson_id, teacher_id, student_id, term, definition, example) VALUES ($1, $2, $3, $4, $5, $6)', [lessonId, lesson.teacher_id, studentId, input.term, input.definition, input.example ?? null]);
      }
    });
    return this.detail(lessonId, account);
  }

  async cancel(lessonId: string, account: Account) {
    const lesson = await this.lessonRow(lessonId);
    await this.assertAccess(lesson, account);
    if (lesson.status !== 'scheduled') throw new ConflictException({ error: { code: 'LESSON_NOT_SCHEDULED', message: 'Only a scheduled lesson can be cancelled.' } });
    if (lesson.class_id && account.role !== 'teacher') {
      throw new ForbiddenException({ error: { code: 'CLASS_SESSION_TEACHER_ONLY', message: 'Class sessions can only be cancelled by the teacher.' } });
    }
    const late = Date.now() > this.cancellationDeadline(lesson);
    if (account.role !== 'teacher' && late) {
      throw new ConflictException({ error: { code: 'CANCELLATION_DEADLINE_PASSED', message: `This lesson can no longer be cancelled online within ${lesson.cancellation_notice_hours} hours of its start.` } });
    }
    const cancelledBy = account.role === 'teacher' ? 'teacher' : 'student';
    await this.db.transaction(async (client) => {
      await this.credits.lock(client, lessonId);
      await client.query(
        `UPDATE lessons SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, late_cancellation = $3
         WHERE id = $1 AND status = 'scheduled'`,
        [lessonId, cancelledBy, late],
      );
      // A finished session that did not take place after all gives the credits back.
      await this.credits.settle(client, lessonId);
    });
    return { cancelled: true, message: 'The lesson has been cancelled. The time is available again.' };
  }

  async learning(account: Account): Promise<StudentLearningResponse> {
    if (account.role !== 'student') throw new ForbiddenException({ error: { code: 'STUDENT_ACCESS_REQUIRED', message: 'Student access is required.' } });
    const [homework, vocabulary, notes] = await Promise.all([
      this.db.pool.query<HomeworkRow>(
        `SELECT ${HOMEWORK_COLUMNS} FROM lesson_homework JOIN teacher_profiles ON teacher_profiles.id = lesson_homework.teacher_id
         WHERE lesson_homework.student_id = $1 ORDER BY lesson_homework.completed_at DESC NULLS FIRST, lesson_homework.due_at NULLS LAST, lesson_homework.created_at DESC`, [account.id],
      ),
      this.db.pool.query<{ id: string; term: string; definition: string; example: string | null; reviewed_at: Date | null }>('SELECT id, term, definition, example, reviewed_at FROM lesson_vocabulary WHERE student_id = $1 ORDER BY reviewed_at NULLS FIRST, created_at DESC', [account.id]),
      this.db.pool.query<{ id: string; starts_at: Date; shared_notes: string }>(
        `SELECT id, starts_at, shared_notes FROM lessons
         WHERE ${lessonAudienceIncludes('$1')} AND shared_notes IS NOT NULL AND status <> 'cancelled'
         ORDER BY starts_at DESC LIMIT 500`,
        [account.id],
      ),
    ]);
    return {
      homework: homework.rows.map(homeworkView),
      vocabulary: vocabulary.rows.map((item) => ({ id: item.id, term: item.term, definition: item.definition, example: item.example, reviewedAt: item.reviewed_at?.toISOString() ?? null })),
      notes: notes.rows.map((item) => ({ lessonId: item.id, startsAt: item.starts_at.toISOString(), notes: item.shared_notes })),
    };
  }

  /** The student confirms that the homework is done. The teacher is told once, on the first confirmation. */
  async completeHomework(id: string, account: Account) {
    if (account.role !== 'student') throw new ForbiddenException();
    const confirmed = await this.db.pool.query('UPDATE lesson_homework SET completed_at = now() WHERE id = $1 AND student_id = $2 AND completed_at IS NULL', [id, account.id]);
    if (confirmed.rowCount) await this.messages.homeworkDone(id);
    return this.learning(account);
  }

  async reviewVocabulary(id: string, account: Account) {
    if (account.role !== 'student') throw new ForbiddenException();
    await this.db.pool.query('UPDATE lesson_vocabulary SET reviewed_at = COALESCE(reviewed_at, now()) WHERE id = $1 AND student_id = $2', [id, account.id]);
    return this.learning(account);
  }
}
