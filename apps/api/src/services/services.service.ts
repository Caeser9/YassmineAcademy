import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { classFormats, schoolStages, type ClassFormat, type SchoolStage, type ServiceCatalogueResponse, type ServiceInput, type SupportPricesInput } from '@yassmine/shared';
import { Database } from '../db/database';

const isNameTaken = (error: unknown) => (error as { constraint?: string } | null)?.constraint === 'services_active_name';
const notFound = () => new NotFoundException({ error: { code: 'SERVICE_NOT_FOUND', message: 'Service not found.' } });

/** English course services and the price of one session, per student. Prices are never overwritten. */
@Injectable()
export class ServicesService {
  constructor(@Inject(Database) private readonly db: Database) {}

  async catalogue(): Promise<ServiceCatalogueResponse> {
    const [services, prices, waiting] = await Promise.all([
      this.db.pool.query<{ id: string; name: string; description: string; archived_at: Date | null }>(
        'SELECT id, name, description, archived_at FROM services ORDER BY archived_at IS NOT NULL, created_at, name',
      ),
      this.db.pool.query<{ service_id: string | null; school_stage: SchoolStage | null; format: ClassFormat; amount_millimes: number | null }>(
        `SELECT DISTINCT ON (service_id, session_prices.school_stage, session_prices.format)
                service_id, session_prices.school_stage::text AS school_stage, session_prices.format::text AS format, amount_millimes
         FROM session_prices ORDER BY service_id, session_prices.school_stage, session_prices.format, id DESC`,
      ),
      this.db.pool.query<{ service_id: string | null; school_stage: SchoolStage | null; format: ClassFormat | null; total: number }>(
        `SELECT student_services.service_id, NULL AS school_stage, users.preferred_format::text AS format, count(*)::int AS total
         FROM student_services JOIN users ON users.id = student_services.student_id
         WHERE users.track = 'training' AND NOT EXISTS (
           SELECT 1 FROM class_members JOIN classes ON classes.id = class_members.class_id
           WHERE class_members.student_id = users.id AND class_members.left_at IS NULL AND classes.service_id = student_services.service_id)
         GROUP BY student_services.service_id, users.preferred_format
         UNION ALL
         SELECT NULL, users.school_stage::text, NULL, count(*)::int
         FROM users WHERE users.role = 'student' AND users.track = 'support' AND NOT EXISTS (
           SELECT 1 FROM class_members WHERE class_members.student_id = users.id AND class_members.left_at IS NULL)
         GROUP BY users.school_stage`,
      ),
    ]);
    const servicePrice = (id: string, format: ClassFormat) => prices.rows.find((price) => price.service_id === id && price.format === format)?.amount_millimes ?? null;
    const stagePrice = (stage: SchoolStage) => prices.rows.find((price) => price.school_stage === stage)?.amount_millimes ?? null;
    const waitingFor = (id: string, format: ClassFormat) => waiting.rows.find((row) => row.service_id === id && row.format === format)?.total ?? 0;
    return {
      services: services.rows.map((service) => ({
        id: service.id, name: service.name, description: service.description, archived: service.archived_at !== null,
        prices: { group: servicePrice(service.id, 'group'), individual: servicePrice(service.id, 'individual') },
        waiting: { group: waitingFor(service.id, 'group'), individual: waitingFor(service.id, 'individual') },
      })),
      supportPrices: Object.fromEntries(schoolStages.map((stage) => [stage, stagePrice(stage)])) as ServiceCatalogueResponse['supportPrices'],
      supportWaiting: Object.fromEntries(schoolStages.map((stage) => [stage, waiting.rows.find((row) => row.school_stage === stage)?.total ?? 0])) as ServiceCatalogueResponse['supportWaiting'],
    };
  }

  /** Refuses a service that is archived or not offered in this format. */
  async assertOffered(serviceId: string, format: ClassFormat) {
    const service = (await this.catalogue()).services.find((candidate) => candidate.id === serviceId);
    if (!service || service.archived || service.prices[format] === null) {
      throw new BadRequestException({ error: { code: 'SERVICE_NOT_AVAILABLE', message: 'This service is not offered in this format.' } });
    }
  }

  private async transaction(work: (client: PoolClient) => Promise<void>) {
    const client = await this.db.pool.connect();
    try {
      await client.query('BEGIN');
      await work(client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      if (isNameTaken(error)) throw new ConflictException({ error: { code: 'SERVICE_NAME_TAKEN', message: 'An active service already has this name.' } });
      throw error;
    } finally {
      client.release();
    }
    return this.catalogue();
  }

  /** Adds a price row only when the amount really changes, so the history stays meaningful. */
  private async setServicePrices(client: PoolClient, serviceId: string, prices: ServiceInput['prices']) {
    for (const format of classFormats) {
      await client.query(
        `INSERT INTO session_prices (service_id, format, amount_millimes)
         SELECT $1::uuid, $2::class_format, $3::int
         WHERE (SELECT amount_millimes FROM session_prices WHERE service_id = $1::uuid AND format = $2::class_format ORDER BY id DESC LIMIT 1)
               IS DISTINCT FROM $3::int`,
        [serviceId, format, prices[format]],
      );
    }
  }

  create(input: ServiceInput) {
    return this.transaction(async (client) => {
      const created = await client.query<{ id: string }>('INSERT INTO services (name, description) VALUES ($1, $2) RETURNING id', [input.name, input.description]);
      await this.setServicePrices(client, created.rows[0]!.id, input.prices);
    });
  }

  update(serviceId: string, input: ServiceInput) {
    return this.transaction(async (client) => {
      // The row lock also serializes two price changes on the same service.
      const updated = await client.query('UPDATE services SET name = $2, description = $3 WHERE id = $1', [serviceId, input.name, input.description]);
      if (!updated.rowCount) throw notFound();
      await this.setServicePrices(client, serviceId, input.prices);
    });
  }

  setArchived(serviceId: string, archived: boolean) {
    return this.transaction(async (client) => {
      const updated = await client.query('UPDATE services SET archived_at = CASE WHEN $2::boolean THEN COALESCE(archived_at, now()) END WHERE id = $1', [serviceId, archived]);
      if (!updated.rowCount) throw notFound();
    });
  }

  updateSupportPrices(input: SupportPricesInput) {
    return this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('support-session-prices'))");
      for (const stage of schoolStages) {
        await client.query(
          `INSERT INTO session_prices (school_stage, format, amount_millimes)
           SELECT $1::school_stage, 'group'::class_format, $2::int
           WHERE (SELECT amount_millimes FROM session_prices WHERE school_stage = $1::school_stage ORDER BY id DESC LIMIT 1) IS DISTINCT FROM $2::int`,
          [stage, input[stage]],
        );
      }
    });
  }
}
