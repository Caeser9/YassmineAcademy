/**
 * End-to-end API check against a throwaway database.
 *
 *   pnpm --filter @yassmine/api test:e2e
 *
 * Creates `yassmine_e2e` on the server from DATABASE_URL, runs every migration,
 * starts the API on port 4199 with emails written to a local outbox, exercises
 * classes, course plans, lessons and guardian flows, then stops the API and drops the database.
 * Nothing is sent by email and the development database is never touched.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import * as argon2 from 'argon2';
import { Client } from 'pg';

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
  EMAIL_OUTBOX_DIR: outbox,
  COURSE_FILES_DIR: `${outbox}-course-files`,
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
    GOOGLE_CALENDAR_API: `${fake}/calendar/v3`, GOOGLE_MEET_TICK_MS: '1000',
  });
}

// ---------- tiny test harness ----------
const results: { name: string; ok: boolean; detail?: string }[] = [];
async function step(name: string, fn: () => Promise<void>) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (error) { results.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) }); }
}

class Actor {
  private cookies = new Map<string, string>();
  constructor(readonly label: string) {}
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
    ['guardian', 'guardian@e2e.test', 'guardian', null, null, null],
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
  const guardian = new Actor('guardian');
  const teacher = new Actor('teacher');
  const day = weekdayIn(2);
  const schedule = { startsOn: civilDate(0), endsOn: civilDate(60), slots: [{ weekday: day, startTime: '10:00' }] };
  let individual: any;
  let firstSession = '';
  let nextSession = '';
  let unitIds: string[] = [];
  let pdfId = '';
  let childId = '';
  let supportClass: any;
  const service = { general: '', speaking: '' };
  const pdf = Buffer.from('%PDF-1.4\n% e2e course material\n%%EOF\n');

  await step('sign in every role (teacher with TOTP)', async () => {
    for (const [actor, email] of [[studentA, 'student-a@e2e.test'], [studentB, 'student-b@e2e.test'], [studentC, 'student-c@e2e.test'], [newcomer, 'newcomer@e2e.test'], [guardian, 'guardian@e2e.test']] as const) {
      expectStatus(await actor.call('POST', '/auth/login', { email, password }), 200, `${actor.label} login`);
    }
    const first = await teacher.call('POST', '/auth/login', { email: 'teacher@e2e.test', password });
    expectStatus(first, 200, 'teacher login'); assert.equal(first.body.mfaRequired, true);
    expectStatus(await teacher.call('POST', '/auth/login/mfa', { code: totpNow(totpSecret) }), 200, 'teacher MFA');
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

  await step('students and guardians choose their services', async () => {
    const options = await newcomer.call('GET', '/learning/options');
    expectStatus(options, 200, 'options');
    const serviceId = (name: string) => options.body.services.find((service: { name: string }) => service.name === name)?.id as string;
    const speaking = serviceId('Speaking Club'); const general = serviceId('General English'); const kids = serviceId('Kids English');
    assert.ok(speaking && general && kids, 'active services');
    Object.assign(service, { general, speaking });
    expectStatus(await studentA.call('PUT', '/learning/choice', { track: 'training', preferredFormat: 'individual', serviceIds: [general] }), 200, 'A chooses');
    assert.equal(options.body.services.filter((service: { name: string }) => service.name === 'Kids English').length, 1, 'archived ones are hidden');
    expectStatus(await guardian.call('GET', '/learning/options'), 200, 'guardian options');
    expectStatus(await anonymous.call('GET', '/learning/options'), 401, 'anonymous');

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

    // A guardian chooses for a managed child, and only for their own.
    const child = await guardian.call('POST', '/guardian/students', { kind: 'child', firstName: 'Sami', lastName: 'Tester', dateOfBirth: '2018-05-04', track: 'training', preferredFormat: 'group', serviceIds: [kids] });
    expectStatus(child, 201, 'child with a service');
    const path = `/guardian/students/${child.body.student.id}/learning`;
    assert.deepEqual((await guardian.call('GET', path)).body.services.map((service: { name: string }) => service.name), ['Kids English']);
    expectStatus(await guardian.call('PUT', path, { ...base, serviceIds: [kids, speaking] }), 200, 'guardian changes it');
    expectStatus(await guardian.call('PUT', `/guardian/students/${ids.studentB}/learning`, { ...base, serviceIds: [general] }), 403, 'not their child');
    expectStatus(await guardian.call('DELETE', `/guardian/students/${child.body.student.id}`), 200, 'clean up');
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
    expectStatus(await guardian.call('GET', `/lessons/${firstSession}`), 403, 'unlinked guardian');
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

  await step('guardian: child joins a support group; emails go to the guardian', async () => {
    const child = await guardian.call('POST', '/guardian/students', { kind: 'child', firstName: 'Lina', lastName: 'Tester', dateOfBirth: '2019-05-04', relationship: 'Mother', track: 'support', schoolStage: 'primary' });
    expectStatus(child, 201, 'create child');
    childId = child.body.student.id;
    const created = await teacher.call('POST', '/teacher/classes', { name: 'Primary group', track: 'support', format: 'group', schoolStage: 'primary', startsOn: civilDate(0), endsOn: civilDate(30), slots: [{ weekday: day, startTime: '14:00' }] });
    expectStatus(created, 201, 'support class');
    supportClass = created.body;
    assert.equal(supportClass.class.capacity, 10);
    const added = await teacher.call('POST', `/teacher/classes/${supportClass.class.id}/members`, { studentId: childId });
    expectStatus(added, 201, 'add child');
    assert.equal(added.body.members[0].email, null, 'synthetic email hidden');
    const lessons = await guardian.call('GET', `/guardian/students/${childId}/lessons`);
    const session = lessons.body.upcomingLessons[0];
    assert.equal(session?.className, 'Primary group');
    expectStatus(await guardian.call('GET', `/lessons/${session.id}`), 200, 'guardian detail');
    expectStatus(await guardian.call('POST', `/lessons/${session.id}/cancel`), 403, 'guardian cannot cancel a class session');
    expectStatus(await teacher.call('POST', `/lessons/${session.id}/start-meet`), 409, 'no meeting link yet');
    expectStatus(await teacher.call('PUT', `/teacher/classes/${supportClass.class.id}/meeting`, { meetingUrl: 'https://meet.google.com/xyz-abcd-efg' }), 200, 'support class link');
    await db.query("UPDATE lessons SET starts_at = now() + interval '3 minutes', ends_at = now() + interval '93 minutes' WHERE id = $1", [session.id]);
    expectStatus(await teacher.call('POST', `/lessons/${session.id}/start-meet`), 200, 'meet');
    assert.equal((await guardian.call('GET', `/lessons/${session.id}`)).body.videoUrl, 'https://meet.google.com/xyz-abcd-efg', 'guardian can join for the child');
    assert.ok(latestEmailTo('guardian@e2e.test'), 'guardian receives the invitation');
    assert.ok(!readdirSync(outbox).some((file) => readFileSync(join(outbox, file), 'utf8').includes('yassmine.invalid')), 'nothing sent to a synthetic address');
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
    const byMember = await teacher.call('GET', '/teacher/lessons/upcoming?q=Lina&pageSize=50');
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

    // Guardian: the child's sessions, never another student's.
    const child = await guardian.call('GET', `/guardian/students/${childId}/lessons/search?relation=upcoming&pageSize=5`);
    expectStatus(child, 200, 'guardian list');
    assert.ok(child.body.total > 0 && (child.body.lessons as Row[]).every((lesson) => lesson.className === 'Primary group'));
    expectStatus(await guardian.call('GET', `/guardian/students/${ids.studentA}/lessons/search`), 403, 'not their child');

    // Teacher's students.
    const students = await teacher.call('GET', '/teacher/students/search?pageSize=5');
    expectStatus(students, 200, 'students');
    assert.ok(students.body.total >= 3 && students.body.students.length <= 5);
    const byEmail = await teacher.call('GET', '/teacher/students/search?q=student-a%40e2e');
    assert.deepEqual(byEmail.body.students.map((student: { id: string }) => student.id), [ids.studentA], 'search by email');
    const support = await teacher.call('GET', '/teacher/students/search?track=support&pageSize=50');
    assert.ok(support.body.total > 0 && support.body.students.every((student: { track: string }) => student.track === 'support'), 'track filter');
    const primary = await teacher.call('GET', '/teacher/students/search?track=support&schoolStage=primary&pageSize=50');
    assert.ok(primary.body.students.some((student: { id: string; classes: { name: string }[] }) => student.id === childId && student.classes[0]?.name === 'Primary group'), 'class shown');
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
    assert.ok(byClass.body.students.some((student: { id: string }) => student.id === childId), 'search by class name');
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
    const childNotes = await guardian.call('GET', `/guardian/students/${childId}/notifications?pageSize=5`);
    expectStatus(childNotes, 200, 'guardian notifications'); assert.ok(typeof childNotes.body.total === 'number');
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

    // A guardian does it for a managed child, at the child's school level.
    const child = await guardian.call('POST', '/guardian/students', { kind: 'child', firstName: 'Nour', lastName: 'Tester', dateOfBirth: '2018-03-04', track: 'support', schoolStage: 'primary' });
    const childPath = `/guardian/students/${child.body.student.id}`;
    const primary = await teacher.call('POST', '/teacher/classes', { name: 'Open primary', track: 'support', format: 'group', schoolStage: 'primary', openToRequests: true, startsOn: civilDate(0), endsOn: civilDate(30), slots: [{ weekday: otherDay, startTime: '18:00' }] });
    expectStatus(primary, 201, 'support group');
    const childGroups = await guardian.call('GET', `${childPath}/groups`);
    assert.deepEqual(childGroups.body.groups.map((group: { name: string; priceMillimes: number }) => [group.name, group.priceMillimes]), [['Open primary', 20000]]);
    expectStatus(await guardian.call('POST', `${childPath}/groups/${idOf(primary)}/request`, {}), 201, 'guardian asks');
    expectStatus(await guardian.call('POST', `/guardian/students/${ids.studentB}/groups/${idOf(primary)}/request`, {}), 403, 'not their child');
    const guardianEmails = emailCountTo('guardian@e2e.test');
    const childRequest = (await teacher.call('GET', '/teacher/class-requests')).body.requests[0];
    assert.equal(childRequest.student.email, null, 'synthetic email hidden');
    expectStatus(await teacher.call('POST', `/teacher/class-requests/${childRequest.id}/accept`), 200, 'accept the child');
    assert.equal(emailCountTo('guardian@e2e.test'), guardianEmails + 1, 'the guardian is told');
    for (const item of [speaking, speaking2, general, closed, primary]) expectStatus(await teacher.call('POST', `/teacher/classes/${idOf(item)}/archive`), 200, 'archive');
  });

  await step('credits: one per session, free absence 12 h before, corrections', async () => {
    const wants = { track: 'training', preferredFormat: 'group', serviceIds: [service.speaking] };
    for (const actor of [studentB, newcomer]) expectStatus(await actor.call('PUT', '/learning/choice', wants), 200, 'both want Speaking Club');
    const created = await teacher.call('POST', '/teacher/classes', { name: 'Credit class', track: 'training', format: 'group', serviceId: service.speaking, startsOn: civilDate(3), endsOn: civilDate(40),
      slots: [{ weekday: (day + 5) % 7, startTime: '06:00' }], studentIds: [ids.studentB, ids.newcomer] });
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
    expectStatus(await guardian.call('POST', `/guardian/students/${ids.studentB}/lessons/${s1!.id}/absence`, {}), 403, 'not their child');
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
    expectStatus(overview, 200, 'overview'); assert.ok(overview.body.rows.some((row: { student: { id: string }; balance: number }) => row.student.id === ids.newcomer && row.balance < 0));
    expectStatus(await newcomer.call('GET', '/teacher/credits'), 401, 'teacher only');
    expectStatus(await guardian.call('GET', `/guardian/students/${ids.studentB}/credits`), 403, 'not their child');
    expectStatus(await guardian.call('GET', `/guardian/students/${childId}/credits`), 200, 'their child');
    await assert.rejects(db.query('UPDATE credit_entries SET delta = 5 WHERE student_id = $1', [ids.newcomer]), /append-only/);
    expectStatus(await teacher.call('POST', `/teacher/classes/${classId}/archive`), 200, 'archive');
    for (const actor of [studentB, newcomer]) expectStatus(await actor.call('PUT', '/learning/choice', wants), 200, 'restore');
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
  }
  for (const result of results) console.log(`${result.ok ? '✔' : '✘'} ${result.name}${result.detail ? `\n    ${result.detail}` : ''}`);
  const failed = results.filter((result) => !result.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exitCode = failed ? 1 : 0;
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });
