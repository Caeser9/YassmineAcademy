import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';
import type { PoolClient } from 'pg';
import { Database } from '../db/database';

export type AuditEvent =
  | 'login_succeeded'
  | 'login_failed'
  | 'mfa_challenge_failed'
  | 'mfa_succeeded'
  | 'recovery_code_used'
  | 'refresh_token_reuse_detected'
  | 'logout'
  | 'account_added'
  | 'account_switched'
  | 'totp_enabled'
  | 'password_reset_requested'
  | 'password_changed';

/** Append-only security journal. A failed write is logged but never blocks the user's request. */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(@Inject(Database) private readonly db: Database) {}

  async record(event: AuditEvent, options: { userId?: string | null; request?: Request; metadata?: Record<string, unknown>; client?: PoolClient } = {}) {
    const ip = options.request?.ip?.slice(0, 64) ?? null;
    const userAgent = options.request?.headers['user-agent']?.slice(0, 300) ?? null;
    try {
      await (options.client ?? this.db.pool).query(
        'INSERT INTO audit_log (user_id, event, ip, user_agent, metadata) VALUES ($1, $2, $3, $4, $5::jsonb)',
        [options.userId ?? null, event, ip, userAgent, JSON.stringify(options.metadata ?? {})],
      );
    } catch (error) {
      if (options.client) throw error;
      this.logger.error(JSON.stringify({ event: 'audit_write_failed', auditEvent: event, exceptionType: error instanceof Error ? error.name : 'UnknownError' }));
    }
  }
}
