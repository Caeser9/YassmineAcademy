import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import type { Request } from 'express';
import type { PoolClient } from 'pg';
import { LoginInput, LoginMfaInput, SessionUser, SignupInput, GuardianSignupInput, TotpSetupResponse } from '@yassmine/shared';
import { Database } from '../db/database';
import { AuditService } from './audit.service';
import { EmailService } from './email.service';
import { ACCESS_COOKIE, assertTokenConfiguration, newOpaqueToken, readCookie, sha256, signAccessToken, signMfaChallenge, verifyAccessToken, verifyMfaChallenge } from './tokens';
import { assertTotpConfiguration, decryptSecret, encryptSecret, matchTotp, newRecoveryCodes, newTotpSecret, normalizeRecoveryCode, otpauthUri } from './totp';

const TERMS_VERSION = process.env.TERMS_VERSION ?? 'account-registration-v1';
const EMAIL_VERIFICATION_TTL_HOURS = Number(process.env.EMAIL_VERIFICATION_TTL_HOURS ?? 24);
// Maximum lifetime of a sign-in (refresh-token family). Rotation never extends it.
const SESSION_TTL_HOURS = Number(process.env.SESSION_TTL_HOURS ?? 168);
const MFA_REQUIRED_ROLES = new Set(['teacher', 'admin']);
const ROLES = new Set(['student', 'teacher', 'admin', 'guardian']);

export type IssuedTokens = { access: string; refresh: string; refreshExpiresAt: Date };
export type SessionAccount = SessionUser & { id: string; mfa: boolean; familyId: string };
type LoginOutcome =
  | { kind: 'signed_in'; tokens: IssuedTokens; user: SessionUser; mfaEnrollmentRequired: boolean }
  | { kind: 'mfa_required'; challenge: string };

@Injectable()
export class AuthService {
  private readonly argonOptions: argon2.Options & { type: typeof argon2.argon2id };
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(EmailService) private readonly email: EmailService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {
    assertTokenConfiguration();
    assertTotpConfiguration();
    const memoryCost = Number(process.env.ARGON2_MEMORY_COST ?? 65_536);
    const timeCost = Number(process.env.ARGON2_TIME_COST ?? 3);
    const parallelism = Number(process.env.ARGON2_PARALLELISM ?? 1);
    if (!Number.isInteger(memoryCost) || memoryCost < 19_456 || memoryCost > 1_048_576 ||
        !Number.isInteger(timeCost) || timeCost < 2 || timeCost > 10 ||
        !Number.isInteger(parallelism) || parallelism < 1 || parallelism > 16) {
      throw new Error('Configuration Argon2 invalide.');
    }
    if (!Number.isInteger(EMAIL_VERIFICATION_TTL_HOURS) || EMAIL_VERIFICATION_TTL_HOURS < 1 || EMAIL_VERIFICATION_TTL_HOURS > 168) {
      throw new Error('Configuration de vérification email invalide.');
    }
    if (!Number.isInteger(SESSION_TTL_HOURS) || SESSION_TTL_HOURS < 1 || SESSION_TTL_HOURS > 720) {
      throw new Error('Configuration de session invalide.');
    }
    this.argonOptions = { type: argon2.argon2id, memoryCost, timeCost, parallelism };
  }

  private async assertNotCompromised(password: string) {
    const sha1 = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
    let compromisedPasswordRange: string;
    try {
      const response = await fetch(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`, {
        headers: { 'Add-Padding': 'true', 'User-Agent': 'YassmineAcademy-Signup' },
        signal: AbortSignal.timeout(Number(process.env.HIBP_TIMEOUT_MS ?? 2500)),
      });
      if (!response.ok) throw new Error('HIBP_RESPONSE');
      compromisedPasswordRange = await response.text();
    } catch {
      throw new ServiceUnavailableException({ error: { code: 'PASSWORD_CHECK_UNAVAILABLE', message: 'La vérification de sécurité est momentanément indisponible.' } });
    }
    const suffix = sha1.slice(5);
    const matches = compromisedPasswordRange.split(/\r?\n/);
    if (matches.some((line) => line.split(':', 1)[0]?.toUpperCase() === suffix)) {
      throw new BadRequestException({ error: { code: 'COMPROMISED_PASSWORD', message: 'Choisissez un mot de passe qui n’a pas été exposé dans une fuite.' } });
    }
  }

  private logFailure(stage: 'hibp_check' | 'password_hash' | 'database_write' | 'email_delivery', error: unknown) {
    const candidate = error as { code?: unknown } | null;
    const errorCode = typeof candidate?.code === 'string' && /^[A-Z0-9_]+$/.test(candidate.code)
      ? candidate.code
      : undefined;
    this.logger.error(JSON.stringify({
      event: 'signup_failed',
      stage,
      exceptionType: error instanceof Error ? error.name.slice(0, 48) : 'UnknownError',
      ...(errorCode ? { errorCode } : {}),
    }));
  }

  private newVerificationToken() {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: createHash('sha256').update(token, 'utf8').digest('hex') };
  }

  async signup(input: SignupInput): Promise<'created' | 'email_exists'> {
    return this.registerAccount({
      email: input.email,
      password: input.password,
      timeZone: input.timeZone,
      locale: input.locale,
      role: 'student',
      dateOfBirth: input.dateOfBirth,
      linkBookings: true,
    });
  }

  async signupGuardian(input: GuardianSignupInput): Promise<'created' | 'email_exists'> {
    return this.registerAccount({
      email: input.email,
      password: input.password,
      timeZone: input.timeZone,
      locale: input.locale,
      role: 'guardian',
      firstName: input.firstName,
      lastName: input.lastName,
      linkBookings: false,
    });
  }

  private async registerAccount(options: {
    email: string;
    password: string;
    timeZone: string;
    locale: string;
    role: 'student' | 'guardian';
    dateOfBirth?: string;
    firstName?: string;
    lastName?: string;
    linkBookings: boolean;
  }): Promise<'created' | 'email_exists'> {
    const existing = await this.db.pool.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [options.email]);
    if (existing.rowCount) return 'email_exists';

    if (!this.email.isConfigured) {
      throw new ServiceUnavailableException({ error: {
        code: 'EMAIL_DELIVERY_UNAVAILABLE',
        message: 'Email verification is temporarily unavailable. Please try again later.',
      } });
    }

    try {
      await this.assertNotCompromised(options.password);
    } catch (error) {
      this.logFailure('hibp_check', error);
      throw error;
    }

    let hash: string;
    try {
      hash = await argon2.hash(options.password, this.argonOptions);
    } catch (error) {
      this.logFailure('password_hash', error);
      throw error;
    }

    const displayName = options.firstName && options.lastName ? `${options.firstName} ${options.lastName}` : null;
    let verification: { email: string; token: string } | null = null;
    try {
      verification = await this.db.transaction(async (client) => {
        const result = await client.query<{ id: string }>(
          `INSERT INTO users (
             email, role, time_zone, locale, date_of_birth, terms_accepted_at, terms_version,
             first_name, last_name, display_name
           )
           VALUES ($1, $6, $2, $3, $4::date, now(), $5, $7, $8, $9)
           ON CONFLICT (lower(email)) DO NOTHING RETURNING id`,
          [options.email, options.timeZone, options.locale, options.dateOfBirth ?? null, TERMS_VERSION,
           options.role, options.firstName ?? null, options.lastName ?? null, displayName],
        );
        const userId = result.rows[0]?.id;
        if (!userId) return null;

        await client.query('INSERT INTO credentials (user_id, password_hash) VALUES ($1, $2)', [userId, hash]);
        if (options.linkBookings) {
          await client.query(
            `UPDATE lessons
             SET student_id = $1
             FROM trial_details
             WHERE trial_details.lesson_id = lessons.id AND lessons.student_id IS NULL AND lower(trial_details.email) = lower($2)`,
            [userId, options.email],
          );
        }

        const token = this.newVerificationToken();
        await client.query('UPDATE email_verification_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [userId]);
        await client.query(
          `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
           VALUES ($1, $2, now() + ($3::int * interval '1 hour'))`,
          [userId, token.hash, EMAIL_VERIFICATION_TTL_HOURS],
        );
        return { email: options.email, token: token.token };
      });
    } catch (error) {
      this.logFailure('database_write', error);
      throw error;
    }

    if (!verification) return 'email_exists';

    try {
      await this.email.sendVerificationEmail(verification.email, verification.token, EMAIL_VERIFICATION_TTL_HOURS);
    } catch (error) {
      this.logFailure('email_delivery', error);
    }
    return 'created';
  }

  async verifyEmail(token: string) {
    const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
    return this.db.transaction(async (client) => {
      const result = await client.query<{ user_id: string }>(
        `SELECT user_id FROM email_verification_tokens
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
         FOR UPDATE`,
        [tokenHash],
      );
      const match = result.rows[0];
      if (!match) return false;

      await client.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1', [match.user_id]);
      await client.query('UPDATE email_verification_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [match.user_id]);
      return true;
    });
  }

  private requiresMfa(role: string) {
    return MFA_REQUIRED_ROLES.has(role);
  }

  /** Starts a new refresh-token family and signs a matching short-lived access token. */
  private async issueTokens(user: { id: string; email: string; role: string }, mfa: boolean, client?: PoolClient): Promise<IssuedTokens> {
    const query = client ?? this.db.pool;
    const familyId = randomUUID();
    const refresh = newOpaqueToken();
    await query.query('DELETE FROM refresh_tokens WHERE user_id = $1 AND family_expires_at <= now()', [user.id]);
    const inserted = await query.query<{ family_expires_at: Date }>(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, mfa_verified, family_expires_at)
       VALUES ($1, $2, $3, $4, now() + ($5::int * interval '1 hour'))
       RETURNING family_expires_at`,
      [user.id, familyId, refresh.hash, mfa, SESSION_TTL_HOURS],
    );
    return {
      access: signAccessToken({ sub: user.id, email: user.email, role: user.role, mfa, sid: familyId }),
      refresh: refresh.token,
      refreshExpiresAt: inserted.rows[0]!.family_expires_at,
    };
  }

  async login(input: LoginInput, request: Request): Promise<LoginOutcome | null> {
    const account = await this.db.pool.query<{
      id: string;
      email: string;
      role: SessionUser['role'];
      password_hash: string;
      email_verified_at: Date | null;
      totp_enabled: boolean;
    }>(
      `SELECT users.id, users.email, users.role, users.email_verified_at, credentials.password_hash,
              (user_totp.enabled_at IS NOT NULL) AS totp_enabled
       FROM users
       JOIN credentials ON credentials.user_id = users.id
       LEFT JOIN user_totp ON user_totp.user_id = users.id
       WHERE lower(users.email) = lower($1)`,
      [input.email],
    );
    const user = account.rows[0];
    if (!user || !user.email_verified_at) {
      await this.audit.record('login_failed', { userId: user?.id, request, metadata: { reason: user ? 'email_not_verified' : 'unknown_account' } });
      return null;
    }

    let passwordMatches = false;
    try {
      passwordMatches = await argon2.verify(user.password_hash, input.password);
    } catch {
      passwordMatches = false;
    }
    if (!passwordMatches) {
      await this.audit.record('login_failed', { userId: user.id, request, metadata: { reason: 'wrong_password' } });
      return null;
    }

    if (this.requiresMfa(user.role) && user.totp_enabled) {
      return { kind: 'mfa_required', challenge: signMfaChallenge(user.id) };
    }

    const tokens = await this.issueTokens(user, false);
    await this.audit.record('login_succeeded', { userId: user.id, request, metadata: { mfa: false } });
    return {
      kind: 'signed_in',
      tokens,
      user: { email: user.email, role: user.role },
      mfaEnrollmentRequired: this.requiresMfa(user.role),
    };
  }

  /** Second login step for accounts with TOTP: a 6-digit code or a single-use recovery code. */
  async completeMfaLogin(challenge: string | undefined, input: LoginMfaInput, request: Request): Promise<Extract<LoginOutcome, { kind: 'signed_in' }> | null> {
    const claims = verifyMfaChallenge(challenge);
    if (!claims) return null;

    const result = await this.db.transaction(async (client) => {
      const row = (await client.query<{ id: string; email: string; role: SessionUser['role']; secret_ciphertext: string }>(
        `SELECT users.id, users.email, users.role, user_totp.secret_ciphertext
         FROM users JOIN user_totp ON user_totp.user_id = users.id
         WHERE users.id = $1 AND users.email_verified_at IS NOT NULL AND user_totp.enabled_at IS NOT NULL
         FOR UPDATE OF user_totp`,
        [claims.sub],
      )).rows[0];
      if (!row) return null;

      let method: 'totp' | 'recovery_code';
      if ('code' in input) {
        const step = matchTotp(decryptSecret(row.secret_ciphertext), input.code);
        if (step === null) return { failed: row.id };
        // Refuse a code whose time step was already accepted (replay protection).
        const accepted = await client.query(
          `UPDATE user_totp SET last_used_step = $2, updated_at = now()
           WHERE user_id = $1 AND (last_used_step IS NULL OR last_used_step < $2)`,
          [row.id, step],
        );
        if (!accepted.rowCount) return { failed: row.id };
        method = 'totp';
      } else {
        const used = await client.query(
          `UPDATE totp_recovery_codes SET used_at = now()
           WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`,
          [row.id, sha256(normalizeRecoveryCode(input.recoveryCode))],
        );
        if (!used.rowCount) return { failed: row.id };
        method = 'recovery_code';
      }

      const tokens = await this.issueTokens(row, true, client);
      return { tokens, user: { email: row.email, role: row.role }, userId: row.id, method };
    });

    if (!result) return null;
    if ('failed' in result) {
      await this.audit.record('mfa_challenge_failed', { userId: result.failed, request });
      return null;
    }
    if (result.method === 'recovery_code') await this.audit.record('recovery_code_used', { userId: result.userId, request });
    await this.audit.record('mfa_succeeded', { userId: result.userId, request, metadata: { method: result.method } });
    return { kind: 'signed_in', tokens: result.tokens, user: result.user, mfaEnrollmentRequired: false };
  }

  /**
   * Rotates a refresh token. Each token works once; presenting an already-rotated token
   * means it was copied, so the whole family is revoked and the user must sign in again.
   */
  async refresh(token: string | undefined, request: Request): Promise<IssuedTokens | null> {
    if (!token || token.length > 128) return null;
    const outcome = await this.db.transaction(async (client) => {
      const row = (await client.query<{
        id: string; family_id: string; user_id: string; mfa_verified: boolean; family_expires_at: Date;
        used_at: Date | null; revoked_at: Date | null; email: string; role: string; email_verified_at: Date | null;
      }>(
        `SELECT rt.id, rt.family_id, rt.user_id, rt.mfa_verified, rt.family_expires_at, rt.used_at, rt.revoked_at,
                users.email, users.role, users.email_verified_at
         FROM refresh_tokens rt JOIN users ON users.id = rt.user_id
         WHERE rt.token_hash = $1
         FOR UPDATE OF rt`,
        [sha256(token)],
      )).rows[0];
      if (!row || row.revoked_at || row.family_expires_at.getTime() <= Date.now() || !row.email_verified_at) return null;
      if (row.used_at) {
        await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL', [row.family_id]);
        return { reuse: true as const, userId: row.user_id, familyId: row.family_id };
      }

      await client.query('UPDATE refresh_tokens SET used_at = now() WHERE id = $1', [row.id]);
      const next = newOpaqueToken();
      await client.query(
        `INSERT INTO refresh_tokens (user_id, family_id, token_hash, mfa_verified, family_expires_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [row.user_id, row.family_id, next.hash, row.mfa_verified, row.family_expires_at],
      );
      return {
        reuse: false as const,
        tokens: {
          access: signAccessToken({ sub: row.user_id, email: row.email, role: row.role, mfa: row.mfa_verified, sid: row.family_id }),
          refresh: next.token,
          refreshExpiresAt: row.family_expires_at,
        },
      };
    });

    if (!outcome) return null;
    if (outcome.reuse) {
      await this.audit.record('refresh_token_reuse_detected', { userId: outcome.userId, request, metadata: { familyId: outcome.familyId } });
      return null;
    }
    return outcome.tokens;
  }

  async logout(refreshToken: string | undefined, request: Request) {
    const claims = verifyAccessToken(readCookie(request, ACCESS_COOKIE));
    let userId = claims?.sub;
    if (refreshToken) {
      const revoked = await this.db.pool.query<{ user_id: string }>(
        `UPDATE refresh_tokens SET revoked_at = now()
         WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1) AND revoked_at IS NULL
         RETURNING user_id`,
        [sha256(refreshToken)],
      );
      userId ??= revoked.rows[0]?.user_id;
    } else if (claims) {
      await this.db.pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL', [claims.sid]);
    }
    if (userId) await this.audit.record('logout', { userId, request });
  }

  /**
   * Reads the access token from the request. Teacher and admin accounts without a
   * completed TOTP step may only reach the enrollment endpoints (`allowMfaPending`).
   */
  accountFromRequest(request: Request, options: { allowMfaPending?: boolean } = {}): SessionAccount | null {
    const claims = verifyAccessToken(readCookie(request, ACCESS_COOKIE));
    if (!claims || !ROLES.has(claims.role)) return null;
    const account: SessionAccount = { id: claims.sub, email: claims.email, role: claims.role as SessionUser['role'], mfa: claims.mfa, familyId: claims.sid };
    if (this.requiresMfa(account.role) && !account.mfa && !options.allowMfaPending) {
      throw new ForbiddenException({ error: { code: 'MFA_ENROLLMENT_REQUIRED', message: 'Set up two-step verification to continue.' } });
    }
    return account;
  }

  async totpSetup(account: SessionAccount): Promise<TotpSetupResponse | 'already_enabled'> {
    const existing = await this.db.pool.query('SELECT 1 FROM user_totp WHERE user_id = $1 AND enabled_at IS NOT NULL', [account.id]);
    if (existing.rowCount) return 'already_enabled';
    const secret = newTotpSecret();
    await this.db.pool.query(
      `INSERT INTO user_totp (user_id, secret_ciphertext) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET secret_ciphertext = EXCLUDED.secret_ciphertext, last_used_step = NULL, updated_at = now()
       WHERE user_totp.enabled_at IS NULL`,
      [account.id, encryptSecret(secret)],
    );
    return { secret, otpauthUri: otpauthUri(secret, account.email) };
  }

  /** Confirms the authenticator app, issues recovery codes and replaces every existing session. */
  async totpEnable(account: SessionAccount, code: string, request: Request): Promise<{ recoveryCodes: string[]; tokens: IssuedTokens } | null> {
    const result = await this.db.transaction(async (client) => {
      const row = (await client.query<{ secret_ciphertext: string }>(
        'SELECT secret_ciphertext FROM user_totp WHERE user_id = $1 AND enabled_at IS NULL FOR UPDATE',
        [account.id],
      )).rows[0];
      if (!row) return null;
      const step = matchTotp(decryptSecret(row.secret_ciphertext), code);
      if (step === null) return null;

      await client.query('UPDATE user_totp SET enabled_at = now(), last_used_step = $2, updated_at = now() WHERE user_id = $1', [account.id, step]);
      await client.query('DELETE FROM totp_recovery_codes WHERE user_id = $1', [account.id]);
      const recoveryCodes = newRecoveryCodes();
      for (const recoveryCode of recoveryCodes) {
        await client.query('INSERT INTO totp_recovery_codes (user_id, code_hash) VALUES ($1, $2)', [account.id, sha256(normalizeRecoveryCode(recoveryCode))]);
      }
      await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [account.id]);
      const tokens = await this.issueTokens(account, true, client);
      await this.audit.record('totp_enabled', { userId: account.id, request, client });
      return { recoveryCodes, tokens };
    });
    return result;
  }
}
