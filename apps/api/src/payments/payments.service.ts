import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import {
  formatDinars, paymentMethodKinds,
  type ClassFormat, type CreditBalance, type PaymentConfirmInput, type PaymentDeclareInput, type PaymentListResponse, type PaymentMethod, type PaymentMethodKind,
  type PaymentMethodsInput, type PaymentRecordInput, type PaymentStatus, type PaymentView, type SchoolStage, type TeacherPaymentListResponse, type paymentListQuerySchema,
} from '@yassmine/shared';
import { SqlFilter, pageWindow } from '../common/list-query';
import { ClassMessagesService } from '../classes/class-messages.service';
import { studentName } from '../classes/student-sql';
import { CreditsService } from '../credits/credits.service';
import { Database } from '../db/database';
import { proofFormat, readProof, removeProof, storeProof } from './proof-files';
import { receiptPdf } from './receipt';

type ListQuery = ReturnType<typeof paymentListQuerySchema.parse>;
type Target = { serviceId?: string | null; schoolStage?: SchoolStage | null; format: ClassFormat };
type PaymentRow = {
  id: string; student_id: string; student_name: string; service_name: string | null; school_stage: SchoolStage | null; format: ClassFormat; sessions: number;
  amount_millimes: number; method: PaymentMethodKind; reference: string | null; paid_on: string; by_student: boolean; status: PaymentStatus; reason: string | null;
  receipt_number: number | null; created_at: Date; confirmed_at: Date | null; has_proof: boolean;
};

/** Too many unanswered declarations only hide the real ones from the teacher. */
const MAX_PENDING = 5;
const methodNames: Record<PaymentMethodKind, string> = { cash: 'Espèces', postal_order: 'Mandat postal', bank_transfer: 'Virement bancaire', d17: 'D17', flouci: 'Flouci', wafa_cash: 'Wafa Cash' };
const notFound = () => new NotFoundException({ error: { code: 'PAYMENT_NOT_FOUND', message: 'Payment not found.' } });
const alreadyAnswered = () => new ConflictException({ error: { code: 'PAYMENT_ALREADY_ANSWERED', message: 'This payment was already answered. Refresh the page.' } });

const PAYMENT_FROM = `FROM payments JOIN users ON users.id = payments.student_id LEFT JOIN services ON services.id = payments.service_id`;
const PAYMENT_COLUMNS = `payments.id, payments.student_id, ${studentName} AS student_name, services.name AS service_name, payments.school_stage::text AS school_stage,
  payments.format::text AS format, payments.sessions, payments.amount_millimes, payments.method, payments.reference, payments.paid_on::text AS paid_on,
  payments.declared_by = payments.student_id AS by_student, payments.status, payments.reason, payments.receipt_number, payments.created_at, payments.confirmed_at, payments.proof_file IS NOT NULL AS has_proof`;

const receiptLabel = (row: { receipt_number: number; confirmed_at: Date }) => `R-${row.confirmed_at.getUTCFullYear()}-${String(row.receipt_number).padStart(4, '0')}`;

/** Payments made by hand. Money never goes through the platform: it only keeps the record. */
@Injectable()
export class PaymentsService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(CreditsService) private readonly credits: CreditsService,
    @Inject(ClassMessagesService) private readonly messages: ClassMessagesService,
  ) {}

  // ---------- how to pay ----------

  async methods(): Promise<PaymentMethod[]> {
    const result = await this.db.pool.query<PaymentMethod>('SELECT kind, details, enabled FROM payment_methods');
    return paymentMethodKinds.map((kind) => result.rows.find((row) => row.kind === kind) ?? { kind, details: '', enabled: false });
  }

  async updateMethods(input: PaymentMethodsInput): Promise<PaymentMethod[]> {
    await this.db.transaction(async (client) => {
      for (const method of input.methods) await client.query('UPDATE payment_methods SET details = $2, enabled = $3 WHERE kind = $1', [method.kind, method.details, method.enabled]);
    });
    return this.methods();
  }

  // ---------- lists ----------

  private view(row: PaymentRow): PaymentView {
    return {
      id: row.id, student: { id: row.student_id, name: row.student_name }, serviceName: row.service_name, schoolStage: row.school_stage, format: row.format,
      sessions: row.sessions, amountMillimes: row.amount_millimes, method: row.method, reference: row.reference, paidOn: row.paid_on, declaredBy: row.by_student ? 'student' : 'teacher',
      status: row.status, reason: row.reason, createdAt: row.created_at.toISOString(),
      receipt: row.receipt_number && row.confirmed_at ? receiptLabel({ receipt_number: row.receipt_number, confirmed_at: row.confirmed_at }) : null,
      hasProof: row.has_proof,
    };
  }

  /** Payments waiting for an answer first, then the latest. `studentId` limits the list to one student. */
  async list(query: ListQuery, studentId?: string): Promise<PaymentListResponse> {
    const filter = new SqlFilter();
    if (!studentId) filter.where('payments.teacher_archived_at IS NULL');
    if (studentId) filter.where(`payments.student_id = ${filter.param(studentId)}`);
    if (query.status !== 'all') filter.where(`payments.status = ${filter.param(query.status)}`);
    if (query.method !== 'all') filter.where(`payments.method = ${filter.param(query.method)}`);
    if (query.q) {
      const pattern = filter.contains(query.q);
      filter.where(`concat_ws(' ', ${studentName}, users.email, services.name, payments.reference, payments.receipt_number) ILIKE ${pattern}`);
    }
    const [rows, count] = await Promise.all([
      this.db.pool.query<PaymentRow>(`SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM} WHERE ${filter.sql} ORDER BY payments.status = 'pending' DESC, payments.created_at DESC, payments.id ${pageWindow(query)}`, filter.params),
      this.db.pool.query<{ total: number }>(`SELECT count(*)::int AS total ${PAYMENT_FROM} WHERE ${filter.sql}`, filter.params),
    ]);
    return { payments: rows.rows.map((row) => this.view(row)), total: count.rows[0]?.total ?? 0, page: query.page, pageSize: query.pageSize };
  }

  async teacherList(query: ListQuery): Promise<TeacherPaymentListResponse> {
    const [list, totals] = await Promise.all([
      this.list(query),
      this.db.pool.query<{ pending: number; month: number }>(
        `SELECT count(*) FILTER (WHERE status = 'pending')::int AS pending,
                COALESCE(sum(amount_millimes) FILTER (WHERE status = 'confirmed' AND date_trunc('month', paid_on) = date_trunc('month', (now() AT TIME ZONE
                  COALESCE((SELECT time_zone FROM teacher_profiles WHERE is_default LIMIT 1), 'UTC'))::date)), 0)::int AS month
         FROM payments`),
    ]);
    return { ...list, pending: totals.rows[0]!.pending, monthMillimes: totals.rows[0]!.month };
  }

  private async one(paymentId: string): Promise<PaymentView> {
    const result = await this.db.pool.query<PaymentRow>(`SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM} WHERE payments.id = $1`, [paymentId]);
    if (!result.rows[0]) throw notFound();
    return this.view(result.rows[0]);
  }

  // ---------- declaring and recording ----------

  /** The student's own service (or school level) these sessions are for. */
  private async target(studentId: string, target: Target): Promise<CreditBalance> {
    const balance = (await this.credits.balances(studentId)).find((item) => item.format === target.format
      && (item.service?.id ?? null) === (target.serviceId ?? null) && (item.service ? null : item.schoolStage) === (target.schoolStage ?? null));
    if (!balance) throw new BadRequestException({ error: { code: 'PAYMENT_TARGET_INVALID', message: 'Choose one of the services of this student.' } });
    return balance;
  }

  private async insert(client: PoolClient, studentId: string, declaredBy: string, input: PaymentDeclareInput, amount: number) {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO payments (student_id, service_id, school_stage, format, sessions, amount_millimes, method, reference, paid_on, declared_by, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (request_id) DO NOTHING RETURNING id`,
      [studentId, input.serviceId ?? null, input.schoolStage ?? null, input.format, input.sessions, amount, input.method, input.reference, input.paidOn, declaredBy, input.requestId],
    );
    return inserted.rows[0]?.id ?? null;
  }

  /** The family says it paid. The amount always comes from the current price, never from the form. */
  async declare(studentId: string, input: PaymentDeclareInput): Promise<string> {
    const target = await this.target(studentId, input);
    if (target.priceMillimes === null) throw new ConflictException({ error: { code: 'PRICE_MISSING', message: 'This service has no price now. Ask the teacher.' } });
    const method = (await this.methods()).find((item) => item.kind === input.method);
    if (!method?.enabled) throw new BadRequestException({ error: { code: 'PAYMENT_METHOD_UNAVAILABLE', message: 'This payment method is not available any more. Choose another one.' } });
    const id = await this.db.transaction(async (client) => {
      await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [studentId]);
      const pending = await client.query<{ total: number }>("SELECT count(*)::int AS total FROM payments WHERE student_id = $1 AND status = 'pending' AND request_id <> $2", [studentId, input.requestId]);
      if (pending.rows[0]!.total >= MAX_PENDING) throw new ConflictException({ error: { code: 'TOO_MANY_PENDING_PAYMENTS', message: 'Several payments are already waiting for the teacher. Wait for an answer first.' } });
      return this.insert(client, studentId, studentId, input, target.priceMillimes! * input.sessions);
    });
    if (id) await this.messages.paymentDeclared(studentId, [
      `${this.describe(await this.one(id))}`,
      `Moyen : ${methodNames[input.method]}${input.reference ? `, référence ${input.reference}` : ''}`,
      'Vérifiez que vous avez bien reçu cet argent avant de confirmer.',
    ]);
    if (id) return id;
    const same = await this.db.pool.query<{ id: string }>('SELECT id FROM payments WHERE request_id = $1 AND student_id = $2', [input.requestId, studentId]);
    if (!same.rows[0]) throw notFound();
    return same.rows[0].id;
  }

  // ---------- proof of payment ----------

  /** Adds or replaces the proof of a payment the teacher has not answered yet. */
  async addProof(studentId: string, paymentId: string, file: { buffer: Buffer } | undefined): Promise<void> {
    const format = file?.buffer.length ? proofFormat(file.buffer) : null;
    if (!format) throw new BadRequestException({ error: { code: 'INVALID_PROOF', message: 'Choose a JPEG, PNG or WebP image, or a PDF, smaller than 5 MB.' } });
    const key = await storeProof(file!.buffer, format.extension);
    let previous: { proof_file: string | null; late: boolean };
    try {
      previous = await this.db.transaction(async (client) => {
        const payment = await client.query<{ proof_file: string | null; late: boolean }>(
          "SELECT proof_file, created_at < now() - interval '2 minutes' AS late FROM payments WHERE id = $1 AND student_id = $2 AND status = 'pending' FOR UPDATE", [paymentId, studentId],
        );
        if (!payment.rows[0]) throw alreadyAnswered();
        await client.query('UPDATE payments SET proof_file = $2 WHERE id = $1', [paymentId, key]);
        return payment.rows[0];
      });
    } catch (error) {
      await removeProof(key);
      throw error;
    }
    // A file that cannot be deleted must not fail the request: the new one is already saved.
    if (previous.proof_file) await removeProof(previous.proof_file).catch(() => undefined);
    // Sent with the declaration, the teacher was just told; later, they need to know there is something new.
    if (previous.late) await this.messages.proofAdded(studentId, this.describe(await this.one(paymentId)));
  }

  /** `studentId` limits it to the student's own payments. */
  async proof(paymentId: string, studentId?: string) {
    const result = await this.db.pool.query<{ student_id: string; proof_file: string | null }>('SELECT student_id, proof_file FROM payments WHERE id = $1', [paymentId]);
    const row = result.rows[0];
    if (!row?.proof_file || (studentId && row.student_id !== studentId)) throw notFound();
    const file = await readProof(row.proof_file);
    return { name: `proof.${file.extension}`, content: file.content, type: file.type };
  }

  /** The teacher received the money directly: recorded and confirmed at once. */
  async record(teacherUserId: string, studentId: string, input: PaymentRecordInput): Promise<void> {
    await this.target(studentId, input);
    const id = await this.db.transaction(async (client) => {
      const created = await this.insert(client, studentId, teacherUserId, input, input.amountMillimes);
      if (created) await this.settle(client, created, { sessions: input.sessions, amountMillimes: input.amountMillimes });
      return created;
    });
    if (id) await this.tellConfirmed(id);
  }

  async withdraw(studentId: string, paymentId: string): Promise<void> {
    const updated = await this.db.pool.query("UPDATE payments SET status = 'withdrawn', closed_at = now() WHERE id = $1 AND student_id = $2 AND status = 'pending'", [paymentId, studentId]);
    if (!updated.rowCount) throw alreadyAnswered();
  }

  /** Remove an unconfirmed or cancelled payment from the teacher's list, retaining its history. */
  async archive(paymentId: string): Promise<void> {
    const updated = await this.db.pool.query(
      `UPDATE payments SET teacher_archived_at = now(),
       status = CASE WHEN status = 'pending' THEN 'withdrawn' ELSE status END,
       closed_at = COALESCE(closed_at, now())
       WHERE id = $1 AND status IN ('pending', 'declined', 'withdrawn', 'cancelled') AND teacher_archived_at IS NULL`, [paymentId],
    );
    if (!updated.rowCount) throw alreadyAnswered();
  }

  // ---------- the teacher's answer ----------

  /** Confirms a pending payment, numbers its receipt and adds the sessions, all or nothing. */
  private async settle(client: PoolClient, paymentId: string, input: PaymentConfirmInput) {
    const confirmed = await client.query(
      `UPDATE payments SET status = 'confirmed', sessions = $2, amount_millimes = $3, confirmed_at = now(), receipt_number = nextval('payment_receipts')
       WHERE id = $1 AND status = 'pending'`, [paymentId, input.sessions, input.amountMillimes],
    );
    if (!confirmed.rowCount) throw alreadyAnswered();
    await this.addCredits(client, paymentId, 1);
  }

  private async addCredits(client: PoolClient, paymentId: string, sign: 1 | -1) {
    await client.query(
      `INSERT INTO credit_entries (student_id, service_id, school_stage, format, delta, kind, payment_id)
       SELECT student_id, service_id, school_stage, format, sessions * $2::int, 'payment', id FROM payments WHERE id = $1`, [paymentId, sign],
    );
  }

  private describe(payment: PaymentView) {
    return `${payment.sessions} séance${payment.sessions > 1 ? 's' : ''}, ${formatDinars(payment.amountMillimes)} (${this.subject(payment)})`;
  }

  private subject(payment: PaymentView) {
    return this.messages.subjectLabel(payment.serviceName, payment.schoolStage, payment.format);
  }

  private async tellConfirmed(paymentId: string) {
    const payment = await this.one(paymentId);
    await this.messages.paymentAnswered(payment.student.id, 'Paiement confirmé', [this.describe(payment), `Reçu n° ${payment.receipt}, à télécharger dans votre espace, page « Paiements ».`]);
  }

  async confirm(paymentId: string, input: PaymentConfirmInput): Promise<void> {
    await this.one(paymentId);
    await this.db.transaction((client) => this.settle(client, paymentId, input));
    await this.tellConfirmed(paymentId);
  }

  async decline(paymentId: string, reason: string): Promise<void> {
    const payment = await this.one(paymentId);
    const declined = await this.db.pool.query("UPDATE payments SET status = 'declined', reason = $2, closed_at = now() WHERE id = $1 AND status = 'pending'", [paymentId, reason]);
    if (!declined.rowCount) throw alreadyAnswered();
    await this.messages.paymentAnswered(payment.student.id, 'Paiement non confirmé', [this.describe(payment), `Motif : ${reason}`]);
  }

  /** Undoes a payment confirmed by mistake, or given back: its sessions are removed. */
  async cancel(paymentId: string, reason: string): Promise<void> {
    const payment = await this.one(paymentId);
    await this.db.transaction(async (client) => {
      const cancelled = await client.query("UPDATE payments SET status = 'cancelled', reason = $2, closed_at = now() WHERE id = $1 AND status = 'confirmed'", [paymentId, reason]);
      if (!cancelled.rowCount) throw alreadyAnswered();
      await this.addCredits(client, paymentId, -1);
    });
    await this.messages.paymentAnswered(payment.student.id, 'Paiement annulé', [this.describe(payment), `Motif : ${reason}`, 'Les séances correspondantes ont été retirées de votre solde.']);
  }

  // ---------- receipt ----------

  /** `studentId` limits it to the student's own payments. */
  async receipt(paymentId: string, studentId?: string) {
    const payment = await this.one(paymentId);
    if (studentId && payment.student.id !== studentId) throw notFound();
    if (!payment.receipt) throw new ConflictException({ error: { code: 'RECEIPT_NOT_READY', message: 'The receipt is available once the teacher has confirmed the payment.' } });
    const details = await this.db.pool.query<{ confirmed_on: string; paid_on: string; parent_name: string | null; teacher_name: string | null }>(
      `SELECT to_char(payments.confirmed_at AT TIME ZONE COALESCE(teacher_profiles.time_zone, 'UTC'), 'DD/MM/YYYY') AS confirmed_on, to_char(payments.paid_on, 'DD/MM/YYYY') AS paid_on,
              users.parent_name, teacher_profiles.display_name AS teacher_name
       FROM payments JOIN users ON users.id = payments.student_id LEFT JOIN teacher_profiles ON teacher_profiles.is_default WHERE payments.id = $1`, [paymentId],
    );
    const row = details.rows[0]!;
    return {
      name: `recu-${payment.receipt}.pdf`,
      content: await receiptPdf({
        number: payment.receipt, cancelled: payment.status === 'cancelled', confirmedOn: row.confirmed_on, paidOn: row.paid_on, studentName: payment.student.name, parentName: row.parent_name,
        teacherName: row.teacher_name ?? 'Yassmine Academy', subject: this.subject(payment), sessions: payment.sessions, amountMillimes: payment.amountMillimes,
        method: methodNames[payment.method], reference: payment.reference,
      }),
    };
  }
}
