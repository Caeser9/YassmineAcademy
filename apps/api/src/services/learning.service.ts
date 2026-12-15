import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { ApiError, ClassFormat, LearningChoiceInput, LearningChoiceResponse, LearningOptionsResponse, SchoolStage, StudentTrack } from '@yassmine/shared';
import { Database } from '../db/database';
import { ClassMessagesService } from '../classes/class-messages.service';
import { ServicesService } from './services.service';

/** What a student wants to learn: the track, then a school level, or a format and one or more services. */
@Injectable()
export class LearningService {
  constructor(@Inject(Database) private readonly db: Database, @Inject(ServicesService) private readonly services: ServicesService,
    @Inject(ClassMessagesService) private readonly messages: ClassMessagesService) {}

  /** The active services and the current prices, for students and guardians. */
  async options(): Promise<LearningOptionsResponse> {
    const catalogue = await this.services.catalogue();
    return {
      services: catalogue.services.filter((service) => !service.archived).map(({ id, name, description, prices }) => ({ id, name, description, prices })),
      supportPrices: catalogue.supportPrices,
    };
  }

  async choice(studentId: string): Promise<LearningChoiceResponse> {
    const [student, services] = await Promise.all([
      this.db.pool.query<{ track: StudentTrack | null; school_stage: SchoolStage | null; preferred_format: ClassFormat | null }>(
        'SELECT track::text AS track, school_stage::text AS school_stage, preferred_format::text AS preferred_format FROM users WHERE id = $1', [studentId],
      ),
      this.db.pool.query<{ id: string; name: string }>(
        `SELECT services.id, services.name FROM student_services JOIN services ON services.id = student_services.service_id
         WHERE student_services.student_id = $1 ORDER BY services.created_at, services.name`, [studentId],
      ),
    ]);
    const row = student.rows[0];
    return { track: row?.track ?? null, schoolStage: row?.school_stage ?? null, preferredFormat: row?.preferred_format ?? null, services: services.rows };
  }

  /**
   * Saves the choice inside the caller's transaction. Returns the services that are new for the
   * student (none for school support), or null when nothing new is wanted: the caller passes it to
   * `tellTeacher` once the transaction is committed.
   */
  async save(client: PoolClient, studentId: string, input: LearningChoiceInput): Promise<string[] | null> {
    const training = input.track === 'training';
    const current = await client.query<{ track: StudentTrack | null; school_stage: SchoolStage | null; preferred_format: ClassFormat | null; services: string[]; in_class: boolean }>(
      `SELECT track::text AS track, school_stage::text AS school_stage, preferred_format::text AS preferred_format,
              ARRAY(SELECT service_id FROM student_services WHERE student_id = users.id) AS services,
              EXISTS (SELECT 1 FROM class_members WHERE student_id = users.id AND left_at IS NULL) AS in_class
       FROM users WHERE id = $1 FOR UPDATE`, [studentId],
    );
    const row = current.rows[0];
    if (row?.in_class && row.track !== input.track) {
      throw new ConflictException({ error: { code: 'STUDENT_IN_CLASS', message: 'There is an active class. Ask the teacher before changing between school support and the English course.' } });
    }
    const serviceIds = training ? [...new Set(input.serviceIds ?? [])] : [];
    if (training) {
      const offered = new Set((await this.options()).services.filter((service) => service.prices[input.preferredFormat!] !== null).map((service) => service.id));
      // A service already taught to the student stays valid even when it is archived or no longer offered in the new format.
      const kept = await client.query<{ service_id: string }>(
        `SELECT classes.service_id FROM class_members JOIN classes ON classes.id = class_members.class_id
         WHERE class_members.student_id = $1 AND class_members.left_at IS NULL AND classes.service_id IS NOT NULL`, [studentId],
      );
      for (const { service_id } of kept.rows) offered.add(service_id);
      if (serviceIds.some((id) => !offered.has(id))) {
        const message = 'One of these services is no longer offered in this format. Choose again.';
        throw new BadRequestException({ error: { code: 'SERVICE_NOT_AVAILABLE', message, fields: { serviceIds: [message] } } } satisfies ApiError);
      }
    }
    // Leaving a class is the teacher's decision, so its service cannot be dropped from here.
    const taught = await client.query<{ name: string }>(
      `SELECT services.name FROM class_members JOIN classes ON classes.id = class_members.class_id JOIN services ON services.id = classes.service_id
       WHERE class_members.student_id = $1 AND class_members.left_at IS NULL AND services.id <> ALL($2::uuid[]) ORDER BY services.name`, [studentId, serviceIds],
    );
    if (taught.rows.length) {
      throw new ConflictException({ error: { code: 'STUDENT_IN_CLASS', message: `There is an active class for ${taught.rows.map((service) => service.name).join(', ')}. Ask the teacher before removing this service.` } });
    }
    await client.query('UPDATE users SET track = $2, school_stage = $3, preferred_format = $4 WHERE id = $1',
      [studentId, input.track, training ? null : input.schoolStage, training ? input.preferredFormat : null]);
    await client.query('DELETE FROM student_services WHERE student_id = $1 AND service_id <> ALL($2::uuid[])', [studentId, serviceIds]);
    await client.query('INSERT INTO student_services (student_id, service_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [studentId, serviceIds]);
    // A request for a group that no longer matches the choice would only confuse the teacher.
    await client.query(
      `UPDATE class_requests SET status = 'cancelled', resolved_at = now() FROM classes
       WHERE classes.id = class_requests.class_id AND class_requests.student_id = $1 AND class_requests.status = 'pending'
         AND NOT CASE WHEN $2 = 'support' THEN classes.track = 'support' AND classes.school_stage::text = $3
                      ELSE classes.track = 'training' AND classes.format::text = $4 AND classes.service_id = ANY($5::uuid[]) END`,
      [studentId, input.track, input.schoolStage ?? null, input.preferredFormat ?? null, serviceIds],
    );
    if (!training) return row?.track !== 'support' || (row.school_stage !== input.schoolStage && !row.in_class) ? [] : null;
    const added = row?.preferred_format === input.preferredFormat ? serviceIds.filter((id) => !row!.services.includes(id)) : serviceIds;
    return added.length ? added : null;
  }

  /** Call after the transaction of `save`, with what it returned. */
  async tellTeacher(studentId: string, added: string[] | null) {
    if (added) await this.messages.waiting(studentId, added);
  }

  async update(studentId: string, input: LearningChoiceInput) {
    await this.tellTeacher(studentId, await this.db.transaction((client) => this.save(client, studentId, input)));
    return this.choice(studentId);
  }
}
