/**
 * End-to-end API check against a throwaway database.
 *
 *   pnpm --filter @yassmine/api test:e2e
 *
 * Creates `yassmine_e2e` on the server from DATABASE_URL, runs every migration,
 * starts the API on port 4199 with emails written to a local outbox, exercises
 * classes, course plans, lessons and credits, then stops the API and drops the database.
 * Nothing is sent by email and the development database is never touched.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import * as argon2 from 'argon2';
import { Client } from 'pg';
import { emailLogo, renderEmail } from '../src/auth/email-template';

const apiRoot = resolve(__dirname, '..');
const port = 4199;
const base = `http://127.0.0.1:${port}/v1`;
const testDbName = 'yassmine_e2e';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required (it names the server; the e2e database is created next to it).');
const adminUrl = new URL(process.env.DATABASE_URL);
const testUrl = new URL(process.env.DATABASE_URL);
testUrl.pathname = `/${testDbName}`;
const outbox = mkdtempSync(join(tmpdir(), 'yassmine-outbox-'));

// Fresh secrets for this run only; the e2e process and the API share them.
process.env.AUTH_TOKEN_SECRET = randomBytes(32).toString('base64');
process.env.TOTP_ENCRYPTION_KEY = randomBytes(32).toString('base64');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { encryptSecret, newTotpSecret } = require('../src/auth/totp') as typeof import('../src/auth/totp');

const childEnv = {
  ...process.env,
  DATABASE_URL: testUrl.toString(),
  PORT: String(port),
  NODE_ENV: 'test',
  EMAIL_TRANSPORT: 'outbox',
  CREDITS_TICK_MS: '1000',
  REMINDERS_TICK_MS: '1000',
  EMAIL_OUTBOX_DIR: outbox,
  COURSE_FILES_DIR: `${outbox}-course-files`,
  PAYMENT_PROOFS_DIR: `${outbox}-proofs`,
  WEB_PUBLIC_URL: 'http://localhost:3000',
  SIGNUP_RATE_LIMIT: '1000',
  AUTH_COOKIE_PATH: '/v1/auth',
};

// ---------- fake Google (OAuth + Calendar) ----------
const fakeGoogle = { inserts: 0, revokes: 0, port: 0, server: undefined as Server | undefined };
const fakeMeetUrl = 'https://meet.google.com/fak-eabc-xyz';
async function startFakeGoogle() {
  fakeGoogle.server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      const send = (status: number, payload: unknown) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(payload)); };
      const url = new URL(request.url ?? '/', 'http://fake');
      if (url.pathname === '/token') {
        const form = new URLSearchParams(body);
        if (form.get('grant_type') === 'authorization_code' && form.get('code') === 'good') {
          const idToken = ['e30', Buffer.from(JSON.stringify({ email: 'teacher.google@gmail.com' })).toString('base64url'), 'sig'].join('.');
          return send(200, { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/calendar.events', id_token: idToken });
        }
        if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') === 'rt-1') return send(200, { access_token: 'at-1', expires_in: 3600 });
        return send(400, { error: 'invalid_grant' });
      }
      if (url.pathname === '/calendar/v3/calendars/primary/events' && request.method === 'POST') {
        if (request.headers.authorization !== 'Bearer at-1' || url.searchParams.get('conferenceDataVersion') !== '1') return send(401, { error: 'unauthorized' });
        const event = JSON.parse(body) as { conferenceData?: { createRequest?: { conferenceSolutionKey?: { type?: string } } } };
        if (event.conferenceData?.createRequest?.conferenceSolutionKey?.type !== 'hangoutsMeet') return send(400, { error: 'no meet requested' });
        fakeGoogle.inserts += 1;
        return send(200, { id: `evt-${fakeGoogle.inserts}`, hangoutLink: fakeMeetUrl, conferenceData: { createRequest: { status: { statusCode: 'success' } } } });
      }
      // Stands for the password leak service: only one password is "leaked".
      if (url.pathname.startsWith('/range/')) {
        if (leakServiceFailures > 0) { leakServiceFailures -= 1; return send(503, {}); }
        const sha1 = createHash('sha1').update(leakedPassword).digest('hex').toUpperCase();
        response.writeHead(200, { 'Content-Type': 'text/plain' });
        return response.end(`${'0'.repeat(35)}:1\r\n${url.pathname.endsWith(sha1.slice(0, 5)) ? sha1.slice(5) : 'F'.repeat(35)}:9`);
      }
      if (url.pathname === '/revoke') { fakeGoogle.revokes += 1; return send(200, {}); }
      return send(404, { error: 'not found' });
    });
  });
  await new Promise<void>((done) => fakeGoogle.server!.listen(0, '127.0.0.1', done));
  fakeGoogle.port = (fakeGoogle.server.address() as { port: number }).port;
  const fake = `http://127.0.0.1:${fakeGoogle.port}`;
  Object.assign(childEnv, {
    GOOGLE_CLIENT_ID: 'e2e-client', GOOGLE_CLIENT_SECRET: 'e2e-secret', GOOGLE_REDIRECT_URI: `http://127.0.0.1:${port}/v1/teacher/google/callback`,
    GOOGLE_AUTH_URL: `${fake}/auth`, GOOGLE_TOKEN_URL: `${fake}/token`, GOOGLE_REVOKE_URL: `${fake}/revoke`,
    PASSWORD_RANGE_URL: `${fake}/range`, GOOGLE_CALENDAR_API: `${fake}/calendar/v3`, GOOGLE_MEET_TICK_MS: '1000',
  });
}

/** How many of the next calls to the password leak service fail. */
let leakServiceFailures = 0;
const leakedPassword = 'leaked-in-the-e2e-test';

// ---------- tiny test harness ----------
const results: { name: string; ok: boolean; detail?: string }[] = [];
async function step(name: string, fn: () => Promise<void>) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (error) { results.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) }); }
}

class Actor {
  private cookies = new Map<string, string>();
  constructor(readonly label: string) { }
  private cookieHeader() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '); }

  async upload(path: string, fileName: string, content: Buffer) {
    const form = new FormData();
    form.append('file', new Blob([content]), fileName);
    const response = await fetch(`${base}${path}`, { method: 'POST', headers: { Cookie: this.cookieHeader() }, body: form });
    const text = await response.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: response.status, body: json };
  }

  async redirect(path: string) {
    const response = await fetch(`${base}${path}`, { headers: { Cookie: this.cookieHeader() }, redirect: 'manual' });
    return { status: response.status, location: response.headers.get('location') ?? '' };
  }

  async download(path: string) {
    const response = await fetch(`${base}${path}`, { headers: { Cookie: this.cookieHeader() } });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, body: response.ok ? null : bytes.toString('utf8'), bytes, disposition: response.headers.get('content-disposition') };
  }

  async call(method: string, path: string, body?: unknown) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), Cookie: this.cookieHeader() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const header of response.headers.getSetCookie()) {
      const [pair, ...attributes] = header.split(';');
      const [name, ...rest] = pair!.split('=');
      const value = rest.join('=');
      const expired = attributes.some((attribute) => /max-age=0\b/i.test(attribute.trim()) || /expires=thu, 01 jan 1970/i.test(attribute.trim()));
      if (!value || expired) this.cookies.delete(name!.trim()); else this.cookies.set(name!.trim(), value);
    }
    const text = await response.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: response.status, body: json };
  }
}

function expectStatus(result: { status: number; body: unknown }, expected: number, what: string) {
  assert.equal(result.status, expected, `${what}: expected ${expected}, got ${result.status} ${JSON.stringify(result.body)?.slice(0, 300)}`);
}

function totpNow(secret: string, offset = 0) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0; let value = 0; const bytes: number[] = [];
  for (const char of secret) { value = (value << 5) | alphabet.indexOf(char); bits += 5; if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const digest = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const index = digest[19]! & 15;
  return String((digest.readUInt32BE(index) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

function emailCountTo(address: string) {
  return readdirSync(outbox).filter((file) => (JSON.parse(readFileSync(join(outbox, file), 'utf8')) as { to: string }).to === address).length;
}

function latestEmailTo(address: string) {
  const files = readdirSync(outbox).sort().reverse();
  for (const file of files) {
    const email = JSON.parse(readFileSync(join(outbox, file), 'utf8')) as { to: string; subject: string; text: string };
    if (email.to === address) return email;
  }
  return null;
}

// ---------- environment ----------
async function withAdmin<T>(fn: (client: Client) => Promise<T>) {
  const client = new Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try { return await fn(client); } finally { await client.end(); }
}

async function resetDatabase() {
  await withAdmin(async (client) => {
    await client.query(`DROP DATABASE IF EXISTS ${testDbName} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${testDbName}`);
  });
  const migrate = spawnSync(process.execPath, ['--import', 'tsx', 'src/db/migrate.ts'], { cwd: apiRoot, env: childEnv, encoding: 'utf8' });
  if (migrate.status !== 0) throw new Error(`Migrations failed:\n${migrate.stderr || migrate.stdout}`);
}

async function startApi(): Promise<ChildProcess> {
  const api = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], { cwd: apiRoot, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  api.stdout!.on('data', (chunk) => { log += chunk; });
  api.stderr!.on('data', (chunk) => { log += chunk; });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (log.includes('ready on port')) return api;
    if (api.exitCode !== null) break;
    await new Promise((done) => setTimeout(done, 500));
  }
  api.kill();
  throw new Error(`API did not start:\n${log.slice(-2000)}`);
}

// ---------- scenario ----------
const tz = 'Africa/Tunis';
function civilDate(offsetDays: number) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offsetDays * 86_400_000));
}
function weekdayIn(offsetDays: number) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(new Date(Date.now() + offsetDays * 86_400_000));
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
}

async function run() {
  const db = new Client({ connectionString: testUrl.toString() });
  await db.connect();

  // Seed accounts directly (signup goes through HIBP and email verification).
  const password = randomBytes(12).toString('base64url');
  const hash = await argon2.hash(password, { type: argon2.argon2id });
  const ids: Record<string, string> = {};
  const seeds = [
    ['teacher', 'teacher@e2e.test', 'teacher', null, null, null],
    ['studentA', 'student-a@e2e.test', 'student', 'training', null, 'individual'],
    ['studentB', 'student-b@e2e.test', 'student', 'training', null, 'group'],
    ['studentC', 'student-c@e2e.test', 'student', 'support', 'middle', null],
    ['newcomer', 'newcomer@e2e.test', 'student', null, null, null],
    ['child', 'child@e2e.test', 'student', 'support', 'primary', null],
  ] as const;
  for (const [key, email, role, track, stage, format] of seeds) {
    const row = await db.query<{ id: string }>(
      `INSERT INTO users (email, role, time_zone, locale, email_verified_at, terms_accepted_at, terms_version, first_name, last_name, display_name,
                          date_of_birth, track, school_stage, preferred_format, onboarding_profile_completed_at)
       VALUES ($1, $2, 'Africa/Tunis', 'en', now(), now(), 'e2e', $3, 'Tester', $3 || ' Tester', '1990-01-01', $4, $5, $6, now()) RETURNING id`,
      [email, role, key, track, stage, format],
    );
    ids[key] = row.rows[0]!.id;
    await db.query('INSERT INTO credentials (user_id, password_hash) VALUES ($1, $2)', [ids[key], hash]);
  }
  await db.query('UPDATE teacher_profiles SET user_id = $1, display_name = $2 WHERE is_default', [ids.teacher, 'E2E Teacher']);
  const totpSecret = newTotpSecret();
  await db.query('INSERT INTO user_totp (user_id, secret_ciphertext, enabled_at) VALUES ($1, $2, now())', [ids.teacher, encryptSecret(totpSecret)]);

  const anonymous = new Actor('anonymous');
  const studentA = new Actor('studentA');
  const studentB = new Actor('studentB');
  const studentC = new Actor('studentC');
  const newcomer = new Actor('newcomer');
  const child = new Actor('child');
  const teacher = new Actor('teacher');
  const day = weekdayIn(2);
  const schedule = { startsOn: civilDate(0), endsOn: civilDate(60), slots: [{ weekday: day, startTime: '10:00' }] };
  let individual: any;
  let firstSession = '';
  let nextSession = '';
  let unitIds: string[] = [];
  let pdfId = '';
  let supportClass: any;
  const service = { general: '', speaking: '' };
  const pdf = Buffer.from('%PDF-1.4\n% e2e course material\n%%EOF\n');

  await step('sign in every role (teacher with TOTP)', async () => {
    for (const [actor, email] of [[studentA, 'student-a@e2e.test'], [studentB, 'student-b@e2e.test'], [studentC, 'student-c@e2e.test'], [newcomer, 'newcomer@e2e.test'], [child, 'child@e2e.test']] as const) {
      expectStatus(await actor.call('POST', '/auth/login', { email, password }), 200, `${actor.label} login`);
    }
    const first = await teacher.call('POST', '/auth/login', { email: 'teacher@e2e.test', password });
    expectStatus(first, 200, 'teacher login'); assert.equal(first.body.mfaRequired, true);
    expectStatus(await teacher.call('POST', '/auth/login/mfa', { code: totpNow(totpSecret) }), 200, 'teacher MFA');
  });

  await step('guided tour: opens once, remembered in the account', async () => {
    assert.equal((await studentA.call('GET', '/dashboard/student')).body.tourSeen, false);
    expectStatus(await anonymous.call('POST', '/dashboard/student/tour'), 401, 'not signed in');
    expectStatus(await teacher.call('POST', '/dashboard/student/tour'), 401, 'not a student');
    expectStatus(await studentA.call('POST', '/dashboard/student/tour'), 204, 'seen');
    expectStatus(await studentA.call('POST', '/dashboard/student/tour'), 204, 'seen again');
    assert.equal((await studentA.call('GET', '/dashboard/student')).body.tourSeen, true);
    assert.equal((await studentB.call('GET', '/dashboard/student')).body.tourSeen, false, 'only this student');
  });

  await step('signup: a short failure of the password check is retried', async () => {
    const strong = randomBytes(18).toString('base64url');
    const body = { email: 'retry@e2e.test', password: strong, passwordConfirmation: strong, dateOfBirth: '1990-03-04', termsAccepted: true, timeZone: tz, locale: 'fr' };
    leakServiceFailures = 3;
    const down = await anonymous.call('POST', '/auth/signup', body);
    expectStatus(down, 503, 'service down'); assert.equal(down.body.error.code, 'PASSWORD_CHECK_UNAVAILABLE');
    leakServiceFailures = 2;
    expectStatus(await anonymous.call('POST', '/auth/signup', body), 201, 'third try works');
    assert.equal(leakServiceFailures, 0);
  });

  await step('signup: a student under 18 gives the contact of a parent', async () => {
    const strong = randomBytes(18).toString('base64url');
    const body = { email: 'young@e2e.test', password: strong, passwordConfirmation: strong, dateOfBirth: '2016-03-04', termsAccepted: true, timeZone: tz, locale: 'en' };
    const missing = await anonymous.call('POST', '/auth/signup', body);
    expectStatus(missing, 400, 'no parent contact'); assert.ok(missing.body.error.fields.parentName && missing.body.error.fields.parentPhone && missing.body.error.fields.parentConsent);
    expectStatus(await anonymous.call('POST', '/auth/signup', { ...body, parentName: 'Mona', parentPhone: 'call me' }), 400, 'not a phone number');
    expectStatus(await anonymous.call('POST', '/auth/signup-guardian', body), 404, 'no guardian accounts');
    const created = await anonymous.call('POST', '/auth/signup', { ...body, parentName: 'Mona Tester', parentPhone: '+216 20 000 000', parentConsent: true });
    expectStatus(created, 201, 'created');
    // The verification email is in the language of the site when signing up.
    assert.equal(latestEmailTo('young@e2e.test')!.subject, 'Verify your Yassmine Academy email address');
    expectStatus(await anonymous.call('POST', '/auth/signup', { ...body, email: 'jeune@e2e.test', dateOfBirth: '1990-03-04', locale: 'fr' }), 201, 'French account');
    const french = latestEmailTo('jeune@e2e.test')!;
    assert.match(french.subject, /^Confirmez votre adresse e-mail/); assert.match(french.text, /verify-email#token=/);
    const row = await db.query("SELECT role, parent_name, parent_phone, parent_consent_at IS NOT NULL AS consent FROM users WHERE email = 'young@e2e.test'");
    assert.deepEqual(row.rows[0], { role: 'student', parent_name: 'Mona Tester', parent_phone: '+216 20 000 000', consent: true });
    expectStatus(await anonymous.call('POST', '/auth/signup', { ...body, email: 'other@e2e.test', parentName: 'Mona Tester', parentPhone: '+216 20 000 000', parentConsent: false }), 400, 'the parent must agree');
    // The contact can be corrected in the profile, and the teacher sees it.
    const profile = { displayName: 'child Tester', timeZone: tz, locale: 'en', learningGoal: 'School', parentName: 'Mona Tester', parentPhone: '+216 20 111 111' };
    const saved = await child.call('PUT', '/dashboard/student/profile', profile);
    expectStatus(saved, 200, 'profile'); assert.equal(saved.body.profile.parentPhone, '+216 20 111 111');
    assert.equal((await teacher.call('GET', `/teacher/students/${ids.child}`)).body.student.parentPhone, '+216 20 111 111');
  });

  await step('free trial booking is gone', async () => {
    expectStatus(await anonymous.call('GET', '/booking/availability?days=14'), 404, 'availability');
    expectStatus(await anonymous.call('POST', '/booking/trial', {}), 404, 'trial booking');
  });

  await step('a student without a track is sent back to the profile step', async () => {
    const status = await newcomer.call('GET', '/onboarding/status');
    assert.equal(status.body.nextPath, '/onboarding/profile');
    const missing = await newcomer.call('POST', '/onboarding/profile', { firstName: 'New', lastName: 'Comer', timeZone: 'Africa/Tunis', locale: 'en', learningGoal: 'School marks', track: 'support' });
    expectStatus(missing, 400, 'support without school stage');
    const saved = await newcomer.call('POST', '/onboarding/profile', { firstName: 'New', lastName: 'Comer', timeZone: 'Africa/Tunis', locale: 'en', learningGoal: 'School marks', track: 'support', schoolStage: 'primary' });
    expectStatus(saved, 201, 'profile with track');
    assert.notEqual(saved.body.nextPath, '/onboarding/profile');
  });

  await step('services and prices: catalogue, history and access', async () => {
    const start = await teacher.call('GET', '/teacher/services');
    expectStatus(start, 200, 'catalogue');
    assert.deepEqual(start.body.services.map((service: { name: string; prices: { group: number; individual: number } }) => [service.name, service.prices.individual, service.prices.group]), [
      ['General English', 40000, 30000], ['Speaking Club', 40000, 30000], ['Exam Preparation', 45000, 35000], ['Professional English', 45000, 35000],
    ]);
    assert.deepEqual(start.body.supportPrices, { primary: 20000, middle: 22000, secondary: 25000, baccalaureate: 30000 });
    expectStatus(await studentA.call('GET', '/teacher/services'), 401, 'teacher only');
    expectStatus(await studentA.call('PUT', '/teacher/support-prices', start.body.supportPrices), 401, 'teacher only');

    const input = { name: 'Kids English', description: 'Songs', prices: { group: 25500, individual: null } };
    const created = await teacher.call('POST', '/teacher/services', input);
    expectStatus(created, 201, 'create');
    const kids = created.body.services.find((service: { name: string }) => service.name === 'Kids English');
    assert.deepEqual(kids.prices, { group: 25500, individual: null });
    const duplicate = await teacher.call('POST', '/teacher/services', { ...input, name: 'kids english' });
    expectStatus(duplicate, 409, 'same name'); assert.equal(duplicate.body.error.code, 'SERVICE_NAME_TAKEN');
    expectStatus(await teacher.call('POST', '/teacher/services', { ...input, name: 'Free', prices: { group: null, individual: null } }), 400, 'no price');
    expectStatus(await teacher.call('POST', '/teacher/services', { ...input, name: 'Free', prices: { group: 0, individual: null } }), 400, 'zero price');

    expectStatus(await teacher.call('PUT', `/teacher/services/${kids.id}`, { ...input, prices: { group: 27000, individual: null } }), 200, 'new price');
    expectStatus(await teacher.call('PUT', `/teacher/services/${kids.id}`, { ...input, description: 'Songs and games', prices: { group: 27000, individual: null } }), 200, 'same price');
    const history = await db.query<{ amount_millimes: number }>('SELECT amount_millimes FROM session_prices WHERE service_id = $1 ORDER BY id', [kids.id]);
    assert.deepEqual(history.rows.map((row) => row.amount_millimes), [25500, 27000], 'one row per real change');
    await assert.rejects(db.query('UPDATE session_prices SET amount_millimes = 1 WHERE service_id = $1', [kids.id]), /append-only/);

    const archived = await teacher.call('POST', `/teacher/services/${kids.id}/archive`);
    expectStatus(archived, 200, 'archive');
    assert.equal(archived.body.services.find((service: { id: string }) => service.id === kids.id).archived, true);
    expectStatus(await teacher.call('POST', '/teacher/services', input), 201, 'name free after archiving');
    expectStatus(await teacher.call('POST', `/teacher/services/${kids.id}/restore`), 409, 'name taken again');
    expectStatus(await teacher.call('PUT', `/teacher/services/${ids.studentA}`, input), 404, 'unknown service');

    const support = await teacher.call('PUT', '/teacher/support-prices', { ...start.body.supportPrices, baccalaureate: 32000 });
    expectStatus(support, 200, 'support prices'); assert.equal(support.body.supportPrices.baccalaureate, 32000);
    expectStatus(await teacher.call('PUT', '/teacher/support-prices', { primary: 20000 }), 400, 'every level needs a price');
  });

  await step('students choose their services', async () => {
    const options = await newcomer.call('GET', '/learning/options');
    expectStatus(options, 200, 'options');
    const serviceId = (name: string) => options.body.services.find((service: { name: string }) => service.name === name)?.id as string;
    const speaking = serviceId('Speaking Club'); const general = serviceId('General English'); const kids = serviceId('Kids English');
    assert.ok(speaking && general && kids, 'active services');
    Object.assign(service, { general, speaking });
    // Enough credits for the scenarios that are not about them.
    for (const [student, serviceId, stage, format] of [['studentA', general, null, 'individual'], ['studentA', speaking, null, 'individual'], ['studentB', general, null, 'group'], ['studentB', speaking, null, 'group'],
    ['newcomer', general, null, 'group'], ['newcomer', speaking, null, 'group'], ['studentC', null, 'middle', 'group'], ['child', null, 'primary', 'group']] as const) {
      await db.query("INSERT INTO credit_entries (student_id, service_id, school_stage, format, delta, kind) VALUES ($1, $2, $3, $4, 50, 'manual')", [ids[student], serviceId, stage, format]);
    }
    expectStatus(await studentA.call('PUT', '/learning/choice', { track: 'training', preferredFormat: 'individual', serviceIds: [general] }), 200, 'A chooses');
    assert.equal(options.body.services.filter((service: { name: string }) => service.name === 'Kids English').length, 1, 'archived ones are hidden');
    expectStatus(await anonymous.call('GET', '/learning/options'), 401, 'anonymous');
    const offer = await anonymous.call('GET', '/public/offer');
    expectStatus(offer, 200, 'public services'); assert.equal(offer.body.services.length, options.body.services.length, 'the active services');
    assert.ok(!/price|\d{5}/i.test(JSON.stringify(offer.body.services.map(({ id: _id, ...item }: { id: string }) => item))), 'prices need an account');

    // A student from before services existed only has to choose them.
    assert.equal((await studentB.call('GET', '/onboarding/status')).body.nextPath, '/onboarding/course');
    const base = { track: 'training', preferredFormat: 'group' };
    const none = await studentB.call('PUT', '/learning/choice', { ...base, serviceIds: [] });
    expectStatus(none, 400, 'a service is required'); assert.ok(none.body.error.fields.serviceIds);
    const saved = await studentB.call('PUT', '/learning/choice', { ...base, serviceIds: [speaking, general] });
    expectStatus(saved, 200, 'two services');
    assert.deepEqual(saved.body.services.map((service: { name: string }) => service.name), ['General English', 'Speaking Club']);
    assert.notEqual((await studentB.call('GET', '/onboarding/status')).body.nextPath, '/onboarding/course');
    expectStatus(await studentB.call('PUT', '/learning/choice', { ...base, preferredFormat: 'individual', serviceIds: [kids] }), 400, 'group only service');
    expectStatus(await studentB.call('PUT', '/learning/choice', { ...base, serviceIds: [ids.studentA] }), 400, 'unknown service');
    assert.equal((await studentB.call('GET', '/learning/choice')).body.services.length, 2, 'a refused change keeps the choice');

    // Switching to school support forgets the services.
    const support = await studentB.call('PUT', '/learning/choice', { track: 'support', schoolStage: 'baccalaureate', serviceIds: [general] });
    expectStatus(support, 200, 'support'); assert.deepEqual(support.body, { track: 'support', schoolStage: 'baccalaureate', preferredFormat: null, services: [] });
    expectStatus(await studentB.call('PUT', '/learning/choice', { ...base, serviceIds: [speaking] }), 200, 'back to the course');
    const profile = { firstName: 'New', lastName: 'Comer', timeZone: 'Africa/Tunis', locale: 'en', learningGoal: 'Speak more' };
    expectStatus(await newcomer.call('POST', '/onboarding/profile', { ...profile, track: 'training', preferredFormat: 'group' }), 400, 'onboarding needs a service');
    expectStatus(await newcomer.call('POST', '/onboarding/profile', { ...profile, track: 'training', preferredFormat: 'group', serviceIds: [general] }), 201, 'onboarding with a service');
    assert.equal((await newcomer.call('GET', '/learning/choice')).body.services.length, 1);
  });

  await step('class shapes and capacities are enforced', async () => {
    expectStatus(await teacher.call('POST', '/teacher/classes', { name: 'Too big', track: 'support', format: 'group', schoolStage: 'middle', capacity: 11, ...schedule }), 400, 'support > 10');
    expectStatus(await teacher.call('POST', '/teacher/classes', { name: 'Too big', track: 'training', format: 'group', serviceId: service.general, capacity: 5, ...schedule }), 400, 'training group > 4');
    expectStatus(await teacher.call('POST', '/teacher/classes', { name: 'Solo support', track: 'support', format: 'individual', schoolStage: 'middle', ...schedule }), 400, 'support one-to-one');
    const noDay = await teacher.call('POST', '/teacher/classes', { name: 'No day', track: 'training', format: 'individual', serviceId: service.general, startsOn: civilDate(10), endsOn: civilDate(10), slots: [{ weekday: (weekdayIn(10) + 1) % 7, startTime: '10:00' }] });
    const noService = await teacher.call('POST', '/teacher/classes', { name: 'No service', track: 'training', format: 'group', ...schedule });
    expectStatus(noService, 400, 'service required'); assert.ok(noService.body.error.fields.serviceId);
    expectStatus(await teacher.call('POST', '/teacher/classes', { name: 'Support with service', track: 'support', format: 'group', schoolStage: 'middle', serviceId: service.general, ...schedule }), 400, 'no service in support');
    expectStatus(noDay, 400, 'no matching weekday'); assert.match(noDay.body.error.message, /There is no [A-Za-z]+day between/);
    expectStatus(await anonymous.call('GET', '/teacher/classes'), 401, 'anonymous');
    expectStatus(await studentA.call('GET', '/teacher/classes'), 401, 'student');
  });

  await step('teacher creates a one-to-one class; sessions are generated', async () => {
    const created = await teacher.call('POST', '/teacher/classes', { name: 'One-to-one A', track: 'training', format: 'individual', serviceId: service.general, ...schedule });
    expectStatus(created, 201, 'create class');
    individual = created.body;
    assert.equal(individual.class.capacity, 1);
    assert.ok(individual.sessions.length >= 7, `expected weekly sessions, got ${individual.sessions.length}`);
    assert.ok(individual.sessions.every((session: { status: string }) => session.status === 'scheduled'));
    firstSession = individual.sessions[0].id;
    nextSession = individual.sessions[1].id;
    const minutes = (session: { startsAt: string; endsAt: string }) => (Date.parse(session.endsAt) - Date.parse(session.startsAt)) / 60_000;
    assert.ok(individual.sessions.every((session: { startsAt: string; endsAt: string }) => minutes(session) === 60), 'English course sessions last 1 h by default');
    assert.equal(individual.class.slots[0].durationMinutes, 60);
  });

  await step('overlapping schedule is refused with the conflicting dates', async () => {
    const clash = await teacher.call('POST', '/teacher/classes', { name: 'Clash', track: 'training', format: 'group', serviceId: service.speaking, ...schedule });
    expectStatus(clash, 409, 'conflict');
    assert.equal(clash.body.error.code, 'SCHEDULE_CONFLICT');
    assert.ok(clash.body.error.conflicts.length >= 7);
    const list = await teacher.call('GET', '/teacher/classes');
    assert.equal(list.body.classes.length, 1, 'nothing kept from the refused class');
  });

  await step('members: service, format, track and capacity', async () => {
    const candidates = await teacher.call('GET', `/teacher/classes/${individual.class.id}/candidates`);
    const candidateIds = candidates.body.students.map((student: { id: string }) => student.id);
    assert.ok(candidateIds.includes(ids.studentA), 'wants this service one-to-one');
    assert.ok(!candidateIds.includes(ids.studentB) && !candidateIds.includes(ids.newcomer), 'another service or format is not listed');
    assert.ok(!candidateIds.includes(ids.studentC), 'support student not offered for training');
    expectStatus(await teacher.call('POST', `/teacher/classes/${individual.class.id}/members`, { studentId: ids.studentC }), 409, 'track mismatch');
    expectStatus(await teacher.call('POST', `/teacher/classes/${individual.class.id}/members`, { studentId: ids.studentA }), 201, 'add A');
    const full = await teacher.call('POST', `/teacher/classes/${individual.class.id}/members`, { studentId: ids.studentB });
    expectStatus(full, 409, 'class full'); assert.equal(full.body.error.code, 'CLASS_FULL');
  });

  await step('student sees class sessions but cannot cancel them', async () => {
    const dashboard = await studentA.call('GET', '/dashboard/student');
    expectStatus(dashboard, 200, 'dashboard');
    const upcoming = dashboard.body.upcomingLessons.find((lesson: { id: string }) => lesson.id === firstSession);
    assert.ok(upcoming, 'first session listed');
    assert.equal(upcoming.className, 'One-to-one A'); assert.equal(upcoming.canCancel, false);
    const detail = await studentA.call('GET', `/lessons/${firstSession}`);
    expectStatus(detail, 200, 'detail'); assert.equal(detail.body.canCancel, false);
    expectStatus(await studentA.call('POST', `/lessons/${firstSession}/cancel`), 403, 'student cancel');
    expectStatus(await studentB.call('GET', `/lessons/${firstSession}`), 403, 'non-member');
    expectStatus(await child.call('GET', `/lessons/${firstSession}`), 403, 'another student');
    const teacherLessons = await teacher.call('GET', '/teacher/lessons');
    const row = teacherLessons.body.upcomingLessons.find((lesson: { id: string }) => lesson.id === firstSession);
    assert.equal(row?.studentName, 'One-to-one A'); assert.equal(row?.classId, individual.class.id);
  });

  await step('teacher builds the course plan with a private file', async () => {
    let detail: any;
    for (const [title, body] of [['Introductions', 'Greetings and small talk.'], ['Daily routines', 'Present simple.'], ['Travel', 'Airport vocabulary.']]) {
      detail = await teacher.call('POST', `/teacher/classes/${individual.class.id}/units`, { title, body });
      expectStatus(detail, 201, `unit ${title}`);
    }
    unitIds = detail.body.units.map((unit: { id: string }) => unit.id);
    assert.deepEqual(detail.body.units.map((unit: { position: number }) => unit.position), [1, 2, 3]);
    const uploaded = await teacher.upload(`/teacher/units/${unitIds[0]}/files`, 'lesson-1.pdf', pdf);
    expectStatus(uploaded, 201, 'upload pdf');
    pdfId = uploaded.body.units[0].files[0].id;
    const disguised = await teacher.upload(`/teacher/units/${unitIds[0]}/files`, 'virus.pdf', Buffer.from('MZ\x90\x00 not a pdf'));
    expectStatus(disguised, 400, 'disguised file');
  });

  await step('titles are visible, content stays locked before the session', async () => {
    const course = await studentA.call('GET', '/course');
    expectStatus(course, 200, 'course');
    assert.equal(course.body.class.name, 'One-to-one A');
    assert.deepEqual(course.body.units.map((unit: { title: string }) => unit.title), ['Introductions', 'Daily routines', 'Travel']);
    assert.ok(course.body.units.every((unit: { unlocked: boolean; body?: string }) => !unit.unlocked && unit.body === undefined), 'nothing unlocked');
    assert.ok(course.body.units[0].unlocksAt, 'unlock date shown');
    expectStatus(await studentA.download(`/course/files/${pdfId}`), 403, 'locked file');
    expectStatus(await studentB.download(`/course/files/${pdfId}`), 403, 'non-member file');
    expectStatus(await teacher.download(`/course/files/${pdfId}`), 200, 'teacher file');
  });

  // The first session takes place: move it three days into the past.
  await db.query(`UPDATE lessons SET starts_at = date_trunc('hour', now()) - interval '3 days', ends_at = date_trunc('hour', now()) - interval '3 days' + interval '1 hour' WHERE id = $1`, [firstSession]);
  // Student A was in the class before that session took place.
  await db.query("UPDATE class_members SET joined_at = now() - interval '10 days' WHERE student_id = $1", [ids.studentA]);

  await step('after the session, unit 1 opens (and only unit 1)', async () => {
    const course = await studentA.call('GET', '/course');
    const [first, second] = course.body.units;
    assert.equal(first.unlocked, true); assert.equal(first.body, 'Greetings and small talk.'); assert.equal(first.files.length, 1);
    assert.equal(second.unlocked, false); assert.equal(second.body, undefined);
    const file = await studentA.download(`/course/files/${pdfId}`);
    expectStatus(file, 200, 'unlocked file');
    assert.ok(file.bytes.equals(pdf), 'same bytes');
    assert.match(file.disposition ?? '', /attachment; filename\*=UTF-8''lesson-1\.pdf/);
  });

  await step('reordering moves content in and out of the open slots', async () => {
    const reordered = await teacher.call('PUT', `/teacher/classes/${individual.class.id}/units/order`, { unitIds: [unitIds[2], unitIds[0], unitIds[1]] });
    expectStatus(reordered, 200, 'reorder');
    const course = await studentA.call('GET', '/course');
    assert.equal(course.body.units[0].title, 'Travel'); assert.equal(course.body.units[0].unlocked, true);
    assert.equal(course.body.units[1].title, 'Introductions'); assert.equal(course.body.units[1].unlocked, false);
    expectStatus(await studentA.download(`/course/files/${pdfId}`), 403, 'file locked again');
    expectStatus(await teacher.call('PUT', `/teacher/classes/${individual.class.id}/units/order`, { unitIds }), 200, 'restore order');
  });

  await step('teacher records the session; materials reach the student, private notes do not', async () => {
    const recorded = await teacher.call('PUT', `/lessons/${firstSession}`, { outcome: 'completed', sharedNotes: 'Great start.', privateNotes: 'PRIVATE-MARKER' });
    expectStatus(recorded, 200, 'record');
    expectStatus(await teacher.call('POST', `/lessons/${firstSession}/homework`, { title: 'Introduce yourself', instructions: 'Write five sentences.', dueAt: null }), 201, 'homework');
    const learning = await studentA.call('GET', '/lessons/learning');
    assert.equal(learning.body.homework.length, 1);
    assert.ok(learning.body.notes.some((note: { notes: string }) => note.notes === 'Great start.'));
    const detail = await studentA.call('GET', `/lessons/${firstSession}`);
    assert.ok(!JSON.stringify(detail.body).includes('PRIVATE-MARKER'));
    assert.equal(detail.body.homework.length, 1);
    const teacherView = await teacher.call('GET', `/lessons/${firstSession}`);
    assert.equal(teacherView.body.homework.length, 1, 'teacher sees each item once');
  });

  await step('meeting link: hidden from students until 5 minutes before', async () => {
    const tooEarly = await teacher.call('POST', `/lessons/${nextSession}/start-meet`);
    expectStatus(tooEarly, 409, 'start days before');
    expectStatus(await teacher.call('PUT', `/teacher/classes/${individual.class.id}/meeting`, { meetingUrl: 'http://insecure.example' }), 400, 'http link refused');
    const saved = await teacher.call('PUT', `/teacher/classes/${individual.class.id}/meeting`, { meetingUrl: 'https://meet.google.com/abc-defg-hij' });
    expectStatus(saved, 200, 'save meeting link');
    assert.equal(saved.body.class.meetingUrl, 'https://meet.google.com/abc-defg-hij');
    const early = await studentA.call('GET', `/lessons/${nextSession}`);
    assert.equal(early.body.videoUrl, null, 'no link days before');
    assert.ok(early.body.joinOpensAt, 'join time announced');
    assert.equal((await teacher.call('GET', `/lessons/${nextSession}`)).body.videoUrl, 'https://meet.google.com/abc-defg-hij', 'teacher sees the link');
    const course = await studentA.call('GET', '/course');
    assert.equal(course.body.class.meetingUrl, null, 'course page never leaks the link');
    // Six minutes before the start: still closed. Four minutes before: open.
    await db.query("UPDATE lessons SET starts_at = now() + interval '6 minutes', ends_at = now() + interval '66 minutes' WHERE id = $1", [nextSession]);
    assert.equal((await studentA.call('GET', `/lessons/${nextSession}`)).body.videoUrl, null, 'closed at T-6');
    expectStatus(await teacher.call('POST', `/lessons/${nextSession}/start-meet`), 409, 'teacher start at T-6');
    await db.query("UPDATE lessons SET starts_at = now() + interval '4 minutes', ends_at = now() + interval '64 minutes' WHERE id = $1", [nextSession]);
    assert.equal((await studentA.call('GET', `/lessons/${nextSession}`)).body.videoUrl, 'https://meet.google.com/abc-defg-hij', 'open at T-4');
    const dashboard = await studentA.call('GET', '/dashboard/student');
    assert.equal(dashboard.body.upcomingLessons.find((lesson: { id: string }) => lesson.id === nextSession)?.videoUrl, 'https://meet.google.com/abc-defg-hij');
  });

  await step('Google Meet notifies the class members, once per session', async () => {
    const meetNotifications = async () => (await studentA.call('GET', '/notifications')).body.notifications.filter((item: { lessonId: string }) => item.lessonId === nextSession).length;
    expectStatus(await teacher.call('POST', `/lessons/${nextSession}/resend-notification`), 409, 'nothing to resend before the start');
    const first = await teacher.call('POST', `/lessons/${nextSession}/start-meet`);
    expectStatus(first, 200, 'start meet');
    assert.equal(first.body.notified, true); assert.ok(first.body.notifiedAt);
    assert.equal(await meetNotifications(), 1);
    assert.ok(latestEmailTo('student-a@e2e.test'), 'email to the student');
    const emails = emailCountTo('student-a@e2e.test');
    // Clicking "Start lesson" again (or twice at once) only reopens the meeting.
    const again = await Promise.all([teacher.call('POST', `/lessons/${nextSession}/start-meet`), teacher.call('POST', `/lessons/${nextSession}/start-meet`)]);
    for (const response of again) { expectStatus(response, 200, 'reopen'); assert.equal(response.body.notified, false); assert.equal(response.body.meetUrl, first.body.meetUrl); }
    assert.equal(await meetNotifications(), 1, 'no second notification');
    assert.equal(emailCountTo('student-a@e2e.test'), emails, 'no second email');
    assert.equal((await teacher.call('GET', `/lessons/${nextSession}`)).body.studentsNotifiedAt, first.body.notifiedAt, 'teacher sees when');
    assert.equal((await studentA.call('GET', `/lessons/${nextSession}`)).body.studentsNotifiedAt, undefined, 'teacher only');
    // Resending on purpose: refused right after, allowed after 2 minutes, teacher only.
    expectStatus(await teacher.call('POST', `/lessons/${nextSession}/resend-notification`), 409, 'too soon');
    await db.query("UPDATE lessons SET students_notified_at = now() - interval '3 minutes' WHERE id = $1", [nextSession]);
    expectStatus(await studentA.call('POST', `/lessons/${nextSession}/resend-notification`), 403, 'student cannot resend');
    const resent = await teacher.call('POST', `/lessons/${nextSession}/resend-notification`);
    expectStatus(resent, 200, 'resend'); assert.equal(resent.body.notified, true);
    assert.equal(await meetNotifications(), 2, 'resent notification');
    assert.equal(emailCountTo('student-a@e2e.test'), emails + 1, 'resent email');
    // Put the session back in the future so later steps can use the time slot.
    await db.query("UPDATE lessons SET starts_at = now() + interval '200 days', ends_at = now() + interval '200 days 1 hour' WHERE id = $1", [nextSession]);
  });

  await step('support group: a young student joins and gets the meeting', async () => {
    const created = await teacher.call('POST', '/teacher/classes', { name: 'Primary group', track: 'support', format: 'group', schoolStage: 'primary', startsOn: civilDate(0), endsOn: civilDate(30), slots: [{ weekday: day, startTime: '14:00' }] });
    expectStatus(created, 201, 'support class');
    supportClass = created.body;
    assert.equal(supportClass.class.capacity, 10);
    const added = await teacher.call('POST', `/teacher/classes/${supportClass.class.id}/members`, { studentId: ids.child });
    expectStatus(added, 201, 'add child');
    assert.equal(added.body.members[0].email, 'child@e2e.test');
    const session = (await child.call('GET', '/dashboard/student')).body.upcomingLessons[0];
    assert.equal(session?.className, 'Primary group');
    expectStatus(await teacher.call('POST', `/lessons/${session.id}/start-meet`), 409, 'no meeting link yet');
    expectStatus(await teacher.call('PUT', `/teacher/classes/${supportClass.class.id}/meeting`, { meetingUrl: 'https://meet.google.com/xyz-abcd-efg' }), 200, 'support class link');
    await db.query("UPDATE lessons SET starts_at = now() + interval '3 minutes', ends_at = now() + interval '93 minutes' WHERE id = $1", [session.id]);
    expectStatus(await teacher.call('POST', `/lessons/${session.id}/start-meet`), 200, 'meet');
    assert.equal((await child.call('GET', `/lessons/${session.id}`)).body.videoUrl, 'https://meet.google.com/xyz-abcd-efg', 'the student can join');
    assert.ok(latestEmailTo('child@e2e.test'), 'invitation received');
  });

  await step('Google Meet links are created automatically 5 minutes before', async () => {
    const before = await teacher.call('GET', '/teacher/google');
    assert.equal(before.body.configured, true); assert.equal(before.body.connected, false);
    const connect = await teacher.redirect('/teacher/google/connect');
    expectStatus({ status: connect.status, body: connect.location }, 302, 'connect redirect');
    const consent = new URL(connect.location);
    assert.equal(consent.searchParams.get('client_id'), 'e2e-client');
    assert.match(consent.searchParams.get('scope') ?? '', /calendar\.events/);
    assert.equal(consent.searchParams.get('access_type'), 'offline');
    const state = consent.searchParams.get('state')!;
    const forged = await studentA.redirect(`/teacher/google/callback?code=good&state=${encodeURIComponent(state)}`);
    assert.match(forged.location, /google=failed/, 'student cannot complete the teacher connection');
    assert.equal((await teacher.call('GET', '/teacher/google')).body.connected, false);
    const badState = await teacher.redirect('/teacher/google/callback?code=good&state=forged');
    assert.match(badState.location, /google=failed/);
    const done = await teacher.redirect(`/teacher/google/callback?code=good&state=${encodeURIComponent(state)}`);
    assert.match(done.location, /\/teacher\/dashboard\/classes\?google=connected$/);
    const after = await teacher.call('GET', '/teacher/google');
    assert.equal(after.body.connected, true); assert.equal(after.body.email, 'teacher.google@gmail.com');

    // A class without a fixed link: its sessions get a Meet automatically.
    await db.query("UPDATE lessons SET starts_at = now() + interval '300 days', ends_at = now() + interval '300 days 90 minutes' WHERE class_id = $1 AND starts_at < now() + interval '1 day'", [supportClass.class.id]);
    const created = await teacher.call('POST', '/teacher/classes', { name: 'Auto Meet', track: 'training', format: 'group', serviceId: service.speaking, startsOn: civilDate(0), endsOn: civilDate(20), slots: [{ weekday: day, startTime: '20:00' }] });
    expectStatus(created, 201, 'class without link');
    expectStatus(await teacher.call('POST', `/teacher/classes/${created.body.class.id}/members`, { studentId: ids.studentB }), 201, 'add B');
    await db.query("UPDATE class_members SET joined_at = now() - interval '1 day' WHERE student_id = $1 AND left_at IS NULL", [ids.studentB]);
    const [soon, later] = created.body.sessions as { id: string }[];
    assert.equal((await studentB.call('GET', `/lessons/${soon!.id}`)).body.videoUrl, null, 'nothing before the window');
    assert.equal(fakeGoogle.inserts, 0, 'no meeting created early');
    await db.query("UPDATE lessons SET starts_at = now() + interval '3 minutes', ends_at = now() + interval '63 minutes' WHERE id = $1", [soon!.id]);
    // The background job (every second in this test) creates the Meet.
    let link: string | null = null;
    for (let attempt = 0; attempt < 20 && !link; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      link = (await db.query<{ video_url: string | null }>('SELECT video_url FROM lessons WHERE id = $1', [soon!.id])).rows[0]?.video_url ?? null;
    }
    assert.equal(link, fakeMeetUrl, 'Meet created by the background job');
    const studentView = await studentB.call('GET', `/lessons/${soon!.id}`);
    assert.equal(studentView.body.videoUrl, fakeMeetUrl, 'student can join');
    await Promise.all([studentB.call('GET', `/lessons/${soon!.id}`), teacher.call('GET', `/lessons/${soon!.id}`), studentB.call('GET', '/dashboard/student')]);
    assert.equal(fakeGoogle.inserts, 1, 'exactly one meeting per session');
    assert.equal((await studentB.call('GET', `/lessons/${later!.id}`)).body.videoUrl, null, 'later sessions stay closed');
    expectStatus(await teacher.call('POST', `/lessons/${soon!.id}/start-meet`), 200, 'teacher starts');
    assert.equal(after.body.creationMode, 'automatic', 'automatic by default');

    // Manual mode: nothing is created before the teacher clicks "Start lesson".
    expectStatus(await studentB.call('PUT', '/teacher/google/mode', { creationMode: 'manual' }), 401, 'student cannot change the mode');
    expectStatus(await teacher.call('PUT', '/teacher/google/mode', { creationMode: 'sometimes' }), 400, 'unknown mode');
    const manual = await teacher.call('PUT', '/teacher/google/mode', { creationMode: 'manual' });
    expectStatus(manual, 200, 'manual mode'); assert.equal(manual.body.creationMode, 'manual');
    // Free the slot first (one teacher, one session at a time).
    await db.query("UPDATE lessons SET starts_at = now() + interval '320 days', ends_at = now() + interval '320 days 1 hour' WHERE id = $1", [soon!.id]);
    await db.query("UPDATE lessons SET starts_at = now() + interval '3 minutes', ends_at = now() + interval '63 minutes' WHERE id = $1", [later!.id]);
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    const overview = await teacher.call('GET', '/teacher/dashboard');
    assert.equal(overview.body.nextLesson?.id, later!.id, 'overview shows the very next session');
    await db.query("UPDATE lessons SET starts_at = now() - interval '2 minutes' WHERE id = $1", [later!.id]);
    assert.equal((await teacher.call('GET', '/teacher/dashboard')).body.nextLesson?.id, later!.id, 'still shown once in progress');
    const waiting = await studentB.call('GET', `/lessons/${later!.id}`);
    assert.equal(waiting.body.videoUrl, null, 'no link before the teacher starts');
    assert.equal(waiting.body.waitsForTeacher, true, 'student waits for the teacher');
    const dashboardWaiting = (await studentB.call('GET', '/dashboard/student')).body.upcomingLessons.find((lesson: { id: string }) => lesson.id === later!.id);
    assert.equal(dashboardWaiting?.waitsForTeacher, true, 'dashboard also says waiting');
    assert.equal(fakeGoogle.inserts, 1, 'background job does nothing in manual mode');
    const started = await teacher.call('POST', `/lessons/${later!.id}/start-meet`);
    expectStatus(started, 200, 'teacher starts in manual mode');
    assert.equal(fakeGoogle.inserts, 2, 'Meet created on Start lesson');
    const joined = await studentB.call('GET', `/lessons/${later!.id}`);
    assert.equal(joined.body.videoUrl, fakeMeetUrl, 'student can join after the start'); assert.equal(joined.body.waitsForTeacher, false);
    await db.query("UPDATE lessons SET starts_at = now() + interval '330 days', ends_at = now() + interval '330 days 1 hour' WHERE id = $1", [later!.id]);
    const disconnected = await teacher.call('DELETE', '/teacher/google');
    expectStatus(disconnected, 200, 'disconnect'); assert.equal(disconnected.body.connected, false);
    assert.equal(fakeGoogle.revokes, 1, 'access revoked at Google');
    await db.query("UPDATE lessons SET starts_at = now() + interval '320 days', ends_at = now() + interval '320 days 1 hour' WHERE id = $1", [soon!.id]);
    expectStatus(await teacher.call('DELETE', `/teacher/classes/${created.body.class.id}/members/${ids.studentB}`), 200, 'B leaves the class');
  });

  await step('teacher overview: upcoming sessions are searchable, filterable and paged', async () => {
    type Overview = { id: string; classId: string | null; studentName: string; startsAt: string };
    const all = await teacher.call('GET', '/teacher/lessons/upcoming?pageSize=5');
    expectStatus(all, 200, 'upcoming page');
    assert.equal(all.body.total, (await teacher.call('GET', '/teacher/dashboard')).body.upcomingCount, 'same count as the overview');
    assert.ok(all.body.total > 5, 'enough sessions to page');
    assert.equal(all.body.lessons.length, 5);
    const second = await teacher.call('GET', '/teacher/lessons/upcoming?pageSize=5&page=2');
    const firstIds = new Set((all.body.lessons as Overview[]).map((lesson) => lesson.id));
    assert.ok((second.body.lessons as Overview[]).every((lesson) => !firstIds.has(lesson.id)), 'pages do not overlap');
    assert.ok(all.body.lessons[4].startsAt <= second.body.lessons[0].startsAt, 'start order across pages');
    assert.ok((all.body.classes as { name: string }[]).some((item) => item.name === 'Primary group'), 'class filter options');

    const classes = await teacher.call('GET', '/teacher/lessons/upcoming?type=class&pageSize=50');
    assert.ok((classes.body.lessons as Overview[]).every((lesson) => lesson.classId), 'class sessions only');
    const individual = await teacher.call('GET', '/teacher/lessons/upcoming?type=individual&pageSize=50');
    assert.ok((individual.body.lessons as Overview[]).every((lesson) => !lesson.classId), 'individual lessons only');
    assert.equal(classes.body.total + individual.body.total, all.body.total);

    const oneClass = await teacher.call('GET', `/teacher/lessons/upcoming?classId=${supportClass.class.id}&pageSize=50`);
    assert.ok(oneClass.body.total > 0 && (oneClass.body.lessons as Overview[]).every((lesson) => lesson.classId === supportClass.class.id), 'one class');
    const byName = await teacher.call('GET', '/teacher/lessons/upcoming?q=primary&pageSize=50');
    assert.equal(byName.body.total, oneClass.body.total, 'search by class name, case-insensitive');
    const byMember = await teacher.call('GET', '/teacher/lessons/upcoming?q=child%20tester&pageSize=50');
    assert.ok(byMember.body.total > 0 && (byMember.body.lessons as Overview[]).every((lesson) => lesson.classId === supportClass.class.id), 'search by class member');
    assert.equal((await teacher.call('GET', '/teacher/lessons/upcoming?q=%25')).body.total, 0, '% is not a wildcard');
    assert.equal((await teacher.call('GET', '/teacher/lessons/upcoming?q=nobody-matches-this')).body.total, 0);

    const from = new Date(Date.now() + 100 * 86_400_000).toISOString();
    const late = await teacher.call('GET', `/teacher/lessons/upcoming?from=${encodeURIComponent(from)}&pageSize=50`);
    assert.ok((late.body.lessons as Overview[]).every((lesson) => lesson.startsAt >= from), 'period filter');
    assert.ok(late.body.total < all.body.total);

    expectStatus(await teacher.call('GET', '/teacher/lessons/upcoming?pageSize=500'), 400, 'page size capped');
    expectStatus(await teacher.call('GET', '/teacher/lessons/upcoming?type=other'), 400, 'unknown type');
    expectStatus(await teacher.call('GET', '/teacher/lessons/upcoming?classId=not-a-uuid'), 400, 'bad class id');
    expectStatus(await studentA.call('GET', '/teacher/lessons/upcoming'), 401, 'teacher only');
  });

  await step('every list: search, filters and pages for each role', async () => {
    type Row = { id: string; classId?: string | null; className?: string | null; status: string; startsAt: string; endsAt: string };
    const now = new Date().toISOString();
    // Teacher: past sessions, status filter, one student's sessions.
    const past = await teacher.call('GET', '/teacher/lessons/search?relation=past&pageSize=50');
    expectStatus(past, 200, 'past sessions');
    assert.ok(past.body.total > 0 && (past.body.lessons as Row[]).every((lesson) => lesson.endsAt <= now && lesson.status !== 'cancelled'), 'finished, not cancelled');
    for (let index = 1; index < past.body.lessons.length; index += 1) assert.ok(past.body.lessons[index - 1].startsAt >= past.body.lessons[index].startsAt, 'latest first');
    const done = await teacher.call('GET', '/teacher/lessons/search?relation=past&status=completed&pageSize=50');
    assert.ok(done.body.total > 0 && (done.body.lessons as Row[]).every((lesson) => lesson.status === 'completed'), 'status filter');
    const forA = await teacher.call('GET', `/teacher/lessons/search?relation=upcoming&studentId=${ids.studentA}&pageSize=50`);
    const ownA = await studentA.call('GET', '/dashboard/student/lessons?relation=upcoming&pageSize=50');
    expectStatus(ownA, 200, 'student list');
    assert.ok(forA.body.total > 0);
    assert.equal(forA.body.total, ownA.body.total, 'teacher and student see the same sessions');
    assert.deepEqual((forA.body.lessons as Row[]).map((lesson) => lesson.id), (ownA.body.lessons as Row[]).map((lesson) => lesson.id));

    // Student: pages, type filter, past history.
    const page1 = await studentA.call('GET', '/dashboard/student/lessons?relation=upcoming&pageSize=5');
    assert.equal(page1.body.lessons.length, Math.min(5, ownA.body.total));
    assert.equal((await studentA.call('GET', '/dashboard/student/lessons?relation=upcoming&type=individual')).body.total, 0, 'A only has class sessions');
    const pastA = await studentA.call('GET', '/dashboard/student/lessons?relation=past');
    assert.ok(pastA.body.total > 0 && (pastA.body.lessons as Row[]).every((lesson) => lesson.endsAt <= now));
    expectStatus(await studentA.call('GET', '/dashboard/student/lessons?relation=later'), 400, 'unknown relation');
    expectStatus(await teacher.call('GET', '/dashboard/student/lessons'), 401, 'students only');

    // A second student only sees their own sessions.
    const own = await child.call('GET', '/dashboard/student/lessons?relation=upcoming&pageSize=5');
    expectStatus(own, 200, 'own list');
    assert.ok(own.body.total > 0 && (own.body.lessons as Row[]).every((lesson) => lesson.className === 'Primary group'));

    // Teacher's students.
    const students = await teacher.call('GET', '/teacher/students/search?pageSize=5');
    expectStatus(students, 200, 'students');
    assert.ok(students.body.total >= 3 && students.body.students.length <= 5);
    const byEmail = await teacher.call('GET', '/teacher/students/search?q=student-a%40e2e');
    assert.deepEqual(byEmail.body.students.map((student: { id: string }) => student.id), [ids.studentA], 'search by email');
    const support = await teacher.call('GET', '/teacher/students/search?track=support&pageSize=50');
    assert.ok(support.body.total > 0 && support.body.students.every((student: { track: string }) => student.track === 'support'), 'track filter');
    const primary = await teacher.call('GET', '/teacher/students/search?track=support&schoolStage=primary&pageSize=50');
    assert.ok(primary.body.students.some((student: { id: string; classes: { name: string }[] }) => student.id === ids.child && student.classes[0]?.name === 'Primary group'), 'class shown');
    const speaking = (await studentA.call('GET', '/learning/options')).body.services.find((service: { name: string }) => service.name === 'Speaking Club').id;
    expectStatus(await studentA.call('PUT', '/learning/choice', { track: 'training', preferredFormat: 'individual', serviceIds: [speaking] }), 409, 'the service of an active class cannot be dropped');
    expectStatus(await studentA.call('PUT', '/learning/choice', { track: 'training', preferredFormat: 'individual', serviceIds: [service.general, speaking] }), 200, 'A adds a service');
    expectStatus(await studentA.call('PUT', '/learning/choice', { track: 'support', schoolStage: 'middle' }), 409, 'no track change while in a class');
    const speakers = await teacher.call('GET', `/teacher/students/search?serviceId=${speaking}&pageSize=50`);
    expectStatus(speakers, 200, 'service filter');
    assert.ok(speakers.body.students.some((student: { id: string }) => student.id === ids.studentA));
    assert.ok(speakers.body.students.every((student: { services: { id: string }[] }) => student.services.some((service) => service.id === speaking)), 'only students who want it');
    const waiting = await teacher.call('GET', '/teacher/students/search?membership=no_class&pageSize=50');
    assert.ok(waiting.body.students.every((student: { classes: unknown[] }) => student.classes.length === 0), 'waiting for a class');
    assert.ok(waiting.body.students.some((student: { id: string }) => student.id === ids.newcomer), 'a new student who never had a class is listed');
    const waitingSpeaking = await teacher.call('GET', `/teacher/students/search?membership=no_class&serviceId=${speaking}&pageSize=50`);
    assert.ok(waitingSpeaking.body.students.some((student: { id: string }) => student.id === ids.studentA), 'in a class, but not for this service');
    const inGeneral = await teacher.call('GET', `/teacher/students/search?membership=in_class&serviceId=${service.general}&pageSize=50`);
    assert.deepEqual(inGeneral.body.students.map((student: { id: string }) => student.id), [ids.studentA], 'in a class for this service');
    const byClass = await teacher.call('GET', '/teacher/students/search?q=primary%20group');
    assert.ok(byClass.body.students.some((student: { id: string }) => student.id === ids.child), 'search by class name');
    expectStatus(await teacher.call('GET', '/teacher/students/search?track=music'), 400, 'unknown track');
    expectStatus(await studentA.call('GET', '/teacher/students/search'), 401, 'teacher only');

    // Notifications: unchanged without parameters, paged with them.
    const plain = await studentA.call('GET', '/notifications');
    assert.equal(plain.body.total, undefined, 'no paging without parameters');
    const paged = await studentA.call('GET', '/notifications?pageSize=5&type=google_meet');
    expectStatus(paged, 200, 'paged notifications');
    assert.ok(paged.body.total >= 1 && paged.body.notifications.every((item: { type: string }) => item.type === 'google_meet'));
    const unread = await studentA.call('GET', '/notifications?state=unread');
    assert.ok(unread.body.notifications.every((item: { readAt: string | null }) => item.readAt === null));
    assert.equal((await studentA.call('GET', '/notifications?q=no-such-words-here')).body.total, 0, 'search');
    expectStatus(await studentA.call('GET', '/notifications?state=maybe'), 400, 'unknown state');
    const childNotes = await child.call('GET', '/notifications?pageSize=5');
    expectStatus(childNotes, 200, 'notifications'); assert.ok(typeof childNotes.body.total === 'number');
  });

  await step('school support: one class, at the right level; leaving frees the seat', async () => {
    const wrongLevel = await teacher.call('POST', `/teacher/classes/${supportClass.class.id}/members`, { studentId: ids.studentC });
    expectStatus(wrongLevel, 409, 'another school level'); assert.equal(wrongLevel.body.error.code, 'STUDENT_STAGE_MISMATCH');
    const first = await teacher.call('POST', '/teacher/classes', { name: 'Middle group 1', track: 'support', format: 'group', schoolStage: 'middle', startsOn: civilDate(0), endsOn: civilDate(20), slots: [{ weekday: day, startTime: '22:00' }], studentIds: [ids.studentC] });
    expectStatus(first, 201, 'class created with its student'); assert.equal(first.body.members[0]?.id, ids.studentC);
    const another = await teacher.call('POST', '/teacher/classes', { name: 'Middle group', track: 'support', format: 'group', schoolStage: 'middle', startsOn: civilDate(0), endsOn: civilDate(20), slots: [{ weekday: day, startTime: '17:00' }] });
    expectStatus(another, 201, 'second support class');
    assert.ok(another.body.sessions.every((session: { startsAt: string; endsAt: string }) => Date.parse(session.endsAt) - Date.parse(session.startsAt) === 90 * 60_000), 'school support sessions last 1 h 30 by default');
    const twice = await teacher.call('POST', `/teacher/classes/${another.body.class.id}/members`, { studentId: ids.studentC });
    expectStatus(twice, 409, 'second class'); assert.equal(twice.body.error.code, 'STUDENT_ALREADY_IN_CLASS');
    expectStatus(await teacher.call('DELETE', `/teacher/classes/${first.body.class.id}/members/${ids.studentC}`), 200, 'remove C');
    expectStatus(await teacher.call('POST', `/teacher/classes/${another.body.class.id}/members`, { studentId: ids.studentC }), 201, 'now allowed');
  });

  await step('changing the schedule regenerates future sessions only', async () => {
    const newDay = (day + 1) % 7;
    const updated = await teacher.call('PUT', `/teacher/classes/${individual.class.id}/schedule`, { ...schedule, slots: [{ weekday: newDay, startTime: '11:00', durationMinutes: 45 }] });
    expectStatus(updated, 200, 'update schedule');
    const sessions = updated.body.sessions as { id: string; startsAt: string; endsAt: string }[];
    assert.ok(sessions.some((session) => session.id === firstSession), 'past session kept');
    const future = sessions.filter((session) => new Date(session.startsAt) > new Date());
    assert.ok(future.length >= 7 && future.every((session) => new Date(session.endsAt).getTime() - new Date(session.startsAt).getTime() === 45 * 60_000));
  });

  await step('unavailability over a class session is refused', async () => {
    const detail = await teacher.call('GET', `/teacher/classes/${individual.class.id}`);
    const future = detail.body.sessions.find((session: { startsAt: string }) => new Date(session.startsAt) > new Date());
    expectStatus(await teacher.call('POST', '/teacher/availability/unavailable', { startsAt: future.startsAt, endsAt: future.endsAt }), 409, 'locked period');
  });

  await step('archiving cancels future sessions and closes the course', async () => {
    const archived = await teacher.call('POST', `/teacher/classes/${individual.class.id}/archive`);
    expectStatus(archived, 200, 'archive');
    assert.equal(archived.body.class.archived, true);
    assert.equal(archived.body.members.length, 0);
    assert.ok(archived.body.sessions.filter((session: { startsAt: string }) => new Date(session.startsAt) > new Date()).every((session: { status: string }) => session.status === 'cancelled'));
    const course = await studentA.call('GET', '/course');
    assert.equal(course.body.class, null);
    expectStatus(await teacher.call('POST', `/teacher/classes/${individual.class.id}/members`, { studentId: ids.studentB }), 409, 'archived class closed');
  });

  await step('one class per service: creation with students, waiting counts, several classes', async () => {
    const both = { track: 'training', preferredFormat: 'group', serviceIds: [service.general, service.speaking] };
    expectStatus(await studentB.call('PUT', '/learning/choice', both), 200, 'B wants two services');
    const waitingCount = async (id: string) => (await teacher.call('GET', '/teacher/services')).body.services.find((item: { id: string }) => item.id === id).waiting.group as number;
    const before = await waitingCount(service.general);
    const waiting = await teacher.call('GET', `/teacher/class-candidates?track=training&format=group&serviceId=${service.general}`);
    expectStatus(waiting, 200, 'waiting students');
    assert.equal(waiting.body.students.length, before, 'the count and the list agree');
    const waitingIds = waiting.body.students.map((student: { id: string }) => student.id);
    assert.ok(waitingIds.includes(ids.studentB) && waitingIds.includes(ids.newcomer) && !waitingIds.includes(ids.studentA), 'only this service in this format');
    expectStatus(await teacher.call('GET', '/teacher/class-candidates?track=training&format=group'), 400, 'service required');
    expectStatus(await studentB.call('GET', '/teacher/class-candidates?track=support&schoolStage=primary'), 401, 'teacher only');

    const otherDay = (day + 3) % 7;
    const body = { track: 'training', format: 'group', startsOn: civilDate(0), endsOn: civilDate(20) };
    const general = await teacher.call('POST', '/teacher/classes', { ...body, name: 'General group', serviceId: service.general, slots: [{ weekday: otherDay, startTime: '08:00' }], studentIds: [ids.studentB, ids.newcomer] });
    expectStatus(general, 201, 'created with two students');
    assert.equal(general.body.members.length, 2); assert.equal(general.body.class.service.name, 'General English');
    assert.equal(await waitingCount(service.general), before - 2);
    const slots = [{ weekday: otherDay, startTime: '10:00' }];
    const refused = await teacher.call('POST', '/teacher/classes', { ...body, name: 'Refused', serviceId: service.speaking, slots, studentIds: [ids.studentB, ids.newcomer] });
    expectStatus(refused, 409, 'newcomer did not choose it'); assert.equal(refused.body.error.code, 'STUDENT_SERVICE_MISMATCH');
    assert.ok(!(await teacher.call('GET', '/teacher/classes')).body.classes.some((item: { name: string }) => item.name === 'Refused'), 'nothing kept');
    expectStatus(await teacher.call('POST', '/teacher/classes', { ...body, name: 'Too many', capacity: 1, serviceId: service.general, slots, studentIds: [ids.studentB, ids.newcomer] }), 400, 'more students than places');
    const speaking = await teacher.call('POST', '/teacher/classes', { ...body, name: 'Speaking group', serviceId: service.speaking, slots, studentIds: [ids.studentB] });
    expectStatus(speaking, 201, 'second class for B, another service');
    const again = await teacher.call('POST', '/teacher/classes', { ...body, name: 'General group 2', serviceId: service.general, slots: [{ weekday: otherDay, startTime: '12:00' }] });
    const twice = await teacher.call('POST', `/teacher/classes/${again.body.class.id}/members`, { studentId: ids.studentB });
    expectStatus(twice, 409, 'same service twice'); assert.equal(twice.body.error.code, 'STUDENT_ALREADY_IN_CLASS');

    // The student reads the course of each class, and only of their own classes.
    const course = await studentB.call('GET', '/course');
    assert.deepEqual(course.body.classes.map((item: { name: string }) => item.name).sort(), ['General group', 'Speaking group']);
    assert.equal((await studentB.call('GET', `/course?classId=${speaking.body.class.id}`)).body.class.name, 'Speaking group');
    expectStatus(await studentB.call('GET', `/course?classId=${again.body.class.id}`), 404, 'not their class');
    const lessons = await studentB.call('GET', '/dashboard/student/lessons?relation=upcoming&pageSize=50');
    const names = new Set(lessons.body.lessons.map((lesson: { className: string }) => lesson.className));
    assert.ok(names.has('General group') && names.has('Speaking group'), 'sessions of both classes');

    // The service of a class: it can be corrected, even with students, and is required for older classes.
    expectStatus(await teacher.call('PUT', `/teacher/classes/${again.body.class.id}/service`, { serviceId: service.speaking }), 200, 'empty class');
    const clash = await teacher.call('PUT', `/teacher/classes/${general.body.class.id}/service`, { serviceId: service.speaking });
    expectStatus(clash, 409, 'B is already in a class for that service'); assert.match(clash.body.error.message, /studentB Tester/);
    assert.equal((await teacher.call('GET', `/teacher/classes/${general.body.class.id}`)).body.class.service.id, service.general, 'a refused change keeps the service');
    expectStatus(await teacher.call('DELETE', `/teacher/classes/${general.body.class.id}/members/${ids.studentB}`), 200, 'B leaves');
    const chosen = async () => (await newcomer.call('GET', '/learning/choice')).body.services.map((item: { name: string }) => item.name);
    const correct = (serviceId: string) => teacher.call('PUT', `/teacher/classes/${general.body.class.id}/service`, { serviceId });
    const corrected = await correct(service.speaking);
    expectStatus(corrected, 200, 'wrong service corrected'); assert.equal(corrected.body.members.length, 1, 'the student stays');
    assert.deepEqual(await chosen(), ['General English', 'Speaking Club'], 'their own choice is kept');
    expectStatus(await correct(service.speaking), 200, 'same service again');
    expectStatus(await correct(service.general), 200, 'and back');
    assert.deepEqual(await chosen(), ['General English'], 'the service added by the class is removed');
    expectStatus(await studentA.call('PUT', `/teacher/classes/${general.body.class.id}/service`, { serviceId: service.speaking }), 401, 'teacher only');
    await db.query('UPDATE classes SET service_id = NULL WHERE id = $1', [speaking.body.class.id]);
    await db.query('DELETE FROM student_services WHERE student_id = $1 AND service_id = $2', [ids.studentB, service.speaking]);
    const old = await teacher.call('POST', `/teacher/classes/${speaking.body.class.id}/members`, { studentId: ids.newcomer });
    expectStatus(old, 409, 'older class without service'); assert.equal(old.body.error.code, 'CLASS_SERVICE_MISSING');
    expectStatus(await teacher.call('PUT', `/teacher/classes/${speaking.body.class.id}/service`, { serviceId: service.speaking }), 200, 'older class gets its service');
    assert.equal((await studentB.call('GET', '/learning/choice')).body.services.length, 2, 'its student gets the service too');
    for (const item of [general, speaking, again]) expectStatus(await teacher.call('POST', `/teacher/classes/${item.body.class.id}/archive`), 200, 'archive');
  });

  await step('open groups: details, requests, answers and free times', async () => {
    const wants = { track: 'training', preferredFormat: 'group' };
    expectStatus(await studentB.call('PUT', '/learning/choice', { ...wants, serviceIds: [service.general, service.speaking] }), 200, 'B wants two services');
    expectStatus(await newcomer.call('PUT', '/learning/choice', { ...wants, serviceIds: [service.speaking] }), 200, 'newcomer wants one');
    const otherDay = (day + 4) % 7;
    const body = { track: 'training', format: 'group', capacity: 1, openToRequests: true, startsOn: civilDate(0), endsOn: civilDate(30) };
    const make = (name: string, hour: string, extra: object) => teacher.call('POST', '/teacher/classes', { ...body, name, slots: [{ weekday: otherDay, startTime: hour }, { weekday: (otherDay + 1) % 7, startTime: hour }], ...extra });
    const speaking = await make('Open speaking', '08:00', { serviceId: service.speaking, level: 'intermediate' });
    expectStatus(speaking, 201, 'open group'); assert.equal(speaking.body.class.level, 'intermediate'); assert.equal(speaking.body.class.openToRequests, true);
    const speaking2 = await make('Open speaking 2', '10:00', { serviceId: service.speaking });
    const general = await make('Open general', '12:00', { serviceId: service.general });
    const closed = await make('Private speaking', '14:00', { serviceId: service.speaking, openToRequests: false });
    for (const item of [speaking2, general, closed]) expectStatus(item, 201, 'group');
    expectStatus(await teacher.call('POST', '/teacher/classes', { ...body, format: 'individual', name: 'Open solo', serviceId: service.general, slots: [{ weekday: otherDay, startTime: '16:00' }] }), 400, 'one-to-one classes are never open');
    const idOf = (item: { body: any }) => item.body.class.id as string;

    // The student sees every detail, only of the groups meant for them.
    const seen = await newcomer.call('GET', '/learning/groups');
    expectStatus(seen, 200, 'groups');
    assert.deepEqual(seen.body.groups.map((group: { name: string }) => group.name).sort(), ['Open speaking', 'Open speaking 2'], 'their service, open groups only');
    const first = seen.body.groups.find((group: { name: string }) => group.name === 'Open speaking');
    assert.equal(first.priceMillimes, 30000); assert.equal(first.slots.length, 2); assert.equal(first.placesLeft, 1); assert.equal(first.level, 'intermediate'); assert.ok(first.sessionsLeft > 0);
    assert.ok(!('members' in first) && !JSON.stringify(seen.body).includes('meetingUrl'), 'no other student and no meeting link');
    expectStatus(await teacher.call('GET', '/learning/groups'), 401, 'students only');

    // Asking: told to the teacher, not twice, and only for a group they can see.
    const teacherEmails = emailCountTo('teacher@e2e.test');
    const path = (item: { body: any }) => `/learning/groups/${idOf(item)}/request`;
    const asked = await newcomer.call('POST', path(speaking), { message: 'Evenings are best' });
    expectStatus(asked, 201, 'request'); assert.equal(asked.body.groups.find((group: { name: string }) => group.name === 'Open speaking').request, 'pending');
    expectStatus(await newcomer.call('POST', path(speaking), {}), 201, 'same request again');
    assert.equal(emailCountTo('teacher@e2e.test'), teacherEmails + 1, 'one email');
    expectStatus(await newcomer.call('POST', path(closed), {}), 404, 'private group');
    expectStatus(await newcomer.call('POST', path(general), {}), 404, 'a service they did not choose');
    expectStatus(await studentB.call('POST', path(speaking), {}), 201, 'B asks too');
    expectStatus(await studentB.call('POST', path(speaking2), {}), 201, 'B asks for a second group');

    // In the platform too: the request, and before it the services the students chose.
    type Note = { title: string; message: string; linkUrl: string };
    const notes = (await teacher.call('GET', '/notifications?pageSize=50')).body.notifications as Note[];
    const asks = notes.filter((note) => note.title === 'Nouvelle demande : New Comer pour Open speaking');
    assert.equal(asks.length, 1, 'one notification per request'); assert.match(asks[0]!.message, /Evenings are best/);
    assert.ok(asks[0]!.linkUrl.endsWith(`/teacher/dashboard/students/${ids.newcomer}`), 'link to the profile');
    expectStatus(await teacher.call('GET', `/teacher/students/${ids.newcomer}`), 200, 'the profile opens before they have a class');
    assert.ok(notes.some((note) => note.title === 'Élève en attente : New Comer' && note.message.includes('Speaking Club, en groupe')), 'a new choice is announced');
    const unread = (await teacher.call('GET', '/teacher/dashboard')).body.unreadNotifications as number;
    assert.ok(unread > 0);
    expectStatus(await newcomer.call('PUT', '/learning/choice', { ...wants, serviceIds: [service.speaking] }), 200, 'same choice');
    assert.equal((await teacher.call('GET', '/teacher/dashboard')).body.unreadNotifications, unread, 'nothing new to announce');
    const waitingList = await teacher.call('GET', '/teacher/waiting-students');
    expectStatus(waitingList, 200, 'waiting students');
    const waitsFor = (id: string) => waitingList.body.students.filter((item: { id: string }) => item.id === id).map((item: { service: { name: string } | null }) => item.service?.name ?? null).sort();
    assert.deepEqual(waitsFor(ids.newcomer!), ['Speaking Club']); assert.deepEqual(waitsFor(ids.studentB!), ['General English', 'Speaking Club']);
    assert.deepEqual(waitsFor(ids.studentC!), [], 'already in a class');
    expectStatus(await studentB.call('GET', '/teacher/waiting-students'), 401, 'teacher only');

    // Free times reach the teacher.
    const times = { slots: [{ weekday: otherDay, startsAt: '07:00', endsAt: '12:00' }] };
    expectStatus(await newcomer.call('PUT', '/learning/availability', times), 200, 'free times');
    expectStatus(await newcomer.call('PUT', '/learning/availability', { slots: [{ weekday: 1, startsAt: '12:00', endsAt: '10:00' }] }), 400, 'end before start');
    expectStatus(await newcomer.call('PUT', '/learning/availability', { slots: [{ weekday: 1, startsAt: '10:00', endsAt: '12:00' }, { weekday: 1, startsAt: '11:00', endsAt: '13:00' }] }), 400, 'overlap');
    const pending = await teacher.call('GET', '/teacher/class-requests');
    expectStatus(pending, 200, 'requests'); assert.equal(pending.body.requests.length, 3);
    const requestOf = (studentId: string, name: string) => pending.body.requests.find((item: { student: { id: string }; class: { name: string } }) => item.student.id === studentId && item.class.name === name);
    const fromNewcomer = requestOf(ids.newcomer!, 'Open speaking');
    assert.equal(fromNewcomer.message, 'Evenings are best'); assert.deepEqual(fromNewcomer.student.availability, times.slots);
    assert.equal((await teacher.call('GET', '/teacher/dashboard')).body.pendingRequests, 3);
    expectStatus(await studentB.call('GET', '/teacher/class-requests'), 401, 'teacher only');
    expectStatus(await studentB.call('POST', `/teacher/class-requests/${fromNewcomer.id}/accept`), 401, 'a student cannot accept');

    // Accepting adds the student, tells them, and a full group accepts nobody else.
    const before = emailCountTo('newcomer@e2e.test');
    expectStatus(await teacher.call('POST', `/teacher/class-requests/${fromNewcomer.id}/accept`), 200, 'accept');
    assert.deepEqual((await teacher.call('GET', `/teacher/classes/${idOf(speaking)}`)).body.members.map((member: { id: string }) => member.id), [ids.newcomer]);
    assert.equal(emailCountTo('newcomer@e2e.test'), before + 1, 'email with the details');
    const told = (await newcomer.call('GET', '/notifications')).body.notifications[0];
    assert.match(told.title, /Open speaking/); assert.match(told.message, /30 DT/);
    expectStatus(await teacher.call('POST', `/teacher/class-requests/${fromNewcomer.id}/accept`), 409, 'already answered');
    const full = await teacher.call('POST', `/teacher/class-requests/${requestOf(ids.studentB!, 'Open speaking').id}/accept`);
    expectStatus(full, 409, 'full'); assert.equal(full.body.error.code, 'CLASS_FULL');
    assert.equal((await newcomer.call('GET', '/learning/groups')).body.groups.length, 0, 'no more group proposed for a service they have');

    // Declining is final for this group; joining one group closes the other requests for the same service.
    expectStatus(await teacher.call('POST', `/teacher/class-requests/${requestOf(ids.studentB!, 'Open speaking').id}/decline`), 200, 'decline');
    expectStatus(await studentB.call('POST', path(general), {}), 201, 'another service');
    expectStatus(await studentB.call('DELETE', path(general)), 200, 'withdraw');
    expectStatus(await studentB.call('POST', path(general), {}), 201, 'ask again after withdrawing');
    expectStatus(await teacher.call('POST', `/teacher/classes/${idOf(closed)}/members`, { studentId: ids.studentB }), 201, 'the teacher adds B to a private group');
    const left = (await teacher.call('GET', '/teacher/class-requests')).body.requests;
    assert.deepEqual(left.map((item: { class: { name: string } }) => item.class.name), ['Open general'], 'the request for the same service is closed');
    expectStatus(await teacher.call('DELETE', `/teacher/classes/${idOf(closed)}/members/${ids.studentB}`), 200, 'B leaves');
    await teacher.call('DELETE', `/teacher/classes/${idOf(speaking)}/members/${ids.newcomer}`);
    assert.equal((await studentB.call('GET', '/learning/groups')).body.groups.find((group: { name: string }) => group.name === 'Open speaking').request, 'declined');
    expectStatus(await studentB.call('POST', path(speaking), {}), 409, 'declined');

    // Dropping the service, closing a group or changing its service closes the requests.
    expectStatus(await studentB.call('PUT', '/learning/choice', { ...wants, serviceIds: [service.speaking] }), 200, 'B drops General English');
    assert.equal((await teacher.call('GET', '/teacher/class-requests')).body.requests.length, 0);
    expectStatus(await studentB.call('POST', path(speaking2), {}), 201, 'B asks');
    const settings = await teacher.call('PUT', `/teacher/classes/${idOf(speaking2)}/enrolment`, { level: 'beginner', openToRequests: false });
    expectStatus(settings, 200, 'close the group'); assert.equal(settings.body.class.level, 'beginner');
    assert.equal((await teacher.call('GET', '/teacher/class-requests')).body.requests.length, 0);
    assert.match((await studentB.call('GET', '/notifications')).body.notifications[0].title, /Open speaking 2/, 'B is told');

    // School support: the group of their level, for a student who has none.
    expectStatus(await teacher.call('DELETE', `/teacher/classes/${supportClass.class.id}/members/${ids.child}`), 200, 'leaves the first group');
    const primary = await teacher.call('POST', '/teacher/classes', { name: 'Open primary', track: 'support', format: 'group', schoolStage: 'primary', openToRequests: true, startsOn: civilDate(0), endsOn: civilDate(30), slots: [{ weekday: otherDay, startTime: '18:00' }] });
    expectStatus(primary, 201, 'support group');
    const childGroups = await child.call('GET', '/learning/groups');
    assert.deepEqual(childGroups.body.groups.map((group: { name: string; priceMillimes: number }) => [group.name, group.priceMillimes]), [['Open primary', 20000]]);
    expectStatus(await child.call('POST', path(primary), {}), 201, 'asks');
    expectStatus(await studentB.call('POST', path(primary), {}), 404, 'another track');
    const childEmails = emailCountTo('child@e2e.test');
    const childRequest = (await teacher.call('GET', '/teacher/class-requests')).body.requests[0];
    expectStatus(await teacher.call('POST', `/teacher/class-requests/${childRequest.id}/accept`), 200, 'accept the child');
    assert.equal(emailCountTo('child@e2e.test'), childEmails + 1, 'told by email');
    for (const item of [speaking, speaking2, general, closed, primary]) expectStatus(await teacher.call('POST', `/teacher/classes/${idOf(item)}/archive`), 200, 'archive');
  });

  await step('credits: one per session, free absence 12 h before, corrections', async () => {
    const wants = { track: 'training', preferredFormat: 'group', serviceIds: [service.speaking] };
    for (const actor of [studentB, newcomer]) expectStatus(await actor.call('PUT', '/learning/choice', wants), 200, 'both want Speaking Club');
    const created = await teacher.call('POST', '/teacher/classes', {
      name: 'Credit class', track: 'training', format: 'group', serviceId: service.speaking, startsOn: civilDate(3), endsOn: civilDate(40),
      slots: [{ weekday: (day + 5) % 7, startTime: '06:00' }], studentIds: [ids.studentB, ids.newcomer]
    });
    expectStatus(created, 201, 'class');
    const classId = created.body.class.id as string;
    const [s1, s2, s3] = created.body.sessions as { id: string }[];
    type Balance = { service: { id: string } | null; format: string; balance: number };
    const left = async (studentId: string, serviceId = service.speaking) => ((await teacher.call('GET', `/teacher/students/${studentId}/credits`)).body.balances as Balance[])
      .find((item) => item.service?.id === serviceId && item.format === 'group')?.balance ?? 0;
    const move = (id: string, start: string) => db.query(`UPDATE lessons SET starts_at = now() + $2::interval, ends_at = now() + $2::interval + interval '1 hour' WHERE id = $1`, [id, start]);
    const settled = async (id: string) => {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        if ((await db.query('SELECT 1 FROM lessons WHERE id = $1 AND credits_settled_at IS NOT NULL', [id])).rowCount) return;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      assert.fail('the session was not counted');
    };

    // The teacher adds sessions by hand; a repeated click adds them once.
    const pack = { serviceId: service.speaking, format: 'group', sessions: 2, note: 'Cash', requestId: randomUUID() };
    const base0 = await left(ids.studentB!);
    expectStatus(await teacher.call('POST', `/teacher/students/${ids.studentB}/credits`, pack), 201, 'add');
    expectStatus(await teacher.call('POST', `/teacher/students/${ids.studentB}/credits`, pack), 201, 'same request');
    assert.equal(await left(ids.studentB!), base0 + 2, 'added once');
    expectStatus(await teacher.call('POST', `/teacher/students/${ids.studentB}/credits`, { ...pack, requestId: randomUUID(), sessions: 0 }), 400, 'zero');
    expectStatus(await teacher.call('POST', `/teacher/students/${ids.studentB}/credits`, { ...pack, requestId: randomUUID(), serviceId: null }), 400, 'no target');
    expectStatus(await studentB.call('POST', `/teacher/students/${ids.studentB}/credits`, { ...pack, requestId: randomUUID() }), 401, 'teacher only');
    const start = await left(ids.newcomer!);

    // Absence: free in time, counted when late, and withdrawable.
    const early = await studentB.call('POST', `/lessons/${s1!.id}/absence`, { reason: 'Exam' });
    expectStatus(early, 200, 'announced'); assert.equal(early.body.counted, false); assert.ok(early.body.announcedAt);
    const note = (await teacher.call('GET', '/notifications?pageSize=5')).body.notifications[0];
    assert.match(note.title, /Absence annoncée : studentB Tester/); assert.match(note.message, /Exam/);
    const seen = (await studentB.call('GET', '/dashboard/student/lessons?relation=upcoming&pageSize=50')).body.lessons.find((lesson: { id: string }) => lesson.id === s1!.id);
    assert.ok(seen.absence.announcedAt && !seen.absence.counted, 'shown in the list');
    expectStatus(await studentA.call('POST', `/lessons/${s1!.id}/absence`, {}), 404, 'not in this class');
    expectStatus(await newcomer.call('POST', `/lessons/${s1!.id}/absence`, {}), 200, 'announced');
    const back = await newcomer.call('DELETE', `/lessons/${s1!.id}/absence`);
    expectStatus(back, 200, 'withdrawn'); assert.equal(back.body.announcedAt, null);
    await move(s1!.id, '3 hours');
    await db.query("UPDATE lesson_attendance SET announced_at = now() - interval '2 days' WHERE lesson_id = $1 AND student_id = $2", [s1!.id, ids.studentB]);
    const late = await newcomer.call('POST', `/lessons/${s1!.id}/absence`, {});
    expectStatus(late, 200, 'late'); assert.equal(late.body.counted, true, 'less than 12 h before');

    // A finished session is counted by the background job, once.
    await db.query("UPDATE class_members SET joined_at = now() - interval '40 days' WHERE class_id = $1", [classId]);
    await move(s1!.id, '-20 days');
    await db.query("UPDATE lesson_attendance SET announced_at = announced_at - interval '20 days 3 hours' WHERE lesson_id = $1", [s1!.id]);
    await settled(s1!.id);
    assert.equal(await left(ids.studentB!), base0 + 2, 'free absence'); assert.equal(await left(ids.newcomer!), start - 1, 'late absence');
    expectStatus(await newcomer.call('POST', `/lessons/${s1!.id}/absence`, {}), 409, 'the session is over');

    // The teacher decides in the end.
    const record = (studentId: string, body: object) => teacher.call('PUT', `/teacher/lessons/${s1!.id}/attendance/${studentId}`, body);
    const view = await record(ids.newcomer!, { attended: false, charged: false });
    expectStatus(view, 200, 'waived'); assert.equal(view.body.credits, 'counted'); assert.equal(view.body.students.length, 2);
    assert.equal(await left(ids.newcomer!), start, 'given back');
    await record(ids.newcomer!, { attended: false, charged: null });
    assert.equal(await left(ids.newcomer!), start - 1, 'back to the rule');
    await record(ids.studentB!, { attended: true, charged: null });
    assert.equal(await left(ids.studentB!), base0 + 1, 'came after all');
    await record(ids.studentB!, { attended: null, charged: null });
    assert.equal(await left(ids.studentB!), base0 + 2);
    expectStatus(await record(ids.studentA!, { attended: true, charged: null }), 404, 'not in the class');
    expectStatus(await teacher.call('PUT', `/teacher/lessons/${s3!.id}/attendance/${ids.studentB}`, { attended: true, charged: null }), 409, 'not finished');

    // A session that did not take place gives the credits back.
    await move(s2!.id, '-19 days');
    await settled(s2!.id);
    assert.equal(await left(ids.studentB!), base0 + 1); assert.equal(await left(ids.newcomer!), start - 2);
    expectStatus(await teacher.call('POST', `/lessons/${s2!.id}/cancel`), 200, 'cancelled afterwards');
    assert.equal(await left(ids.studentB!), base0 + 2); assert.equal(await left(ids.newcomer!), start - 1);

    // An announced absence survives a timetable change that keeps the same time.
    expectStatus(await studentB.call('POST', `/lessons/${s3!.id}/absence`, { reason: 'Trip' }), 200, 'announced');
    const schedule2 = await teacher.call('PUT', `/teacher/classes/${classId}/schedule`, { startsOn: civilDate(3), endsOn: civilDate(47), slots: [{ weekday: (day + 5) % 7, startTime: '06:00' }] });
    expectStatus(schedule2, 200, 'longer timetable');
    assert.equal((await db.query("SELECT 1 FROM lesson_attendance JOIN lessons ON lessons.id = lesson_id WHERE class_id = $1 AND reason = 'Trip'", [classId])).rowCount, 1, 'absence kept');

    // Correcting the service moves the credits already used.
    const general = await left(ids.newcomer!, service.general);
    expectStatus(await teacher.call('PUT', `/teacher/classes/${classId}/service`, { serviceId: service.general }), 200, 'wrong service corrected');
    assert.equal(await left(ids.newcomer!), start, 'not taken from Speaking Club any more'); assert.equal(await left(ids.newcomer!, service.general), general - 1, 'taken from General English');

    // What each role sees.
    const history = await newcomer.call('GET', '/learning/credits/entries?kind=session&q=credit&pageSize=50');
    expectStatus(history, 200, 'history'); assert.ok(history.body.total >= 4 && history.body.entries.every((entry: { className: string }) => entry.className === 'Credit class'));
    const mine = (await newcomer.call('GET', '/learning/credits')).body.balances as Balance[];
    assert.equal((await newcomer.call('GET', '/dashboard/student')).body.lessonCredits, mine.reduce((sum, item) => sum + item.balance, 0));
    const overview = await teacher.call('GET', '/teacher/credits');
    expectStatus(overview, 200, 'overview'); assert.ok(overview.body.rows.some((row: { student: { id: string }; balance: number }) => row.student.id === ids.newcomer && typeof row.balance === 'number'));
    expectStatus(await newcomer.call('GET', '/teacher/credits'), 401, 'teacher only');
    await assert.rejects(db.query('UPDATE credit_entries SET delta = 5 WHERE student_id = $1', [ids.newcomer]), /append-only/);
    expectStatus(await teacher.call('POST', `/teacher/classes/${classId}/archive`), 200, 'archive');
    for (const actor of [studentB, newcomer]) expectStatus(await actor.call('PUT', '/learning/choice', wants), 200, 'restore');
  });

  await step('no credit: the student cannot join, unless the teacher allows it', async () => {
    const wants = { track: 'training', preferredFormat: 'group', serviceIds: [service.speaking] };
    for (const actor of [studentB, newcomer]) expectStatus(await actor.call('PUT', '/learning/choice', wants), 200, 'both want Speaking Club');
    const link = 'https://meet.google.com/aaa-bbbb-ccc';
    const created = await teacher.call('POST', '/teacher/classes', {
      name: 'Paid class', track: 'training', format: 'group', serviceId: service.speaking, startsOn: civilDate(3), endsOn: civilDate(40), meetingUrl: link,
      slots: [{ weekday: (day + 5) % 7, startTime: '05:00' }], studentIds: [ids.studentB, ids.newcomer]
    });
    expectStatus(created, 201, 'class');
    const [s1, s2] = created.body.sessions as { id: string }[];
    const setBalance = async (studentId: string, wanted: number) => {
      const now = (await db.query<{ total: number }>("SELECT COALESCE(sum(delta), 0)::int AS total FROM credit_entries WHERE student_id = $1 AND service_id = $2 AND format = 'group'", [studentId, service.speaking])).rows[0]!.total;
      if (now !== wanted) await db.query("INSERT INTO credit_entries (student_id, service_id, format, delta, kind) VALUES ($1, $2, 'group', $3, 'manual')", [studentId, service.speaking, wanted - now]);
    };
    const total = async (studentId: string) => (await db.query<{ total: number }>("SELECT sum(delta)::int AS total FROM credit_entries WHERE student_id = $1 AND service_id = $2 AND format = 'group'", [studentId, service.speaking])).rows[0]!.total;
    await setBalance(ids.studentB!, 1); await setBalance(ids.newcomer!, 0);
    await db.query("UPDATE lessons SET starts_at = now() + interval '3 minutes', ends_at = now() + interval '63 minutes' WHERE id = $1", [s1!.id]);

    // The link is never sent to a student without credit: not in the page, the lists, the notification or the email.
    const paid = (await studentB.call('GET', `/lessons/${s1!.id}`)).body; assert.equal(paid.videoUrl, link); assert.equal(paid.paymentRequired, false);
    const unpaid = (await newcomer.call('GET', `/lessons/${s1!.id}`)).body; assert.equal(unpaid.videoUrl, null); assert.equal(unpaid.paymentRequired, true);
    const row = (await newcomer.call('GET', '/dashboard/student')).body.upcomingLessons.find((lesson: { id: string }) => lesson.id === s1!.id);
    assert.equal(row.videoUrl, null); assert.equal(row.paymentRequired, true);
    const startMeet = await teacher.call('POST', `/lessons/${s1!.id}/start-meet`);
    expectStatus(startMeet, 200, 'start'); assert.equal(startMeet.body.withoutCredit, 1, 'the teacher knows');
    const told = (await newcomer.call('GET', '/notifications')).body.notifications[0];
    assert.match(told.title, /Paiement nécessaire/); assert.ok(!JSON.stringify(told).includes(link));
    assert.ok(!latestEmailTo('newcomer@e2e.test')!.text.includes(link), 'no link by email');
    assert.ok(latestEmailTo('student-b@e2e.test')!.text.includes(link));
    const view = (await teacher.call('GET', `/teacher/lessons/${s1!.id}/attendance`)).body.students.find((student: { id: string }) => student.id === ids.newcomer);
    assert.equal(view.withoutCredit, true); assert.equal(view.counted, false);

    // The teacher allows this session only; it then has to be paid.
    const allow = (joinAllowed: boolean) => teacher.call('PUT', `/teacher/lessons/${s1!.id}/attendance/${ids.newcomer}`, { attended: null, charged: null, joinAllowed });
    expectStatus(await newcomer.call('PUT', `/teacher/lessons/${s1!.id}/attendance/${ids.newcomer}`, { attended: null, charged: null, joinAllowed: true }), 401, 'teacher only');
    expectStatus(await allow(true), 200, 'allowed');
    assert.equal((await newcomer.call('GET', `/lessons/${s1!.id}`)).body.videoUrl, link, 'can join now');
    assert.equal((await newcomer.call('GET', `/lessons/${s2!.id}`)).body.paymentRequired, true, 'this session only');
    expectStatus(await allow(false), 200, 'withdrawn'); assert.equal((await newcomer.call('GET', `/lessons/${s1!.id}`)).body.videoUrl, null);
    // Confirming a payment opens the door too.
    await setBalance(ids.newcomer!, 1); assert.equal((await newcomer.call('GET', `/lessons/${s1!.id}`)).body.videoUrl, link);
    await setBalance(ids.newcomer!, 0);

    // A student kept out is not charged, even if the teacher edits the session later on.
    await db.query("UPDATE class_members SET joined_at = now() - interval '40 days' WHERE class_id = $1", [created.body.class.id]);
    await db.query("UPDATE lessons SET starts_at = now() - interval '18 days', ends_at = now() - interval '18 days' + interval '1 hour' WHERE id = $1", [s1!.id]);
    for (let attempt = 0; attempt < 20 && !(await db.query('SELECT 1 FROM lessons WHERE id = $1 AND credits_settled_at IS NOT NULL', [s1!.id])).rowCount; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(await total(ids.studentB!), 0, 'last credit used'); assert.equal(await total(ids.newcomer!), 0, 'not charged');
    await setBalance(ids.newcomer!, 3);
    for (const studentId of [ids.studentB, ids.newcomer]) expectStatus(await teacher.call('PUT', `/teacher/lessons/${s1!.id}/attendance/${studentId}`, { attended: null, charged: null }), 200, 'edited');
    assert.equal(await total(ids.newcomer!), 3, 'still not charged'); assert.equal(await total(ids.studentB!), 0, 'still charged');
    expectStatus(await teacher.call('POST', `/teacher/classes/${created.body.class.id}/archive`), 200, 'archive');
  });

  await step('the teacher renames a class; nothing else changes', async () => {
    const created = await teacher.call('POST', '/teacher/classes', { name: 'Old name', track: 'training', format: 'group', serviceId: service.speaking, startsOn: civilDate(3), endsOn: civilDate(40),
      slots: [{ weekday: (day + 5) % 7, startTime: '06:00' }], studentIds: [ids.studentB] });
    expectStatus(created, 201, 'class');
    const classId = created.body.class.id as string;
    const rename = (body: unknown, actor = teacher, target = classId) => actor.call('PUT', `/teacher/classes/${target}/name`, body);
    const renamed = await rename({ name: '  Speaking Club du vendredi  ' });
    expectStatus(renamed, 200, 'renamed');
    assert.equal(renamed.body.class.name, 'Speaking Club du vendredi', 'trimmed');
    assert.equal(renamed.body.sessions.length, created.body.sessions.length, 'sessions kept');
    assert.equal(renamed.body.members.length, 1, 'members kept');
    expectStatus(await rename({ name: 'x' }), 400, 'too short');
    expectStatus(await rename({ name: 'x'.repeat(121) }), 400, 'too long');
    expectStatus(await rename({ name: 'Fine', extra: 1 }), 400, 'unknown field');
    expectStatus(await rename({ name: 'Fine' }, studentB), 401, 'teacher only');
    expectStatus(await rename({ name: 'Fine' }, teacher, randomUUID()), 404, 'unknown class');
    // The student sees the new name.
    const lessons = (await studentB.call('GET', '/dashboard/student/lessons?relation=upcoming&pageSize=50')).body.lessons as { className: string | null }[];
    assert.ok(lessons.some((lesson) => lesson.className === 'Speaking Club du vendredi'));
    assert.ok(!lessons.some((lesson) => lesson.className === 'Old name'));
    expectStatus(await teacher.call('POST', `/teacher/classes/${classId}/archive`), 200, 'archive');
  });

  await step('reminders: 24 h and 1 h before, once, not to absent students', async () => {
    const link = 'https://meet.google.com/rem-inde-rrr';
    const created = await teacher.call('POST', '/teacher/classes', {
      name: 'Reminded class', track: 'training', format: 'group', serviceId: service.speaking, startsOn: civilDate(3), endsOn: civilDate(40), meetingUrl: link,
      slots: [{ weekday: (day + 5) % 7, startTime: '05:00' }], studentIds: [ids.studentB, ids.newcomer]
    });
    expectStatus(created, 201, 'class');
    const [s1, s2, s3] = created.body.sessions as { id: string }[];
    // Student B has no credit, the newcomer has some.
    const setBalance = async (studentId: string, wanted: number) => {
      const now = (await db.query<{ total: number }>("SELECT COALESCE(sum(delta), 0)::int AS total FROM credit_entries WHERE student_id = $1 AND service_id = $2 AND format = 'group'", [studentId, service.speaking])).rows[0]!.total;
      if (now !== wanted) await db.query("INSERT INTO credit_entries (student_id, service_id, format, delta, kind) VALUES ($1, $2, 'group', $3, 'manual')", [studentId, service.speaking, wanted - now]);
    };
    await setBalance(ids.studentB!, 0); await setBalance(ids.newcomer!, 3);
    const move = (id: string, start: string) => db.query("UPDATE lessons SET starts_at = now() + $2::interval, ends_at = now() + $2::interval + interval '1 hour' WHERE id = $1", [id, start]);
    const ticks = () => new Promise((resolve) => setTimeout(resolve, 3000));
    const emails = (address: string) => readdirSync(outbox).sort().map((file) => JSON.parse(readFileSync(join(outbox, file), 'utf8')) as { to: string; subject: string; text: string })
      .filter((email) => email.to === address && email.subject.startsWith('Rappel : Reminded class'));

    // Frees the next two days from the sessions of the other scenarios.
    await db.query("UPDATE lessons SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'teacher' WHERE status = 'scheduled' AND starts_at BETWEEN now() - interval '2 hours' AND now() + interval '2 days' AND class_id <> $1", [created.body.class.id]);
    await move(s1!.id, '25 hours'); await ticks();
    assert.equal(emails('newcomer@e2e.test').length, 0, 'too early');
    await move(s1!.id, '23 hours 50 minutes'); await ticks();
    const [paid, ...more] = emails('newcomer@e2e.test');
    assert.ok(paid, 'reminded'); assert.equal(more.length, 0, 'once, after several passes');
    assert.match(paid.text, /Rejoindre la séance/); assert.match(paid.text, /annoncez votre absence avant/); assert.ok(!paid.text.includes(link), 'no meeting link');
    const unpaid = emails('student-b@e2e.test');
    assert.equal(unpaid.length, 1); assert.match(unpaid[0]!.text, /sans paiement confirmé/); assert.ok(!unpaid[0]!.text.includes('Join lesson'));
    const told = (await newcomer.call('GET', '/notifications')).body.notifications[0];
    assert.equal(told.title, paid.subject); assert.equal(told.type, 'lesson_update'); assert.equal(told.lessonId, s1!.id);
    assert.ok(told.linkUrl.endsWith(`/dashboard/lessons/${s1!.id}`)); assert.ok(!JSON.stringify(told).includes(link));

    // One hour before: a second reminder, but not for a student who said they will be absent.
    expectStatus(await studentB.call('POST', `/lessons/${s1!.id}/absence`, {}), 200, 'absent');
    await move(s1!.id, '55 minutes'); await ticks();
    assert.equal(emails('newcomer@e2e.test').length, 2); assert.match(emails('newcomer@e2e.test')[1]!.text, /moins d'une heure/);
    assert.equal(emails('student-b@e2e.test').length, 1, 'absent: left alone');

    // Nothing for a cancelled session, or once the students can already join.
    expectStatus(await teacher.call('POST', `/lessons/${s2!.id}/cancel`), 200, 'cancel');
    await move(s1!.id, '340 days'); await move(s2!.id, '20 hours'); await move(s3!.id, '4 minutes'); await ticks();
    assert.equal(emails('newcomer@e2e.test').length, 2, 'no other reminder');
    await move(s3!.id, '341 days');
    expectStatus(await teacher.call('POST', `/teacher/classes/${created.body.class.id}/archive`), 200, 'archive');
  });

  await step('homework: confirmed on time or late, reminded once the day before', async () => {
    const created = await teacher.call('POST', '/teacher/classes', { name: 'Homework class', track: 'training', format: 'group', serviceId: service.speaking, startsOn: civilDate(3), endsOn: civilDate(40),
      slots: [{ weekday: (day + 5) % 7, startTime: '05:00' }], studentIds: [ids.studentB, ids.newcomer] });
    expectStatus(created, 201, 'class');
    const classId = created.body.class.id as string;
    const lessonId = created.body.sessions[0].id as string;
    await db.query("UPDATE class_members SET joined_at = now() - interval '60 days' WHERE class_id = $1", [classId]);
    await db.query("UPDATE lessons SET starts_at = now() - interval '25 days', ends_at = now() - interval '25 days' + interval '1 hour' WHERE id = $1", [lessonId]);
    // It is about noon at the academy, whenever this runs: the reminders depend on the local time.
    const zone = (await db.query<{ time_zone: string }>('SELECT time_zone FROM teacher_profiles WHERE is_default')).rows[0]!.time_zone;
    const offset = 12 - new Date().getUTCHours();
    await db.query('UPDATE teacher_profiles SET time_zone = $1 WHERE is_default', [`Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`]);
    const localDate = (days: number) => new Date(Date.now() + offset * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
    const ticks = () => new Promise((resolve) => setTimeout(resolve, 3000));
    const reminders = (address: string) => readdirSync(outbox).sort().map((file) => JSON.parse(readFileSync(join(outbox, file), 'utf8')) as { to: string; subject: string; text: string })
      .filter((email) => email.to === address && /^Rappel : .*devoirs? à finir/.test(email.subject));
    const add = async (title: string, dueAt: string | null) => expectStatus(await teacher.call('POST', `/lessons/${lessonId}/homework`, { title, instructions: 'Do **this**.', dueAt }), 201, title);
    type Item = { id: string; title: string; completedAt: string | null; onTime: boolean | null; overdue: boolean; students?: { id: string; completedAt: string | null; onTime: boolean | null }[] };
    const of = async (actor: Actor, title: string) => ((await actor.call('GET', '/lessons/learning')).body.homework as Item[]).find((item) => item.title === title)!;
    const confirm = (actor: Actor, id: string) => actor.call('POST', `/lessons/homework/${id}/complete`);

    // Due tomorrow, at noon today: too early. Without a date, or over: never.
    await add('Later', localDate(1)); await add('No date', null); await add('Too late', localDate(-1)); await ticks();
    assert.equal(reminders('newcomer@e2e.test').length, 0, 'too early');
    const later = await of(studentB, 'Later');
    assert.equal(later.overdue, false); assert.equal(later.onTime, null);

    // Confirmed on time; the teacher is told once, and another student cannot confirm it.
    expectStatus(await confirm(newcomer, later.id), 200, 'not theirs');
    assert.equal((await of(studentB, 'Later')).completedAt, null, 'only by its own student');
    expectStatus(await confirm(studentB, later.id), 200, 'confirmed');
    const first = await of(studentB, 'Later'); assert.equal(first.onTime, true);
    expectStatus(await confirm(studentB, later.id), 200, 'again');
    assert.equal((await of(studentB, 'Later')).completedAt, first.completedAt, 'the first date is kept');
    const told = async (title: RegExp) => ((await teacher.call('GET', '/notifications?pageSize=50')).body.notifications as { title: string; message: string }[]).filter((item) => title.test(item.title));
    assert.equal((await told(/^Devoir fait à temps/)).length, 1, 'told once');

    // After the due date it is late.
    const missed = await of(studentB, 'Too late'); assert.equal(missed.overdue, true);
    expectStatus(await confirm(studentB, missed.id), 200, 'late');
    assert.equal((await of(studentB, 'Too late')).onTime, false); assert.equal((await told(/^Devoir fait en retard/)).length, 1);

    // The teacher sees each homework once, with every student.
    const seen = ((await teacher.call('GET', `/lessons/${lessonId}`)).body.homework as Item[]);
    assert.equal(seen.length, 3);
    const both = seen.find((item) => item.title === 'Later')!.students!;
    assert.equal(both.length, 2); assert.equal(both.find((item) => item.id === ids.studentB)!.onTime, true); assert.equal(both.find((item) => item.id === ids.newcomer)!.completedAt, null);
    const own = ((await studentB.call('GET', `/lessons/${lessonId}`)).body.homework as Item[]);
    assert.ok(own.every((item) => item.students === undefined), 'a student never sees the others');

    // Inside the window: one message for all the homework, only to the student who did not confirm.
    await db.query("UPDATE lesson_homework SET due_at = $2 WHERE lesson_id = $1 AND title = 'Later'", [lessonId, localDate(0)]);
    await db.query("UPDATE lesson_homework SET due_at = $2 WHERE lesson_id = $1 AND title = 'No date' AND student_id = $3", [lessonId, localDate(0), ids.newcomer]);
    await ticks();
    const sent = reminders('newcomer@e2e.test');
    assert.equal(sent.length, 1, 'one message, once'); assert.match(sent[0]!.subject, /2 devoirs à finir aujourd'hui/);
    assert.match(sent[0]!.text, /« Later »/); assert.match(sent[0]!.text, /« No date »/); assert.ok(!sent[0]!.text.includes('Too late'));
    assert.equal(reminders('student-b@e2e.test').length, 0, 'already confirmed');
    assert.ok((await newcomer.call('GET', '/notifications')).body.notifications.some((item: { title: string; linkUrl: string }) => item.title === sent[0]!.subject && item.linkUrl.endsWith('/dashboard/homework')));

    // Nothing for a student who left the class.
    expectStatus(await teacher.call('DELETE', `/teacher/classes/${classId}/members/${ids.newcomer}`), 200, 'left');
    await db.query("UPDATE lesson_homework SET reminded_at = NULL WHERE lesson_id = $1", [lessonId]); await ticks();
    assert.equal(reminders('newcomer@e2e.test').length, 1, 'left: no reminder');
    await db.query('UPDATE teacher_profiles SET time_zone = $1 WHERE is_default', [zone]);
    expectStatus(await teacher.call('POST', `/teacher/classes/${classId}/archive`), 200, 'archive');
  });

  await step('payments: declared, confirmed or refused, with credits and receipts', async () => {
    const wants = { track: 'training', preferredFormat: 'group', serviceIds: [service.speaking] };
    expectStatus(await studentB.call('PUT', '/learning/choice', wants), 200, 'B wants Speaking Club');
    const left = async () => ((await studentB.call('GET', '/learning/credits')).body.balances as { service: { id: string } | null; format: string; balance: number }[])
      .find((item) => item.service?.id === service.speaking && item.format === 'group')!.balance;
    const start = await left();

    // The teacher says how to pay; students only see what is turned on.
    assert.deepEqual((await studentB.call('GET', '/learning/payment-methods')).body.methods.map((item: { kind: string }) => item.kind), ['cash']);
    expectStatus(await teacher.call('PUT', '/teacher/payment-methods', { methods: [{ kind: 'd17', details: ' ', enabled: true }] }), 400, 'details required');
    expectStatus(await teacher.call('PUT', '/teacher/payment-methods', { methods: [{ kind: 'd17', details: 'Demo number', enabled: true }] }), 200, 'D17 on');
    assert.equal((await studentB.call('GET', '/learning/payment-methods')).body.methods.length, 2);
    expectStatus(await studentB.call('PUT', '/teacher/payment-methods', { methods: [{ kind: 'd17', details: 'Mine', enabled: true }] }), 401, 'teacher only');

    // Declaring: priced by the server, once, and nothing is added yet.
    const body = () => ({ serviceId: service.speaking, format: 'group', sessions: 4, method: 'd17', reference: 'TX-1', paidOn: civilDate(0), requestId: randomUUID() });
    const teacherEmails = emailCountTo('teacher@e2e.test');
    const first = body();
    expectStatus(await studentB.call('POST', '/learning/payments', first), 201, 'declared');
    expectStatus(await studentB.call('POST', '/learning/payments', first), 201, 'same request');
    assert.equal(emailCountTo('teacher@e2e.test'), teacherEmails + 1, 'the teacher is told once');
    expectStatus(await studentB.call('POST', '/learning/payments', { ...body(), amountMillimes: 1 }), 400, 'the student never sends the amount');
    expectStatus(await studentB.call('POST', '/learning/payments', { ...body(), method: 'flouci' }), 400, 'method turned off');
    expectStatus(await studentB.call('POST', '/learning/payments', { ...body(), serviceId: service.general, format: 'individual' }), 400, 'not their service');
    expectStatus(await studentB.call('POST', '/learning/payments', { ...body(), paidOn: civilDate(5) }), 400, 'future date');
    type Payment = { id: string; status: string; amountMillimes: number; receipt: string | null; student: { id: string } };
    const pending = await teacher.call('GET', '/teacher/payments?status=pending');
    expectStatus(pending, 200, 'list'); assert.equal(pending.body.pending, 1);
    const payment = pending.body.payments[0] as Payment;
    assert.equal(payment.amountMillimes, 120000, '4 x 30 DT'); assert.equal(await left(), start, 'nothing added yet');
    assert.equal((await teacher.call('GET', '/teacher/dashboard')).body.pendingPayments, 1);
    expectStatus(await studentB.call('GET', `/learning/payments/${payment.id}/receipt`), 409, 'no receipt yet');
    expectStatus(await studentB.call('POST', `/teacher/payments/${payment.id}/confirm`, { sessions: 4, amountMillimes: 120000 }), 401, 'a student cannot confirm');

    // Confirming twice at once adds the sessions once.
    const month = (await teacher.call('GET', '/teacher/payments')).body.monthMillimes as number;
    const answers = await Promise.all([1, 2].map(() => teacher.call('POST', `/teacher/payments/${payment.id}/confirm`, { sessions: 5, amountMillimes: 130000 })));
    assert.deepEqual(answers.map((item) => item.status).sort(), [200, 409]);
    assert.equal(await left(), start + 5, 'what the teacher confirmed'); assert.equal((await teacher.call('GET', '/teacher/payments')).body.monthMillimes, month + 130000);
    assert.equal((await studentB.call('GET', '/notifications')).body.notifications[0].title, 'Paiement confirmé');
    const mine = (await studentB.call('GET', '/learning/payments?q=TX-1')).body.payments as Payment[];
    assert.equal(mine.length, 1); assert.match(mine[0]!.receipt!, /^R-\d{4}-\d{4}$/);
    const receipt = await studentB.download(`/learning/payments/${payment.id}/receipt`);
    assert.equal(receipt.status, 200); assert.equal(receipt.bytes.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await teacher.download(`/teacher/payments/${payment.id}/receipt`)).status, 200);
    assert.equal((await studentA.download(`/learning/payments/${payment.id}/receipt`)).status, 404, 'not their receipt');
    expectStatus(await studentB.call('DELETE', `/learning/payments/${payment.id}`), 409, 'too late to withdraw');

    // Cancelling takes the sessions back, once, and keeps the receipt.
    expectStatus(await teacher.call('POST', `/teacher/payments/${payment.id}/cancel`, { reason: 'Given back' }), 200, 'cancel');
    expectStatus(await teacher.call('POST', `/teacher/payments/${payment.id}/cancel`, { reason: 'Given back' }), 409, 'already cancelled');
    assert.equal(await left(), start);

    // Declined and withdrawn declarations add nothing; unanswered ones are limited.
    for (let index = 0; index < 5; index += 1) expectStatus(await studentB.call('POST', '/learning/payments', body()), 201, 'declared');
    expectStatus(await studentB.call('POST', '/learning/payments', body()), 409, 'too many waiting');
    const waiting = (await studentB.call('GET', '/learning/payments?status=pending')).body.payments as Payment[];
    expectStatus(await studentA.call('DELETE', `/learning/payments/${waiting[0]!.id}`), 409, 'not their payment');
    expectStatus(await studentB.call('DELETE', `/learning/payments/${waiting[0]!.id}`), 200, 'withdrawn');
    expectStatus(await teacher.call('POST', `/teacher/payments/${waiting[1]!.id}/decline`, {}), 400, 'a reason is required');
    for (const item of waiting.slice(1)) expectStatus(await teacher.call('POST', `/teacher/payments/${item.id}/decline`, { reason: 'Not received' }), 200, 'declined');
    expectStatus(await teacher.call('POST', `/teacher/payments/${waiting[1]!.id}/confirm`, { sessions: 4, amountMillimes: 120000 }), 409, 'already declined');
    assert.equal(await left(), start);

    // Cash received by the teacher is confirmed at once.
    const cash = { ...body(), method: 'cash', reference: null, sessions: 2, amountMillimes: 55500 };
    expectStatus(await teacher.call('POST', `/teacher/students/${ids.studentB}/payments`, cash), 201, 'recorded');
    expectStatus(await teacher.call('POST', `/teacher/students/${ids.studentB}/payments`, cash), 201, 'same request');
    assert.equal(await left(), start + 2);
    assert.ok((await studentB.call('GET', '/learning/credits/entries?kind=added')).body.entries.some((entry: { kind: string; sessions: number }) => entry.kind === 'payment' && entry.sessions === 2), 'in the history');

    // Proof of payment: private, checked by content, replaceable until the teacher answers.
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('demo proof')]);
    const declared = await studentB.call('POST', '/learning/payments', body());
    expectStatus(declared, 201, 'declared'); assert.ok(declared.body.id);
    const proofPath = `/learning/payments/${declared.body.id}/proof`;
    expectStatus(await studentB.upload(proofPath, 'proof.jpg', Buffer.from('<script>not an image</script>')), 400, 'content checked');
    expectStatus(await studentA.upload(proofPath, 'proof.jpg', jpeg), 409, 'not their payment');
    expectStatus(await teacher.call('GET', `/teacher/payments/${declared.body.id}/proof`), 404, 'no proof yet');
    expectStatus(await studentB.upload(proofPath, 'proof.jpg', jpeg), 201, 'proof sent');
    const seenProof = await teacher.download(`/teacher/payments/${declared.body.id}/proof`);
    assert.equal(seenProof.status, 200); assert.ok(seenProof.bytes.equals(jpeg));
    assert.equal((await teacher.call('GET', '/teacher/payments?status=pending')).body.payments[0].hasProof, true);
    assert.equal((await studentA.download(proofPath)).status, 404, 'private'); assert.equal((await anonymous.download(proofPath)).status, 401);
    expectStatus(await studentB.upload(proofPath, 'proof.pdf', pdf), 201, 'replaced');
    assert.ok((await studentB.download(proofPath)).bytes.equals(pdf)); assert.equal(readdirSync(`${outbox}-proofs`).length, 1, 'the old file is deleted');
    expectStatus(await teacher.call('POST', `/teacher/payments/${declared.body.id}/decline`, { reason: 'Test' }), 200, 'declined');
    expectStatus(await studentB.upload(proofPath, 'proof.jpg', jpeg), 409, 'already answered');
  });

  await step('forgot password: single-use link, old sessions closed', async () => {
    const email = 'student-c@e2e.test';
    const ask = (address: string) => anonymous.call('POST', '/auth/password-reset/request', { email: address });
    const tokens = () => readdirSync(outbox).sort().map((file) => JSON.parse(readFileSync(join(outbox, file), 'utf8')) as { to: string; text: string })
      .filter((item) => item.to === email).map((item) => /reset-password#token=([A-Za-z0-9_-]{43})/.exec(item.text)?.[1]).filter(Boolean) as string[];
    const received = async (count: number) => { for (let attempt = 0; attempt < 20 && tokens().length < count; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 250)); assert.equal(tokens().length, count, 'links received'); };

    // The answer never says whether the account exists.
    const known = await ask(email); const unknown = await ask('nobody@e2e.test');
    expectStatus(known, 200, 'known'); expectStatus(unknown, 200, 'unknown'); assert.deepEqual(known.body, unknown.body);
    await received(1); assert.equal(emailCountTo('nobody@e2e.test'), 0);
    expectStatus(await ask('not an email'), 400, 'invalid address');
    expectStatus(await ask(email), 200, 'again'); await received(2);
    const [first, second] = tokens();

    const strong = randomBytes(18).toString('base64url');
    const change = (token: string, password: string, passwordConfirmation = password) => anonymous.call('POST', '/auth/password-reset', { token, password, passwordConfirmation });
    const old = await change(first!, strong);
    expectStatus(old, 400, 'a newer link replaces it'); assert.equal(old.body.error.code, 'RESET_LINK_INVALID');
    expectStatus(await change('x'.repeat(43), strong), 400, 'unknown link');
    expectStatus(await change(second!, 'short'), 400, 'too short');
    expectStatus(await change(second!, strong, `${strong}!`), 400, 'different confirmation');
    const leaked = await change(second!, leakedPassword);
    expectStatus(leaked, 400, 'leaked password'); assert.equal(leaked.body.error.code, 'COMPROMISED_PASSWORD');
    const both = await Promise.all([change(second!, strong), change(second!, strong)]);
    assert.deepEqual(both.map((item) => item.status).sort(), [200, 400], 'used once, even at the same time');

    // The old password and the other devices no longer work.
    expectStatus(await studentC.call('POST', '/auth/refresh'), 401, 'other devices signed out');
    expectStatus(await studentC.call('POST', '/auth/login', { email, password }), 401, 'old password');
    expectStatus(await studentC.call('POST', '/auth/login', { email, password: strong }), 200, 'new password');
    const audit = await db.query("SELECT event FROM audit_log WHERE user_id = $1 AND event LIKE 'password_%'", [ids.studentC]);
    assert.ok(audit.rows.some((row: { event: string }) => row.event === 'password_changed'));

    // An expired link is refused, and one account cannot be flooded with emails.
    await ask(email); await received(3);
    await db.query("UPDATE password_reset_tokens SET expires_at = now() - interval '1 minute' WHERE user_id = $1 AND used_at IS NULL", [ids.studentC]);
    expectStatus(await change(tokens()[2]!, strong), 400, 'expired');
    expectStatus(await ask(email), 200, 'same answer'); await new Promise((resolve) => setTimeout(resolve, 800));
    assert.equal(tokens().length, 3, 'three emails an hour at most');
  });

  await step('emails: one shared look, and names are never read as HTML', async () => {
    const emails = readdirSync(outbox).map((file) => JSON.parse(readFileSync(join(outbox, file), 'utf8')) as { subject: string; html: string; text: string });
    assert.ok(emails.length > 20, `${emails.length} emails`);
    for (const email of emails) assert.ok(email.html.startsWith('<!doctype html>') && email.html.includes(`cid:${emailLogo.cid}`) && email.text.length > 40, email.subject);
    assert.ok(readFileSync(emailLogo.path).length > 1000, 'the logo exists');
    const { html } = renderEmail({ language: 'fr', title: 'A <b>', greeting: 'Bonjour <img src=x>,', lines: ['Motif : "<script>"'], button: { label: 'Ouvrir', url: 'https://a.test/?x="><i>' } }, { name: 'Test', url: 'https://a.test' });
    assert.ok(!/<b>|<img src=x|<script|<i>/.test(html), 'escaped'); assert.match(html, /<strong[^>]*>Motif :<\/strong>/);
  });

  await step('database guards: capacity trigger and lesson audience', async () => {
    const tiny = await db.query<{ id: string }>(
      `INSERT INTO classes (teacher_id, name, track, format, capacity, starts_on, ends_on, service_id)
       SELECT id, 'Guard test', 'training', 'group', 1, current_date, current_date + 7, $1 FROM teacher_profiles WHERE is_default RETURNING id`,
      [service.speaking],
    );
    await db.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [tiny.rows[0]!.id, ids.studentB]);
    await assert.rejects(db.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2)', [tiny.rows[0]!.id, ids.studentA]), /class is full/);
    await assert.rejects(
      db.query(`INSERT INTO lessons (teacher_id, kind, starts_at, ends_at) SELECT id, 'paid', now() + interval '90 days', now() + interval '90 days 1 hour' FROM teacher_profiles WHERE is_default`),
      /lessons_paid_needs_audience/,
    );
  });

  /** The same command as deploy/create-teacher.sh. */
  const teacherCommand = (action: string, email: string, secret = '') => new Promise<{ code: number | null; output: string }>((done) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/teacher/activate-teacher.ts'], {
      cwd: apiRoot, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...childEnv, TEACHER_ACTION: action, TEACHER_EMAIL: email, TEACHER_FIRST_NAME: 'New', TEACHER_LAST_NAME: 'Teacher', TEACHER_INITIAL_PASSWORD: secret },
    });
    let output = ''; child.stdout.on('data', (part) => { output += part; }); child.stderr.on('data', (part) => { output += part; });
    child.on('close', (code) => done({ code, output }));
  });

  await step('a second teacher account shares the same space, until its access is removed', async () => {
    const fresh = randomBytes(18).toString('base64url');
    const email = 'second-teacher@e2e.test';
    for (const taken of ['student-a@e2e.test', 'teacher@e2e.test']) assert.match((await teacherCommand('add', taken, fresh)).output, /already belongs/);
    const open = async () => {
      const added = await teacherCommand('add', email, fresh); assert.equal(added.code, 0, added.output);
      const actor = new Actor('second teacher');
      assert.notEqual((await actor.call('POST', '/auth/login', { email, password: fresh })).status, 200, 'address not confirmed yet');
      expectStatus(await actor.call('POST', '/auth/verify-email', { token: latestEmailTo(email)!.text.match(/verify-email#token=([\w-]+)/)![1] }), 200, 'address confirmed');
      expectStatus(await actor.call('POST', '/auth/login', { email, password: fresh }), 200, 'signed in');
      expectStatus(await actor.call('GET', '/teacher/dashboard'), 403, 'two-step verification first');
      const secret = (await actor.call('POST', '/auth/totp/setup')).body.secret;
      expectStatus(await actor.call('POST', '/auth/totp/enable', { code: totpNow(secret) }), 200, 'enabled');
      return actor;
    };
    const second = await open();
    // Exactly what the main account sees.
    const lesson = (await db.query<{ id: string; class_id: string }>('SELECT id, class_id FROM lessons WHERE class_id IS NOT NULL LIMIT 1')).rows[0]!;
    for (const path of ['/teacher/classes', '/teacher/students', '/teacher/students/search', '/teacher/lessons', '/teacher/lessons/search', '/teacher/availability', '/teacher/services',
      '/teacher/payments', '/teacher/payment-methods', '/teacher/credits', '/teacher/google', `/teacher/classes/${lesson.class_id}`, `/teacher/classes/${lesson.class_id}/candidates`,
      `/teacher/students/${ids.studentA}`, `/teacher/students/${ids.studentA}/credits`, `/teacher/lessons/${lesson.id}/attendance`, `/lessons/${lesson.id}`]) {
      const [main, shared] = [await teacher.call('GET', path), await second.call('GET', path)];
      expectStatus(shared, 200, path); assert.deepEqual(shared.body, main.body, path);
    }
    const [mainHome, secondHome] = [(await teacher.call('GET', '/teacher/dashboard')).body, (await second.call('GET', '/teacher/dashboard')).body];
    assert.equal(secondHome.teacherName, 'New Teacher', 'greeted by their own name'); assert.equal(mainHome.teacherName, 'E2E Teacher');
    assert.deepEqual({ ...secondHome, teacherName: '', unreadNotifications: 0 }, { ...mainHome, teacherName: '', unreadNotifications: 0 });
    // The same rights: change a class, and answer for the academy.
    const name = (await teacher.call('GET', `/teacher/classes/${lesson.class_id}`)).body.class.name;
    expectStatus(await second.call('PUT', `/teacher/classes/${lesson.class_id}/name`, { name: 'Shared name' }), 200, 'rename');
    assert.equal((await teacher.call('GET', `/teacher/classes/${lesson.class_id}`)).body.class.name, 'Shared name');
    expectStatus(await teacher.call('PUT', `/teacher/classes/${lesson.class_id}/name`, { name }), 200, 'rename back');
    const file = await db.query<{ id: string }>('SELECT id FROM course_unit_files LIMIT 1');
    if (file.rows[0]) expectStatus(await second.download(`/course/files/${file.rows[0].id}`), 200, 'course file');
    // Both are told in the platform; only the main account gets the email.
    const unread = async (actor: Actor) => (await actor.call('GET', '/teacher/dashboard')).body.unreadNotifications as number;
    const [mainBefore, secondBefore, mails, secondMails] = [await unread(teacher), await unread(second), emailCountTo('teacher@e2e.test'), emailCountTo(email)];
    const requestId = randomUUID();
    expectStatus(await studentB.call('POST', '/learning/payments', { serviceId: service.speaking, format: 'group', sessions: 1, method: 'd17', reference: 'SHARED', paidOn: civilDate(0), requestId }), 201, 'payment declared');
    assert.equal(await unread(teacher), mainBefore + 1, 'main account told'); assert.equal(await unread(second), secondBefore + 1, 'second account told');
    assert.equal(emailCountTo('teacher@e2e.test'), mails + 1); assert.equal(emailCountTo(email), secondMails, 'no email to the second account');
    const payment = (await db.query<{ id: string }>("SELECT id FROM payments WHERE reference = 'SHARED'")).rows[0]!.id;
    expectStatus(await second.call('POST', `/teacher/payments/${payment}/confirm`, { sessions: 1, amountMillimes: 40000 }), 200, 'the second account confirms a payment');
    // Removing it.
    assert.match((await teacherCommand('remove', 'teacher@e2e.test')).output, /main account cannot be removed/);
    const removed = await teacherCommand('remove', email); assert.equal(removed.code, 0, removed.output);
    assert.notEqual((await new Actor('removed').call('POST', '/auth/login', { email, password: fresh })).status, 200, 'cannot sign in');
    expectStatus(await second.call('POST', '/auth/refresh'), 401, 'session closed');
    assert.notEqual((await second.call('GET', '/teacher/classes')).status, 200, 'classes closed at once');
    expectStatus(await teacher.call('GET', '/teacher/dashboard'), 200, 'main account untouched');
    expectStatus(await (await open()).call('GET', '/teacher/classes'), 200, 'the access can be given again');
  });

  // Last: the teacher of the other steps no longer exists after it.
  await step('the teacher account is given to a new address, with its classes', async () => {
    const fresh = randomBytes(18).toString('base64url');
    const replace = (email: string, action = 'replace') => teacherCommand(action, email, fresh);
    const classes = async () => (await db.query("SELECT count(*)::int AS total FROM classes JOIN teacher_profiles ON teacher_profiles.id = teacher_id WHERE user_id = $1", [ids.teacher])).rows[0]!.total;
    const before = await classes(); assert.ok(before > 0);
    assert.match((await replace('new-teacher@e2e.test', 'create')).output, /already linked/);
    assert.match((await replace('student-a@e2e.test')).output, /belongs to another account/);
    expectStatus(await new Actor('unchanged').call('POST', '/auth/login', { email: 'teacher@e2e.test', password }), 200, 'nothing changed after a refusal');
    const done = await replace('new-teacher@e2e.test');
    assert.equal(done.code, 0, done.output); assert.match(done.output, /replaced/);
    assert.equal(await classes(), before, 'same classes');
    expectStatus(await new Actor('old').call('POST', '/auth/login', { email: 'teacher@e2e.test', password }), 401, 'old address');
    const next = new Actor('new teacher');
    assert.notEqual((await next.call('POST', '/auth/login', { email: 'new-teacher@e2e.test', password: fresh })).status, 200, 'address not confirmed yet');
    const token = latestEmailTo('new-teacher@e2e.test')!.text.match(/verify-email#token=([\w-]+)/)![1];
    expectStatus(await next.call('POST', '/auth/verify-email', { token }), 200, 'address confirmed');
    const login = await next.call('POST', '/auth/login', { email: 'new-teacher@e2e.test', password: fresh });
    expectStatus(login, 200, 'new address'); assert.equal(login.body.mfaEnrollmentRequired, true, 'two-step verification starts again');
    const setup = await next.call('POST', '/auth/totp/setup');
    expectStatus(setup, 200, 'setup');
    assert.match(setup.body.otpauthUri, /^[\x21-\x7e]+$/, 'no space: some phones refuse the QR code');
    const uri = new URL(setup.body.otpauthUri);
    assert.equal(uri.searchParams.get('issuer'), 'Yassmine Academy'); assert.equal(uri.searchParams.get('secret'), setup.body.secret);
    assert.equal((await next.call('POST', '/auth/totp/setup')).body.secret, setup.body.secret, 'opening the page again keeps the key');
    expectStatus(await next.call('POST', '/auth/totp/enable', { code: totpNow(newTotpSecret()) }), 400, 'code of another entry');
    expectStatus(await next.call('POST', '/auth/totp/enable', { code: totpNow(setup.body.secret) }), 200, 'enabled');
    expectStatus(await next.call('GET', '/teacher/dashboard'), 200, 'teacher space open');
    assert.equal((await db.query("SELECT 1 FROM audit_log WHERE event = 'teacher_account_replaced'")).rowCount, 1);
  });

  await db.end();
}

async function main() {
  let api: ChildProcess | undefined;
  try {
    await resetDatabase();
    await startFakeGoogle();
    api = await startApi();
    await run();
  } finally {
    api?.kill();
    fakeGoogle.server?.close();
    await withAdmin((client) => client.query(`DROP DATABASE IF EXISTS ${testDbName} WITH (FORCE)`)).catch(() => undefined);
    rmSync(outbox, { recursive: true, force: true });
    rmSync(`${outbox}-course-files`, { recursive: true, force: true });
    rmSync(`${outbox}-proofs`, { recursive: true, force: true });
  }
  for (const result of results) console.log(`${result.ok ? '✔' : '✘'} ${result.name}${result.detail ? `\n    ${result.detail}` : ''}`);
  const failed = results.filter((result) => !result.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exitCode = failed ? 1 : 0;
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });
