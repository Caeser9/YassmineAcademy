import { Inject, Injectable, Logger } from '@nestjs/common';
import { formatDinars, LESSON_JOIN_LEAD_MINUTES } from '@yassmine/shared';
import { EmailService } from '../auth/email.service';
import { Database } from '../db/database';
import { NotificationsService } from '../notifications/notifications.service';
import { HOMEWORK_COLUMNS, lacksCredit, type HomeworkRow } from '../lesson/lesson.queries';
import { studentName } from './student-sql';

const days = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const levels: Record<string, string> = { beginner: 'débutant', elementary: 'élémentaire', intermediate: 'intermédiaire', upper_intermediate: 'intermédiaire avancé', advanced: 'avancé' };
const webUrl = () => (process.env.WEB_PUBLIC_URL?.trim() || 'http://localhost:3000').replace(/\/$/, '');
const stages: Record<string, string> = { primary: 'primaire', middle: 'collège', secondary: 'secondaire', baccalaureate: 'baccalauréat' };

/** The price of one session of a class: the latest price of its service and format, or of its school level. */
export const classPriceSql = `(SELECT amount_millimes FROM session_prices
  WHERE (classes.track = 'training' AND session_prices.service_id = classes.service_id AND session_prices.format = classes.format)
     OR (classes.track = 'support' AND session_prices.school_stage = classes.school_stage)
  ORDER BY session_prices.id DESC LIMIT 1)`;

/**
 * Tells students and the teacher what happens with groups. Always called after the
 * change is saved: a message that cannot be sent is logged and never undoes the change.
 */
@Injectable()
export class ClassMessagesService {
  private readonly logger = new Logger(ClassMessagesService.name);

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(EmailService) private readonly email: EmailService,
  ) {}

  /** The details a family needs: what, when and how much. */
  private async describe(classId: string) {
    const result = await this.db.pool.query<{
      name: string; service_name: string | null; level: string | null; school_stage: string | null; track: string; starts_on: string; price: number | null; time_zone: string;
      slots: { weekday: number; start: string; minutes: number }[] | null;
    }>(
      `SELECT classes.name, services.name AS service_name, classes.level, classes.school_stage::text AS school_stage, classes.track::text AS track,
              to_char(classes.starts_on, 'DD/MM/YYYY') AS starts_on, ${classPriceSql} AS price, teacher_profiles.time_zone,
              (SELECT json_agg(json_build_object('weekday', weekday, 'start', to_char(start_time, 'HH24:MI'), 'minutes', duration_minutes) ORDER BY weekday, start_time)
                 FROM class_schedule_slots WHERE class_id = classes.id) AS slots
       FROM classes JOIN teacher_profiles ON teacher_profiles.id = classes.teacher_id LEFT JOIN services ON services.id = classes.service_id
       WHERE classes.id = $1`, [classId],
    );
    const row = result.rows[0];
    if (!row) return null;
    const subject = row.track === 'support' ? `Soutien scolaire, ${stages[row.school_stage ?? ''] ?? ''}` : `${row.service_name ?? "Cours d'anglais"}, ${row.level ? `niveau ${levels[row.level]}` : 'tous niveaux'}`;
    const times = (row.slots ?? []).map((slot) => `${days[slot.weekday]} à ${slot.start} (${slot.minutes} min)`).join(', ');
    return {
      name: row.name,
      lines: [
        subject,
        `Séances : ${times}, heure de ${row.time_zone}`,
        `Début de la classe : ${row.starts_on}`,
        ...(row.price === null ? [] : [`Prix : ${formatDinars(row.price)} par séance`]),
      ],
    };
  }

  /** A notification for everyone who manages the space of this teacher. The emails go to the main account only. */
  private async tellTeachers(teacherUserId: string, notification: Omit<Parameters<NotificationsService['create']>[0], 'userId'>) {
    const accounts = await this.db.pool.query<{ user_id: string }>(
      'SELECT user_id FROM teacher_access WHERE teacher_id = (SELECT mine.teacher_id FROM teacher_access mine WHERE mine.user_id = $1)', [teacherUserId],
    );
    for (const account of accounts.rows) await this.notifications.create({ ...notification, userId: account.user_id });
  }

  /** A notification and an email for each student. */
  private async tellStudents(studentIds: string[], title: string, lines: string[], linkUrl?: string, lessonId?: string) {
    if (!studentIds.length) return;
    const contacts = await this.db.pool.query<{ id: string; name: string; email: string }>(
      `SELECT users.id, ${studentName} AS name, users.email FROM users WHERE users.id = ANY($1::uuid[])`, [studentIds],
    );
    for (const contact of contacts.rows) {
      await this.notifications.create({ userId: contact.id, lessonId, type: lessonId ? 'lesson_update' : 'general', title, message: lines.join('\n').slice(0, 1000), linkUrl });
      await this.email.sendUpdate(contact.email, title, contact.name, lines);
    }
  }

  private async safely(work: () => Promise<void>) {
    try { await work(); } catch (error) { this.logger.error(`Class message failed: ${error instanceof Error ? error.message : 'Unknown'}`); }
  }

  private async creditLabel(pocket: { service_id: string | null; school_stage: string | null; format: string }) {
    if (!pocket.service_id) return this.subjectLabel(null, pocket.school_stage, pocket.format);
    const service = await this.db.pool.query<{ name: string }>('SELECT name FROM services WHERE id = $1', [pocket.service_id]);
    return this.subjectLabel(service.rows[0]?.name ?? "Cours d'anglais", null, pocket.format);
  }

  /** "Speaking Club, en groupe" or "Soutien scolaire, collège". */
  subjectLabel(serviceName: string | null, schoolStage: string | null, format: string) {
    return serviceName ? `${serviceName}, ${format === 'individual' ? 'en individuel' : 'en groupe'}` : `Soutien scolaire, ${stages[schoolStage ?? ''] ?? ''}`;
  }

  /** A proof joined after the declaration: told in the platform only. */
  proofAdded(studentId: string, payment: string) {
    return this.safely(async () => {
      const result = await this.db.pool.query<{ teacher_id: string; name: string }>(
        `SELECT teacher_profiles.user_id AS teacher_id, ${studentName} AS name FROM users CROSS JOIN teacher_profiles
         WHERE users.id = $1 AND teacher_profiles.is_default AND teacher_profiles.user_id IS NOT NULL`, [studentId],
      );
      const row = result.rows[0];
      if (row) await this.tellTeachers(row.teacher_id, { type: 'general', title: `Justificatif de paiement ajouté : ${row.name}`.slice(0, 160), message: payment, linkUrl: `${webUrl()}/teacher/dashboard/payments` });
    });
  }

  /** Tells the teacher that a family says it paid. */
  paymentDeclared(studentId: string, lines: string[]) {
    return this.safely(async () => {
      const result = await this.db.pool.query<{ id: string; email: string; teacher_name: string; student_name: string }>(
        `SELECT teacher.id, teacher.email, teacher_profiles.display_name AS teacher_name, (SELECT ${studentName} FROM users WHERE users.id = $1) AS student_name
         FROM teacher_profiles JOIN users teacher ON teacher.id = teacher_profiles.user_id WHERE teacher_profiles.is_default`, [studentId],
      );
      const row = result.rows[0];
      if (!row) return;
      const title = `Paiement à confirmer : ${row.student_name}`.slice(0, 160);
      await this.tellTeachers(row.id, { type: 'general', title, message: lines.join('\n').slice(0, 1000), linkUrl: `${webUrl()}/teacher/dashboard/payments` });
      await this.email.sendUpdate(row.email, title, row.teacher_name, lines);
    });
  }

  /** Tells the family what the teacher answered. */
  paymentAnswered(studentId: string, title: string, lines: string[]) {
    return this.safely(() => this.tellStudents([studentId], title, lines, `${webUrl()}/dashboard/payments`));
  }

  /** After a session is counted: only tells the family when the credits are about to run out, or just did. */
  balance(studentId: string, pocket: { service_id: string | null; school_stage: string | null; format: string }, left: number) {
    return this.safely(async () => {
      if (left > 1 || left < -1) return;
      const label = await this.creditLabel(pocket);
      const line = left === 1 ? 'Il vous reste 1 séance.' : left === 0 ? "Vous n'avez plus de séance d'avance : réglez la suite pour pouvoir rejoindre la prochaine séance." : 'Votre dernière séance reste à régler.';
      await this.tellStudents([studentId], `Crédits : ${label}`.slice(0, 160), [line, 'Pour ajouter des séances, ouvrez la page « Paiements » de votre espace.'], `${webUrl()}/dashboard/payments`);
    });
  }

  creditsAdded(studentId: string, pocket: { service_id: string | null; school_stage: string | null; format: string }, sessions: number, left: number) {
    return this.safely(async () => {
      const label = await this.creditLabel(pocket);
      await this.tellStudents([studentId], `Séances ajoutées : ${label}`.slice(0, 160), [`Séances ajoutées : ${sessions}`, `Solde actuel : ${left}`]);
    });
  }

  private async lessonText(lessonId: string) {
    const result = await this.db.pool.query<{ class_name: string; starts_at: Date; time_zone: string }>(
      `SELECT classes.name AS class_name, lessons.starts_at, teacher_profiles.time_zone FROM lessons JOIN classes ON classes.id = lessons.class_id
       JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id WHERE lessons.id = $1`, [lessonId],
    );
    const row = result.rows[0];
    return row ? { name: row.class_name, when: new Intl.DateTimeFormat('fr-FR', { timeZone: row.time_zone, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(row.starts_at) } : null;
  }

  /**
   * Reminds a student of a session, 24 hours ("day") or 1 hour ("hour") before. The meeting link
   * is never in it: it would open too early, and not at all for a student without credit.
   */
  reminder(lessonId: string, studentId: string, kind: 'day' | 'hour') {
    return this.safely(async () => {
      const result = await this.db.pool.query<{ class_name: string | null; starts_at: Date; time_zone: string; free_until: Date; can_be_free: boolean; without_credit: boolean }>(
        `SELECT classes.name AS class_name, lessons.starts_at, teacher_profiles.time_zone,
                lessons.starts_at - teacher_profiles.cancellation_notice_hours * interval '1 hour' AS free_until,
                (lessons.class_id IS NOT NULL AND lessons.uses_credits) AS can_be_free, ${lacksCredit('$2::uuid')} AS without_credit
         FROM lessons JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id LEFT JOIN classes ON classes.id = lessons.class_id
         WHERE lessons.id = $1`, [lessonId, studentId],
      );
      const row = result.rows[0];
      if (!row) return;
      const format = (date: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('fr-FR', { timeZone: row.time_zone, hourCycle: 'h23', ...options }).format(date);
      const full = (date: Date) => format(date, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
      const day = (date: Date) => format(date, { dateStyle: 'short' });
      const time = format(row.starts_at, { hour: '2-digit', minute: '2-digit' });
      const name = row.class_name ?? 'votre cours';
      const when = day(row.starts_at) === day(new Date()) ? "aujourd'hui" : 'demain';
      const title = `Rappel : ${name}, ${when} à ${time}`.slice(0, 160);
      await this.tellStudents([studentId], title, [
        `Votre séance ${kind === 'hour' ? "commence dans moins d'une heure" : `a lieu ${when}`} : ${full(row.starts_at)} (heure de ${row.time_zone.split('/').pop()!.replace(/_/g, ' ')}).`,
        ...(row.without_credit
          ? ["Vous n'avez plus de séance d'avance : sans paiement confirmé, vous ne pourrez pas la rejoindre.", 'Déclarez votre paiement dans votre espace, page « Paiements », ou contactez votre professeur.']
          : [`Le bouton « Rejoindre la séance » s'active ${LESSON_JOIN_LEAD_MINUTES} minutes avant le début, dans votre espace.`]),
        ...(kind === 'day' && row.can_be_free && row.free_until > new Date()
          ? [`Si vous ne pouvez pas venir, annoncez votre absence avant le ${full(row.free_until)} : la séance ne sera pas comptée.`] : []),
      ], `${webUrl()}/dashboard/${row.without_credit ? 'payments' : `lessons/${lessonId}`}`, lessonId);
    });
  }

  /** Reminds a student of the homework due soon and not confirmed yet: one message for all of it. */
  homeworkReminder(studentId: string, homeworkIds: string[]) {
    return this.safely(async () => {
      const result = await this.db.pool.query<{ title: string; class_name: string | null; due: Date; today: boolean }>(
        `SELECT lesson_homework.title, classes.name AS class_name, lesson_homework.due_at::timestamp AT TIME ZONE 'UTC' AS due,
                lesson_homework.due_at = (now() AT TIME ZONE teacher_profiles.time_zone)::date AS today
         FROM lesson_homework JOIN teacher_profiles ON teacher_profiles.id = lesson_homework.teacher_id
         JOIN lessons ON lessons.id = lesson_homework.lesson_id LEFT JOIN classes ON classes.id = lessons.class_id
         WHERE lesson_homework.id = ANY($1::uuid[]) AND lesson_homework.student_id = $2 ORDER BY lesson_homework.due_at, lesson_homework.created_at`, [homeworkIds, studentId],
      );
      const rows = result.rows;
      if (!rows.length) return;
      const date = (due: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(due);
      const when = rows.every((row) => row.today) ? "aujourd'hui" : rows.some((row) => row.today) ? 'bientôt' : 'demain';
      const title = rows.length === 1 ? `Rappel : devoir à finir ${when} (${rows[0]!.title})` : `Rappel : ${rows.length} devoirs à finir ${when}`;
      await this.tellStudents([studentId], title.slice(0, 160), [
        ...rows.map((row) => `« ${row.title} »${row.class_name ? `, ${row.class_name}` : ''} : à finir au plus tard ${date(row.due)}.`),
        'Quand c\'est fait, confirmez-le dans votre espace, page « Devoirs », avec le bouton « Marquer comme terminé ».',
      ], `${webUrl()}/dashboard/homework`);
    });
  }

  /** Tells the teacher that a student confirmed a homework: in the platform only. */
  homeworkDone(homeworkId: string) {
    return this.safely(async () => {
      const result = await this.db.pool.query<HomeworkRow & { teacher_id: string | null; lesson_id: string; class_name: string | null; student_name: string }>(
        `SELECT ${HOMEWORK_COLUMNS}, teacher_profiles.user_id AS teacher_id, lesson_homework.lesson_id, classes.name AS class_name, ${studentName} AS student_name
         FROM lesson_homework JOIN teacher_profiles ON teacher_profiles.id = lesson_homework.teacher_id JOIN users ON users.id = lesson_homework.student_id
         JOIN lessons ON lessons.id = lesson_homework.lesson_id LEFT JOIN classes ON classes.id = lessons.class_id WHERE lesson_homework.id = $1`, [homeworkId],
      );
      const row = result.rows[0];
      if (!row?.teacher_id) return;
      const state = row.on_time === null ? 'Devoir fait' : row.on_time ? 'Devoir fait à temps' : 'Devoir fait en retard';
      await this.tellTeachers(row.teacher_id, { lessonId: row.lesson_id, type: 'lesson_update', title: `${state} : ${row.student_name}`.slice(0, 160),
        message: [`« ${row.title} »`, ...(row.class_name ? [row.class_name] : [])].join('\n'), linkUrl: `${webUrl()}/teacher/dashboard/lessons/${row.lesson_id}`,
      });
    });
  }

  /** Sent instead of the meeting link to the students without credit. */
  lockedOut(lessonId: string, studentIds: string[]) {
    return this.safely(async () => {
      const lesson = studentIds.length ? await this.lessonText(lessonId) : null;
      if (lesson) await this.tellStudents(studentIds, `Paiement nécessaire : ${lesson.name}`.slice(0, 160), [
        `La séance du ${lesson.when} commence, mais vous n'avez plus de séance d'avance : vous ne pouvez pas la rejoindre pour le moment.`,
        'Déclarez votre paiement dans votre espace, page « Paiements », ou contactez votre professeur.',
      ], `${webUrl()}/dashboard/payments`);
    });
  }

  /** The teacher lets a student without credit join one session. */
  joinAllowed(lessonId: string, studentId: string) {
    return this.safely(async () => {
      const lesson = await this.lessonText(lessonId);
      if (lesson) await this.tellStudents([studentId], `Accès autorisé : ${lesson.name}`.slice(0, 160), [`Votre professeur vous autorise à rejoindre la séance du ${lesson.when}.`, 'Cette séance reste à régler.'], `${webUrl()}/dashboard/lessons/${lessonId}`);
    });
  }

  /** Tells the teacher that a student will miss a session, or comes after all. */
  absence(lessonId: string, studentId: string, change: { absent: boolean; counted: boolean; reason: string | null; email: boolean }) {
    return this.safely(async () => {
      const result = await this.db.pool.query<{ teacher_id: string; email: string; teacher_name: string; class_name: string; starts_at: Date; time_zone: string; student_name: string }>(
        `SELECT teacher.id AS teacher_id, teacher.email, teacher_profiles.display_name AS teacher_name, classes.name AS class_name, lessons.starts_at, teacher_profiles.time_zone,
                (SELECT ${studentName} FROM users WHERE users.id = $2) AS student_name
         FROM lessons JOIN classes ON classes.id = lessons.class_id JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id
         JOIN users teacher ON teacher.id = teacher_profiles.user_id WHERE lessons.id = $1`, [lessonId, studentId],
      );
      const row = result.rows[0];
      if (!row) return;
      const when = new Intl.DateTimeFormat('fr-FR', { timeZone: row.time_zone, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(row.starts_at);
      const title = `${change.absent ? 'Absence annoncée' : 'Absence annulée'} : ${row.student_name}`.slice(0, 160);
      const lines = [
        `${row.class_name}, ${when}`,
        ...(change.absent ? [change.counted ? 'Annoncée trop tard : la séance est comptée.' : "Annoncée à temps : la séance n'est pas comptée."] : ["L'élève viendra finalement."]),
        ...(change.reason ? [`Motif : ${change.reason}`] : []),
      ];
      await this.tellTeachers(row.teacher_id, { lessonId, type: 'lesson_update', title, message: lines.join('\n').slice(0, 1000), linkUrl: `${webUrl()}/teacher/dashboard/lessons/${lessonId}` });
      if (change.email) await this.email.sendUpdate(row.email, title, row.teacher_name, lines);
    });
  }

  added(classId: string, studentIds: string[]) {
    return this.safely(async () => {
      const details = studentIds.length ? await this.describe(classId) : null;
      if (details) await this.tellStudents(studentIds, `Inscription confirmée : ${details.name}`.slice(0, 160), details.lines);
    });
  }

  declined(classId: string, studentId: string) {
    return this.safely(async () => {
      const details = await this.describe(classId);
      if (details) await this.tellStudents([studentId], `Demande non retenue : ${details.name}`.slice(0, 160), ["Votre professeur ne peut pas vous accueillir dans ce groupe. Vous pouvez choisir un autre groupe ou indiquer vos disponibilités dans votre espace."]);
    });
  }

  closed(classId: string, studentIds: string[]) {
    return this.safely(async () => {
      const details = studentIds.length ? await this.describe(classId) : null;
      if (details) await this.tellStudents(studentIds, `Groupe indisponible : ${details.name}`.slice(0, 160), ["Ce groupe a changé ou n'est plus ouvert, votre demande est annulée. Vous pouvez choisir un autre groupe dans votre espace."]);
    });
  }

  private studentLink(studentId: string) {
    return `${webUrl()}/teacher/dashboard/students/${studentId}`;
  }

  /**
   * Tells the teacher that a student now waits for a class: `serviceIds` are the services just
   * chosen (empty for school support). Those already taught to the student are left out.
   */
  waiting(studentId: string, serviceIds: string[]) {
    return this.safely(async () => {
      const result = await this.db.pool.query<{ teacher_id: string; name: string; track: string; format: string | null; school_stage: string | null; level: string | null; goal: string | null; services: string[] }>(
        `SELECT teacher_profiles.user_id AS teacher_id, ${studentName} AS name, users.track::text AS track, users.preferred_format::text AS format,
                users.school_stage::text AS school_stage, level_assessments.estimated_level AS level, users.learning_goal AS goal,
                ARRAY(SELECT services.name FROM student_services JOIN services ON services.id = student_services.service_id
                      WHERE student_services.student_id = users.id AND services.id = ANY($2::uuid[]) AND NOT EXISTS (
                        SELECT 1 FROM class_members JOIN classes ON classes.id = class_members.class_id
                        WHERE class_members.student_id = users.id AND class_members.left_at IS NULL AND classes.service_id = services.id)
                      ORDER BY services.created_at, services.name) AS services
         FROM users CROSS JOIN teacher_profiles LEFT JOIN level_assessments ON level_assessments.user_id = users.id
         WHERE users.id = $1 AND teacher_profiles.is_default AND teacher_profiles.user_id IS NOT NULL`, [studentId, serviceIds],
      );
      const row = result.rows[0];
      if (!row || (row.track === 'training' && !row.services.length)) return;
      const wants = row.track === 'support'
        ? `Soutien scolaire, ${stages[row.school_stage ?? ''] ?? ''}`
        : `${row.services.join(', ')}, ${row.format === 'individual' ? 'en individuel' : 'en groupe'}`;
      const title = `Élève en attente : ${row.name}`.slice(0, 160);
      const message = [`Demande : ${wants}`, `Niveau d'anglais estimé : ${row.level ? levels[row.level] : 'test pas encore passé'}`, ...(row.goal ? [`Objectif : ${row.goal}`] : [])].join('\n').slice(0, 1000);
      // A student who changes their mind back and forth does not fill the list.
      const repeated = await this.db.pool.query("SELECT 1 FROM notifications WHERE user_id = $1 AND link_url = $2 AND message = $3 AND created_at > now() - interval '1 day' LIMIT 1", [row.teacher_id, this.studentLink(studentId), message]);
      if (!repeated.rowCount) await this.tellTeachers(row.teacher_id, { type: 'general', title, message, linkUrl: this.studentLink(studentId) });
    });
  }

  /** Tells the teacher about a new request, in the platform and by email. */
  requested(classId: string, studentId: string, message: string | null) {
    return this.safely(async () => {
      const result = await this.db.pool.query<{ teacher_id: string; email: string; teacher_name: string; class_name: string; student_name: string; level: string | null }>(
        `SELECT teacher.id AS teacher_id, teacher.email, teacher_profiles.display_name AS teacher_name, classes.name AS class_name, level_assessments.estimated_level AS level,
                (SELECT ${studentName} FROM users WHERE users.id = $2) AS student_name
         FROM classes JOIN teacher_profiles ON teacher_profiles.id = classes.teacher_id JOIN users teacher ON teacher.id = teacher_profiles.user_id
         LEFT JOIN level_assessments ON level_assessments.user_id = $2
         WHERE classes.id = $1`, [classId, studentId],
      );
      const row = result.rows[0];
      if (!row) return;
      const title = `Nouvelle demande : ${row.student_name} pour ${row.class_name}`.slice(0, 160);
      const lines = [
        `${row.student_name} demande à rejoindre « ${row.class_name} ».`,
        `Niveau d'anglais estimé : ${row.level ? levels[row.level] : 'test pas encore passé'}`,
        ...(message ? [`Message : ${message}`] : []),
        "Acceptez ou refusez la demande depuis l'accueil ou la page Classes.",
      ];
      await this.tellTeachers(row.teacher_id, { type: 'general', title, message: lines.join('\n').slice(0, 1000), linkUrl: this.studentLink(studentId) });
      await this.email.sendUpdate(row.email, title, row.teacher_name, lines);
    });
  }
}
