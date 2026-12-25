import { createHash, randomBytes } from 'node:crypto';
import * as argon2 from 'argon2';
import { Client, Pool, type ClientBase } from 'pg';
import { EmailService } from '../auth/email.service';
import { isLeakedPassword } from '../auth/password-leaks';

/** create (default), replace the main account, add or remove a second one. */
const action = process.env.TEACHER_ACTION || 'create';
if (!['create', 'replace', 'add', 'remove'].includes(action)) throw new Error('TEACHER_ACTION is invalid.');
const verificationHours = Number(process.env.EMAIL_VERIFICATION_TTL_HOURS ?? 24);

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function initialPassword() {
  const value = required('TEACHER_INITIAL_PASSWORD');
  if (value.length < 12 || value.length > 128) throw new Error('TEACHER_INITIAL_PASSWORD must be between 12 and 128 characters.');
  return value;
}

function teacherEmail() {
  const email = required('TEACHER_EMAIL').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Error('TEACHER_EMAIL is invalid.');
  return email;
}

function configuration() {
  const email = teacherEmail();
  const firstName = required('TEACHER_FIRST_NAME');
  const lastName = required('TEACHER_LAST_NAME');
  if (firstName.length < 2 || firstName.length > 80 || lastName.length < 2 || lastName.length > 80) throw new Error('Teacher first and last names must be between 2 and 80 characters.');
  const timeZone = process.env.TEACHER_TIME_ZONE?.trim() || 'Africa/Tunis';
  try { new Intl.DateTimeFormat('en', { timeZone }); } catch { throw new Error('TEACHER_TIME_ZONE must be a valid IANA time zone.'); }
  return { email, firstName, lastName, timeZone };
}

function token() {
  const value = randomBytes(32).toString('base64url');
  return { value, hash: createHash('sha256').update(value, 'utf8').digest('hex') };
}

async function assertNotCompromised(password: string) {
  const exposed = await isLeakedPassword(password).catch(() => { throw new Error('The password safety check is temporarily unavailable.'); });
  if (exposed) throw new Error('Choose a teacher password that has not appeared in a data breach.');
}

/**
 * Gives the teacher's account to a new address: same account, so the classes, services, payments and
 * history stay. The former address and password stop working, and two-step verification starts again.
 */
async function replaceTeacher(client: ClientBase, userId: string, input: ReturnType<typeof configuration>, passwordHash: string) {
  const taken = await client.query('SELECT 1 FROM users WHERE lower(email) = lower($1) AND id <> $2', [input.email, userId]);
  if (taken.rowCount) throw new Error('This email already belongs to another account. Nothing was changed.');
  await resetTeacherAccount(client, userId, input, passwordHash);
  await client.query("INSERT INTO audit_log (user_id, event) VALUES ($1, 'teacher_account_replaced')", [userId]);
}

/** Gives a teacher account this identity and password. Its address has to be confirmed, and every older access stops. */
async function resetTeacherAccount(client: ClientBase, userId: string, input: ReturnType<typeof configuration>, passwordHash: string) {
  await client.query(
    `UPDATE users SET email = $2, email_verified_at = NULL, first_name = $3, last_name = $4, display_name = $5, time_zone = $6 WHERE id = $1`,
    [userId, input.email, input.firstName, input.lastName, `${input.firstName} ${input.lastName}`, input.timeZone],
  );
  await client.query('INSERT INTO credentials (user_id, password_hash) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash', [userId, passwordHash]);
  await closeAccess(client, userId);
}

async function closeAccess(client: ClientBase, userId: string) {
  for (const table of ['refresh_tokens', 'user_totp', 'totp_recovery_codes', 'password_reset_tokens', 'email_verification_tokens']) {
    await client.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
  }
}

/** A second account for the same space, with the same rights. Returns its id. */
async function addTeacher(client: ClientBase, teacherId: string, input: ReturnType<typeof configuration>, passwordHash: string) {
  const existing = (await client.query<{ id: string; reusable: boolean }>(
    // An account whose access was removed, or never confirmed, may come back.
    `SELECT id, role = 'teacher' AND NOT EXISTS (SELECT 1 FROM teacher_profiles WHERE user_id = users.id)
            AND (email_verified_at IS NULL OR NOT EXISTS (SELECT 1 FROM teacher_members WHERE user_id = users.id)) AS reusable
     FROM users WHERE lower(email) = lower($1) FOR UPDATE`, [input.email],
  )).rows[0];
  if (existing && !existing.reusable) throw new Error('This email already belongs to an account. Nothing was changed.');
  const userId = existing?.id ?? (await client.query<{ id: string }>("INSERT INTO users (email, role, time_zone, locale) VALUES ($1, 'teacher', $2, 'fr') RETURNING id", [input.email, input.timeZone])).rows[0]!.id;
  await resetTeacherAccount(client, userId, input, passwordHash);
  await client.query('INSERT INTO teacher_members (user_id, teacher_id) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING', [userId, teacherId]);
  await client.query("INSERT INTO audit_log (user_id, event) VALUES ($1, 'teacher_access_added')", [userId]);
  return userId;
}

/** Closes the access of a second account. The account itself stays: payments and credits keep the name of who recorded them. */
async function removeTeacher() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  const email = teacherEmail();
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query('BEGIN');
    const member = await client.query<{ user_id: string }>('DELETE FROM teacher_members USING users WHERE users.id = teacher_members.user_id AND lower(users.email) = lower($1) RETURNING teacher_members.user_id', [email]);
    const userId = member.rows[0]?.user_id;
    if (!userId) throw new Error('No second teacher account has this email. The main account cannot be removed. Nothing was changed.');
    await client.query('DELETE FROM credentials WHERE user_id = $1', [userId]);
    await closeAccess(client, userId);
    await client.query("INSERT INTO audit_log (user_id, event) VALUES ($1, 'teacher_access_removed')", [userId]);
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
  process.stdout.write('Teacher access removed. A page already open stops working within 15 minutes.\n');
}

async function activateTeacher() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  const input = configuration();
  const email = new EmailService();
  if (!email.isConfigured) throw new Error('Email delivery must be configured before activating the teacher.');

  const memoryCost = Number(process.env.ARGON2_MEMORY_COST ?? 65_536);
  const timeCost = Number(process.env.ARGON2_TIME_COST ?? 3);
  const parallelism = Number(process.env.ARGON2_PARALLELISM ?? 1);
  if (!Number.isInteger(memoryCost) || !Number.isInteger(timeCost) || !Number.isInteger(parallelism)) throw new Error('Invalid Argon2 configuration.');
  const verification = token();
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  const replace = action === 'replace';
  let verificationWasResent = false;
  try {
    await client.query('BEGIN');
    const profile = await client.query<{ id: string; user_id: string | null }>('SELECT id, user_id FROM teacher_profiles WHERE is_default = TRUE FOR UPDATE');
    const defaultProfile = profile.rows[0];
    if (!defaultProfile) throw new Error('Default teacher profile is missing. Run database migrations first.');
    if (action === 'add') {
      if (!defaultProfile.user_id) throw new Error('Create the main teacher account first.');
      const password = initialPassword();
      await assertNotCompromised(password);
      const userId = await addTeacher(client, defaultProfile.id, input, await argon2.hash(password, { type: argon2.argon2id, memoryCost, timeCost, parallelism }));
      await client.query("INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + ($3::int * interval '1 hour'))", [userId, verification.hash, verificationHours]);
    } else if (replace) {
      if (!defaultProfile.user_id) throw new Error('There is no teacher account to replace. Create it first.');
      const password = initialPassword();
      await assertNotCompromised(password);
      await replaceTeacher(client, defaultProfile.user_id, input, await argon2.hash(password, { type: argon2.argon2id, memoryCost, timeCost, parallelism }));
      await client.query('UPDATE teacher_profiles SET display_name = $1, time_zone = $2, updated_at = now() WHERE id = $3', [`${input.firstName} ${input.lastName}`, input.timeZone, defaultProfile.id]);
      await client.query("INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + ($3::int * interval '1 hour'))", [defaultProfile.user_id, verification.hash, verificationHours]);
    } else if (defaultProfile.user_id) {
      const linkedAccount = await client.query<{ email: string; email_verified_at: Date | null }>(
        'SELECT email, email_verified_at FROM users WHERE id = $1 FOR UPDATE',
        [defaultProfile.user_id],
      );
      const account = linkedAccount.rows[0];
      if (!account || account.email.toLowerCase() !== input.email || account.email_verified_at) {
        throw new Error('The default teacher profile is already linked to an account.');
      }
      await client.query('DELETE FROM email_verification_tokens WHERE user_id = $1', [defaultProfile.user_id]);
      await client.query('INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + ($3::int * interval \'1 hour\'))', [defaultProfile.user_id, verification.hash, verificationHours]);
      verificationWasResent = true;
    } else {
      const existing = await client.query<{ id: string; role: string }>('SELECT id, role::text FROM users WHERE lower(email) = lower($1) FOR UPDATE', [input.email]);
      if (existing.rowCount) throw new Error('This email already belongs to an account. Use a dedicated teacher email; existing accounts are never promoted by this command.');

      const password = initialPassword();
      await assertNotCompromised(password);
      const passwordHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost, timeCost, parallelism });

      const user = await client.query<{ id: string }>(
        `INSERT INTO users (email, role, time_zone, locale, first_name, last_name, display_name)
         VALUES ($1, 'teacher', $2, 'en', $3, $4, $5) RETURNING id`,
        [input.email, input.timeZone, input.firstName, input.lastName, `${input.firstName} ${input.lastName}`],
      );
      const userId = user.rows[0]?.id;
      if (!userId) throw new Error('Teacher account creation failed.');
      await client.query('INSERT INTO credentials (user_id, password_hash) VALUES ($1, $2)', [userId, passwordHash]);
      await client.query('UPDATE teacher_profiles SET user_id = $1, display_name = $2, time_zone = $3, updated_at = now() WHERE id = $4', [userId, `${input.firstName} ${input.lastName}`, input.timeZone, defaultProfile.id]);
      await client.query('INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + ($3::int * interval \'1 hour\'))', [userId, verification.hash, verificationHours]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }

  await email.sendVerificationEmail(input.email, verification.value, verificationHours);
  process.stdout.write(action === 'add' ? 'Second teacher account created. A verification email has been sent.\n' : replace ? 'Teacher account replaced. A verification email has been sent to the new address.\n' : verificationWasResent ? 'Teacher verification email resent.\n' : 'Teacher account created. A verification email has been sent.\n');
}

void (action === 'remove' ? removeTeacher() : activateTeacher()).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Teacher activation failed.'}\n`);
  process.exitCode = 1;
});
