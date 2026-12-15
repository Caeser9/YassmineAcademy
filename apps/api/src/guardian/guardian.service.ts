import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { GuardianDashboardResponse, GuardianStudent, GuardianStudentCreateInput, GuardianStudentLessonsResponse, LearningChoiceInput, LevelAssessmentInput, LevelAssessmentResponse, NotificationsResponse, StudentAgeCategory, StudentDashboardProfile, StudentGuardianLink, StudentGuardiansResponse, StudentProfileInput } from '@yassmine/shared';
import { Database } from '../db/database';
import { LearningService } from '../services/learning.service';
import { lessonAudienceIncludes } from '../lesson/lesson.queries';
import { DashboardService } from '../dashboard/dashboard.service';
import { OnboardingService } from '../onboarding/onboarding.service';
import { NotificationsService } from '../notifications/notifications.service';

const TERMS_VERSION = process.env.TERMS_VERSION ?? 'account-registration-v1';
const thresholdAge = Number(process.env.GUARDIAN_AGE_THRESHOLD ?? 12);
if (!Number.isInteger(thresholdAge) || thresholdAge < 1 || thresholdAge > 17) {
  throw new Error('Configuration GUARDIAN_AGE_THRESHOLD invalide.');
}

type GuardianAccount = { id: string; email: string };
type StudentRow = {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  date_of_birth: Date | null;
  role: string;
  has_login: boolean;
  relationship: string | null;
  status: 'active' | 'pending';
  next_lesson_at: Date | null;
};

function ageOn(dateOfBirth: Date, at: Date) {
  let age = at.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const monthDelta = at.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && at.getUTCDate() < dateOfBirth.getUTCDate())) age -= 1;
  return age;
}

@Injectable()
export class GuardianService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(DashboardService) private readonly dashboard: DashboardService,
    @Inject(LearningService) private readonly learning: LearningService,
    @Inject(OnboardingService) private readonly onboarding: OnboardingService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private ageCategory(dateOfBirth: Date | null): StudentAgeCategory {
    if (!dateOfBirth) return 'adult';
    const age = ageOn(new Date(dateOfBirth), new Date());
    if (age < 0) return 'adult';
    if (age < thresholdAge) return 'child';
    if (age < 18) return 'minor';
    return 'adult';
  }

  private toGuardianStudent(row: StudentRow): GuardianStudent {
    return {
      id: row.id,
      displayName: row.display_name,
      firstName: row.first_name,
      lastName: row.last_name,
      email: row.email,
      ageCategory: this.ageCategory(row.date_of_birth ? new Date(row.date_of_birth) : null),
      hasLogin: row.has_login,
      relationship: row.relationship,
      status: row.status,
      nextLessonAt: row.next_lesson_at?.toISOString() ?? null,
    };
  }

  private async linkedRows(guardianId: string, statuses: Array<'active' | 'pending'>): Promise<StudentRow[]> {
    const result = await this.db.pool.query<StudentRow>(
      `SELECT users.id, users.email, users.first_name, users.last_name, users.display_name, users.date_of_birth,
              users.role::text AS role,
              EXISTS (SELECT 1 FROM credentials WHERE credentials.user_id = users.id) AS has_login,
              student_guardians.relationship, student_guardians.status,
              (SELECT lessons.starts_at FROM lessons
                WHERE ${lessonAudienceIncludes('users.id')} AND lessons.status = 'scheduled'
                  AND lessons.starts_at > now()
                ORDER BY lessons.starts_at LIMIT 1) AS next_lesson_at
       FROM student_guardians
       JOIN users ON users.id = student_guardians.student_id
       WHERE student_guardians.guardian_id = $1 AND student_guardians.status = ANY($2::text[])
       ORDER BY student_guardians.status = 'active' DESC, student_guardians.created_at DESC`,
      [guardianId, statuses],
    );
    return result.rows;
  }

  async students(guardianId: string): Promise<GuardianStudent[]> {
    return (await this.linkedRows(guardianId, ['active', 'pending'])).map((row) => this.toGuardianStudent(row));
  }

  async overview(guardianId: string): Promise<GuardianDashboardResponse> {
    const [guardian, students] = await Promise.all([
      this.db.pool.query<{ display_name: string | null; first_name: string | null; last_name: string | null; email: string; time_zone: string }>(
        'SELECT display_name, first_name, last_name, email, time_zone FROM users WHERE id = $1', [guardianId],
      ),
      this.students(guardianId),
    ]);
    const row = guardian.rows[0];
    const name = row?.display_name ?? [row?.first_name, row?.last_name].filter(Boolean).join(' ') ?? row?.email ?? 'Guardian';
    return { guardianName: name, timeZone: row?.time_zone ?? 'UTC', students };
  }

  private async linkRow(guardianId: string, studentId: string) {
    const result = await this.db.pool.query<StudentRow & { link_id: string; consented_at: Date | null }>(
      `SELECT student_guardians.id AS link_id, student_guardians.consented_at,
              users.id, users.email, users.first_name, users.last_name, users.display_name, users.date_of_birth,
              users.role::text AS role,
              EXISTS (SELECT 1 FROM credentials WHERE credentials.user_id = users.id) AS has_login,
              student_guardians.relationship, student_guardians.status, NULL::timestamptz AS next_lesson_at
       FROM student_guardians
       JOIN users ON users.id = student_guardians.student_id
       WHERE student_guardians.guardian_id = $1 AND student_guardians.student_id = $2`,
      [guardianId, studentId],
    );
    return result.rows[0] ?? null;
  }

  private async requireStudent(studentId: string): Promise<StudentRow> {
    const result = await this.db.pool.query<StudentRow>(
      `SELECT users.id, users.email, users.first_name, users.last_name, users.display_name, users.date_of_birth,
              users.role::text AS role,
              EXISTS (SELECT 1 FROM credentials WHERE credentials.user_id = users.id) AS has_login,
              NULL AS relationship, 'active' AS status, NULL::timestamptz AS next_lesson_at
       FROM users WHERE users.id = $1`,
      [studentId],
    );
    const row = result.rows[0];
    if (!row || row.role !== 'student') {
      throw new NotFoundException({ error: { code: 'STUDENT_NOT_FOUND', message: 'Student not found.' } });
    }
    return row;
  }

  async canView(guardianId: string, studentId: string): Promise<boolean> {
    const link = await this.linkRow(guardianId, studentId);
    if (!link || link.status !== 'active') return false;
    const student = await this.requireStudentRow(studentId);
    return student !== null && this.ageCategory(student.date_of_birth ? new Date(student.date_of_birth) : null) !== 'adult';
  }

  private async requireStudentRow(studentId: string): Promise<StudentRow | null> {
    const result = await this.db.pool.query<StudentRow>(
      `SELECT users.id, users.email, users.first_name, users.last_name, users.display_name, users.date_of_birth,
              users.role::text AS role,
              EXISTS (SELECT 1 FROM credentials WHERE credentials.user_id = users.id) AS has_login,
              NULL AS relationship, 'active' AS status, NULL::timestamptz AS next_lesson_at
       FROM users WHERE users.id = $1`,
      [studentId],
    );
    return result.rows[0] ?? null;
  }

  async canManage(guardianId: string, studentId: string): Promise<boolean> {
    if (!await this.canView(guardianId, studentId)) return false;
    const student = await this.requireStudentRow(studentId);
    return Boolean(student && !student.has_login);
  }

  async assertView(guardianId: string, studentId: string) {
    if (!await this.canView(guardianId, studentId)) {
      throw new ForbiddenException({ error: { code: 'GUARDIAN_ACCESS_DENIED', message: 'This student is not linked to your account.' } });
    }
    return this.requireStudent(studentId);
  }

  async assertManage(guardianId: string, studentId: string) {
    if (!await this.canManage(guardianId, studentId)) {
      throw new ForbiddenException({ error: { code: 'GUARDIAN_MANAGEMENT_DENIED', message: 'You can view this student but only the student manages their account.' } });
    }
    return this.requireStudent(studentId);
  }

  async addStudent(guardian: GuardianAccount, input: GuardianStudentCreateInput): Promise<GuardianStudent> {
    if (input.kind === 'existing') {
      const existing = await this.db.pool.query<StudentRow>(
        `SELECT users.id, users.email, users.first_name, users.last_name, users.display_name, users.date_of_birth,
                users.role::text AS role,
                EXISTS (SELECT 1 FROM credentials WHERE credentials.user_id = users.id) AS has_login,
                NULL AS relationship, 'pending' AS status, NULL::timestamptz AS next_lesson_at
         FROM users WHERE lower(users.email) = lower($1)`,
        [input.email],
      );
      const student = existing.rows[0];
      if (!student || student.role !== 'student') {
        throw new BadRequestException({ error: { code: 'STUDENT_ACCOUNT_NOT_FOUND', message: 'No student account exists for this email. The student must register first.' } });
      }
      if (!student.has_login) {
        throw new BadRequestException({ error: { code: 'STUDENT_NOT_LINKABLE', message: 'This student is already managed by a guardian.' } });
      }
      const category = this.ageCategory(student.date_of_birth ? new Date(student.date_of_birth) : null);
      if (category === 'adult') {
        throw new BadRequestException({ error: { code: 'STUDENT_ADULT', message: 'Adults manage their own account and cannot be linked to a guardian.' } });
      }
      if (category === 'child') {
        throw new BadRequestException({ error: { code: 'STUDENT_TOO_YOUNG', message: 'This student is under the age threshold and cannot have their own account.' } });
      }

      const current = await this.linkRow(guardian.id, student.id);
      if (current?.status === 'active') {
        throw new ConflictException({ error: { code: 'STUDENT_ALREADY_LINKED', message: 'This student is already linked to your account.' } });
      }
      if (current?.status === 'pending') {
        return this.toGuardianStudent({ ...student, relationship: current.relationship, status: 'pending' });
      }

      await this.db.pool.query(
        `INSERT INTO student_guardians (guardian_id, student_id, relationship, status)
         VALUES ($1, $2, $3, 'pending')
         ON CONFLICT (guardian_id, student_id) DO UPDATE
           SET status = 'pending', relationship = EXCLUDED.relationship, resolved_at = NULL, consented_at = NULL, terms_version = NULL`,
        [guardian.id, student.id, input.relationship ?? null],
      );
      await this.notifications.create({
        userId: student.id,
        type: 'general',
        title: 'Guardian access request',
        message: 'A parent or guardian asked to follow your lessons and schedule. Review the request in your dashboard.',
        linkUrl: null,
      }).catch(() => undefined);
      return this.toGuardianStudent({ ...student, relationship: input.relationship ?? null, status: 'pending' });
    }

    const birth = new Date(`${input.dateOfBirth}T00:00:00Z`);
    if (Number.isNaN(birth.getTime()) || birth.getTime() > Date.now()) {
      throw new BadRequestException({ error: { code: 'VALIDATION_ERROR', message: 'Enter a valid date of birth.' } });
    }
    if (this.ageCategory(birth) !== 'child') {
      throw new BadRequestException({ error: { code: 'STUDENT_OLD_ENOUGH', message: 'Students old enough to have their own account must register themselves.' } });
    }

    const guardianRow = await this.db.pool.query<{ time_zone: string; locale: string }>('SELECT time_zone, locale FROM users WHERE id = $1', [guardian.id]);
    const prefs = guardianRow.rows[0] ?? { time_zone: 'UTC', locale: 'en' };
    const syntheticEmail = `child-${randomUUID().replace(/-/g, '')}@yassmine.invalid`;
    const displayName = `${input.firstName} ${input.lastName}`;

    const { created, added } = await this.db.transaction(async (client) => {
      const user = await client.query<{ id: string }>(
        `INSERT INTO users (
           email, role, time_zone, locale, date_of_birth, terms_accepted_at, terms_version,
           first_name, last_name, display_name, learning_goal, onboarding_profile_completed_at
         )
         VALUES ($1, 'student', $2, $3, $4::date, now(), $5, $6, $7, $8, $9, now())
         RETURNING id`,
        [syntheticEmail, prefs.time_zone, prefs.locale, input.dateOfBirth, TERMS_VERSION,
         input.firstName, input.lastName, displayName, input.learningGoal ?? null],
      );
      const studentId = user.rows[0]!.id;
      const { track, schoolStage, preferredFormat, serviceIds } = input;
      const added = await this.learning.save(client, studentId, { track, schoolStage, preferredFormat, serviceIds });
      await client.query(
        `INSERT INTO student_guardians (guardian_id, student_id, relationship, status, consented_at, terms_version)
         VALUES ($1, $2, $3, 'active', now(), $4)`,
        [guardian.id, studentId, input.relationship ?? null, TERMS_VERSION],
      );
      return { created: studentId, added };
    });
    await this.learning.tellTeacher(created, added);

    const row = await this.requireStudent(created);
    const link = await this.linkRow(guardian.id, created);
    return this.toGuardianStudent({ ...row, relationship: link?.relationship ?? null, status: 'active' });
  }

  async removeStudent(guardianId: string, studentId: string) {
    const result = await this.db.pool.query(
      'DELETE FROM student_guardians WHERE guardian_id = $1 AND student_id = $2',
      [guardianId, studentId],
    );
    if (!result.rowCount) {
      throw new NotFoundException({ error: { code: 'STUDENT_NOT_LINKED', message: 'This student is not linked to your account.' } });
    }
    return { removed: true };
  }

  async studentLessons(guardianId: string, studentId: string): Promise<GuardianStudentLessonsResponse> {
    const student = await this.assertView(guardianId, studentId);
    const [upcomingLessons, pastLessons] = await Promise.all([
      this.dashboard.lessons(studentId, 'upcoming'),
      this.dashboard.lessons(studentId, 'past'),
    ]);
    const link = await this.linkRow(guardianId, studentId);
    return {
      student: this.toGuardianStudent({ ...student, relationship: link?.relationship ?? null, status: 'active' }),
      upcomingLessons,
      pastLessons,
    };
  }

  async studentNotifications(guardianId: string, studentId: string, query?: Parameters<NotificationsService['list']>[1]): Promise<NotificationsResponse> {
    await this.assertView(guardianId, studentId);
    return this.notifications.list(studentId, query);
  }

  async studentLearning(guardianId: string, studentId: string) {
    await this.assertView(guardianId, studentId);
    return this.learning.choice(studentId);
  }

  async updateStudentLearning(guardianId: string, studentId: string, input: LearningChoiceInput) {
    await this.assertManage(guardianId, studentId);
    return this.learning.update(studentId, input);
  }

  async studentLessonPage(guardianId: string, studentId: string, query: Parameters<DashboardService['studentLessonPage']>[1]) {
    await this.assertView(guardianId, studentId);
    return this.dashboard.studentLessonPage(studentId, query);
  }

  async studentProfile(guardianId: string, studentId: string): Promise<StudentDashboardProfile> {
    await this.assertManage(guardianId, studentId);
    return this.dashboard.profile({ id: studentId, email: '' });
  }

  async updateStudentProfile(guardianId: string, studentId: string, input: StudentProfileInput): Promise<StudentDashboardProfile> {
    await this.assertManage(guardianId, studentId);
    return this.dashboard.updateStudentProfile({ id: studentId, email: '' }, input);
  }

  async submitAssessment(guardianId: string, studentId: string, input: LevelAssessmentInput): Promise<LevelAssessmentResponse> {
    await this.assertManage(guardianId, studentId);
    return this.onboarding.submitAssessment({ id: studentId, email: '', role: 'student' }, input);
  }

  async studentLinks(studentId: string): Promise<StudentGuardianLink[]> {
    const result = await this.db.pool.query<{
      id: string; display_name: string | null; first_name: string | null; last_name: string | null;
      email: string; status: 'pending' | 'active' | 'declined'; created_at: Date;
    }>(
      `SELECT student_guardians.id, users.display_name, users.first_name, users.last_name, users.email,
              student_guardians.status, student_guardians.created_at
       FROM student_guardians
       JOIN users ON users.id = student_guardians.guardian_id
       WHERE student_guardians.student_id = $1 AND student_guardians.status IN ('pending', 'active')
       ORDER BY student_guardians.created_at DESC`,
      [studentId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      guardianName: row.display_name ?? [row.first_name, row.last_name].filter(Boolean).join(' ') ?? row.email,
      guardianEmail: row.email,
      status: row.status,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async respondToLink(studentId: string, linkId: string, accept: boolean): Promise<StudentGuardiansResponse> {
    const updated = await this.db.pool.query(
      `UPDATE student_guardians
       SET status = $3, resolved_at = now(), consented_at = CASE WHEN $3 = 'active' THEN now() ELSE consented_at END,
           terms_version = CASE WHEN $3 = 'active' THEN $4 ELSE terms_version END
       WHERE id = $1 AND student_id = $2 AND status = 'pending'`,
      [linkId, studentId, accept ? 'active' : 'declined', TERMS_VERSION],
    );
    if (!updated.rowCount) {
      throw new NotFoundException({ error: { code: 'GUARDIAN_LINK_NOT_FOUND', message: 'This guardian request is no longer pending.' } });
    }
    return { guardians: await this.studentLinks(studentId) };
  }
}
