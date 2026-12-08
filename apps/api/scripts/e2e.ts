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
import { createHmac, randomBytes } from 'node:crypto';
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
  const schedule = { startsOn: civilDate(0), endsOn: civilDate(60), slots: [{ weekday: day, startTime: '10:00', durationMinutes: 60 }] };
  let individual: any;
  let firstSession = '';
  let nextSession = '';
  let unitIds: string[] = [];
  let pdfId = '';
  let childId = '';
  let supportClass: any;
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

  await step('class shapes and capacities are enforced', async () => {
    expectStatus(await teacher.call('POST', '/teacher/classes', { name: 'Too big', track: 'support', format: 'group', schoolStage: 'middle', capacity: 11, ...schedule }), 400, 'support > 10');
    expectStatus(await teacher.call('POST', '/teacher/classes', { name: 'Too big', track: 'training', format: 'group', capacity: 5, ...schedule }), 400, 'training group > 4');
    expectStatus(await teacher.call('POST', '/teacher/classes', { name: 'Solo support', track: 'support', format: 'individual', schoolStage: 'middle', ...schedule }), 400, 'support one-to-one');
    const noDay = await teacher.call('POST', '/teacher/classes', { name: 'No day', track: 'training', format: 'individual', startsOn: civilDate(10), endsOn: civilDate(10), slots: [{ weekday: (weekdayIn(10) + 1) % 7, startTime: '10:00', durationMinutes: 60 }] });
    expectStatus(noDay, 400, 'no matching weekday'); assert.match(noDay.body.error.message, /There is no [A-Za-z]+day between/);
    expectStatus(await anonymous.call('GET', '/teacher/classes'), 401, 'anonymous');
    expectStatus(await studentA.call('GET', '/teacher/classes'), 401, 'student');
  });

  await step('teacher creates a one-to-one class; sessions are generated', async () => {
    const created = await teacher.call('POST', '/teacher/classes', { name: 'One-to-one A', track: 'training', format: 'individual', ...schedule });
    expectStatus(created, 201, 'create class');
    individual = created.body;
    assert.equal(individual.class.capacity, 1);
    assert.ok(individual.sessions.length >= 7, `expected weekly sessions, got ${individual.sessions.length}`);
    assert.ok(individual.sessions.every((session: { status: string }) => session.status === 'scheduled'));
    firstSession = individual.sessions[0].id;
    nextSession = individual.sessions[1].id;
  });

  await step('overlapping schedule is refused with the conflicting dates', async () => {
    const clash = await teacher.call('POST', '/teacher/classes', { name: 'Clash', track: 'training', format: 'group', ...schedule });
    expectStatus(clash, 409, 'conflict');
    assert.equal(clash.body.error.code, 'SCHEDULE_CONFLICT');
    assert.ok(clash.body.error.conflicts.length >= 7);
    const list = await teacher.call('GET', '/teacher/classes');
    assert.equal(list.body.classes.length, 1, 'nothing kept from the refused class');
  });

  await step('members: track, capacity and one class per student', async () => {
    const candidates = await teacher.call('GET', `/teacher/classes/${individual.class.id}/candidates`);
    const candidateIds = candidates.body.students.map((student: { id: string }) => student.id);
    assert.ok(candidateIds.includes(ids.studentA) && candidateIds.includes(ids.studentB));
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
    const created = await teacher.call('POST', '/teacher/classes', { name: 'Primary group', track: 'support', format: 'group', schoolStage: 'primary', startsOn: civilDate(0), endsOn: civilDate(30), slots: [{ weekday: day, startTime: '14:00', durationMinutes: 90 }] });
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
    const created = await teacher.call('POST', '/teacher/classes', { name: 'Auto Meet', track: 'training', format: 'group', startsOn: civilDate(0), endsOn: civilDate(20), slots: [{ weekday: day, startTime: '20:00', durationMinutes: 60 }] });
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
    assert.ok(primary.body.students.some((student: { id: string; className: string }) => student.id === childId && student.className === 'Primary group'), 'class shown');
    const waiting = await teacher.call('GET', '/teacher/students/search?membership=no_class&pageSize=50');
    assert.ok(waiting.body.students.every((student: { classId: string | null }) => student.classId === null), 'waiting for a class');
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

  await step('a student is in one class at a time; leaving frees the seat', async () => {
    expectStatus(await teacher.call('POST', `/teacher/classes/${supportClass.class.id}/members`, { studentId: ids.studentC }), 201, 'add C');
    const another = await teacher.call('POST', '/teacher/classes', { name: 'Middle group', track: 'support', format: 'group', schoolStage: 'middle', startsOn: civilDate(0), endsOn: civilDate(20), slots: [{ weekday: day, startTime: '17:00', durationMinutes: 60 }] });
    expectStatus(another, 201, 'second support class');
    const twice = await teacher.call('POST', `/teacher/classes/${another.body.class.id}/members`, { studentId: ids.studentC });
    expectStatus(twice, 409, 'second class'); assert.equal(twice.body.error.code, 'STUDENT_ALREADY_IN_CLASS');
    expectStatus(await teacher.call('DELETE', `/teacher/classes/${supportClass.class.id}/members/${ids.studentC}`), 200, 'remove C');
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

  await step('database guards: capacity trigger and lesson audience', async () => {
    const tiny = await db.query<{ id: string }>(
      `INSERT INTO classes (teacher_id, name, track, format, capacity, starts_on, ends_on)
       SELECT id, 'Guard test', 'training', 'group', 1, current_date, current_date + 7 FROM teacher_profiles WHERE is_default RETURNING id`,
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
