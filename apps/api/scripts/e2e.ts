/**
 * End-to-end API check against a throwaway database.
 *
 *   pnpm --filter @yassmine/api test:e2e
 *
 * Creates `yassmine_e2e` on the server from DATABASE_URL, runs every migration,
 * starts the API on port 4199 with emails written to a local outbox, exercises
 * the booking / lesson / guardian flows, then stops the API and drops the database.
 * Nothing is sent by email and the development database is never touched.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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
  WEB_PUBLIC_URL: 'http://localhost:3000',
  SIGNUP_RATE_LIMIT: '1000',
  AUTH_COOKIE_PATH: '/v1/auth',
};

// ---------- tiny test harness ----------
const results: { name: string; ok: boolean; detail?: string }[] = [];
async function step(name: string, fn: () => Promise<void>) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (error) { results.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) }); }
}

class Actor {
  private cookies = new Map<string, string>();
  constructor(readonly label: string) {}
  async call(method: string, path: string, body?: unknown) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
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
async function run() {
  const db = new Client({ connectionString: testUrl.toString() });
  await db.connect();
  const v2 = Boolean((await db.query(`SELECT to_regclass('public.lessons') AS t`)).rows[0].t);
  const lessonTable = v2 ? 'lessons' : 'trial_bookings';
  const scheduled = v2 ? 'scheduled' : 'confirmed';
  console.log(`Schema: ${v2 ? 'lessons (v2)' : 'trial_bookings (v1)'}`);

  // Seed accounts directly (signup goes through HIBP and email verification).
  const password = randomBytes(12).toString('base64url');
  const hash = await argon2.hash(password, { type: argon2.argon2id });
  const ids: Record<string, string> = {};
  for (const [key, email, role] of [
    ['teacher', 'teacher@e2e.test', 'teacher'], ['studentA', 'student-a@e2e.test', 'student'],
    ['studentB', 'student-b@e2e.test', 'student'], ['guardian', 'guardian@e2e.test', 'guardian'],
  ] as const) {
    const row = await db.query<{ id: string }>(
      `INSERT INTO users (email, role, time_zone, locale, email_verified_at, terms_accepted_at, terms_version, first_name, last_name, display_name, date_of_birth)
       VALUES ($1, $2, 'Africa/Tunis', 'en', now(), now(), 'e2e', $3, 'Tester', $3 || ' Tester', '1990-01-01') RETURNING id`,
      [email, role, key],
    );
    ids[key] = row.rows[0]!.id;
    await db.query('INSERT INTO credentials (user_id, password_hash) VALUES ($1, $2)', [ids[key], hash]);
  }
  await db.query('UPDATE teacher_profiles SET user_id = $1, display_name = $2 WHERE is_default', [ids.teacher, 'E2E Teacher']);
  const totpSecret = newTotpSecret();
  await db.query('INSERT INTO user_totp (user_id, secret_ciphertext, enabled_at) VALUES ($1, $2, now())', [ids.teacher, encryptSecret(totpSecret)]);

  const guest = new Actor('guest');
  const studentA = new Actor('studentA');
  const studentB = new Actor('studentB');
  const guardian = new Actor('guardian');
  const teacher = new Actor('teacher');
  let slots: { startsAt: string }[] = [];
  let lessonA = '';
  let lessonCancel = '';
  let childId = '';
  let childLesson = '';

  await step('sign in every role (teacher with TOTP)', async () => {
    for (const [actor, email] of [[studentA, 'student-a@e2e.test'], [studentB, 'student-b@e2e.test'], [guardian, 'guardian@e2e.test']] as const) {
      expectStatus(await actor.call('POST', '/auth/login', { email, password }), 200, `${actor.label} login`);
    }
    const first = await teacher.call('POST', '/auth/login', { email: 'teacher@e2e.test', password });
    expectStatus(first, 200, 'teacher login'); assert.equal(first.body.mfaRequired, true);
    expectStatus(await teacher.call('POST', '/auth/login/mfa', { code: totpNow(totpSecret) }), 200, 'teacher MFA');
  });

  await step('public availability lists free slots', async () => {
    const result = await guest.call('GET', '/booking/availability?days=14');
    expectStatus(result, 200, 'availability');
    slots = result.body.slots;
    assert.ok(slots.length >= 6, `expected at least 6 slots, got ${slots.length}`);
  });

  await step('guest books a trial, gets an email, cancels with the link', async () => {
    const booked = await guest.call('POST', '/booking/trial', { fullName: 'Guest Visitor', email: 'guest@e2e.test', level: 'beginner', goal: 'Travel English', startsAt: slots[0]!.startsAt });
    expectStatus(booked, 201, 'guest booking');
    const email = latestEmailTo('guest@e2e.test');
    assert.ok(email, 'confirmation email written to outbox');
    const token = /cancel-trial#token=([A-Za-z0-9_-]{43})/.exec(email!.text)?.[1];
    assert.ok(token, 'cancellation token in email');
    const again = await guest.call('POST', '/booking/trial', { fullName: 'Other', email: 'other@e2e.test', level: 'beginner', goal: 'Same slot', startsAt: slots[0]!.startsAt });
    expectStatus(again, 409, 'double booking refused');
    const cancelled = await guest.call('POST', '/booking/cancel-trial', { token });
    expectStatus(cancelled, 200, 'cancel by link'); assert.equal(cancelled.body.cancelled, true);
    const reused = await guest.call('POST', '/booking/cancel-trial', { token });
    assert.equal(reused.body.cancelled, false, 'link works once');
    const after = await guest.call('GET', '/booking/availability?days=14');
    assert.ok(after.body.slots.some((slot: { startsAt: string }) => slot.startsAt === slots[0]!.startsAt), 'slot is free again');
  });

  await step('signed-in student books a trial and sees it', async () => {
    const booked = await studentA.call('POST', '/booking/trial', { fullName: 'Student A', email: 'ignored@e2e.test', level: 'intermediate', goal: 'Job interviews', startsAt: slots[1]!.startsAt });
    expectStatus(booked, 201, 'student booking');
    lessonA = booked.body.bookingId;
    const dashboard = await studentA.call('GET', '/dashboard/student');
    expectStatus(dashboard, 200, 'student dashboard');
    assert.ok(dashboard.body.upcomingLessons.some((lesson: { id: string }) => lesson.id === lessonA), 'lesson in upcoming list');
    const detail = await studentA.call('GET', `/lessons/${lessonA}`);
    expectStatus(detail, 200, 'student lesson detail');
    assert.equal(detail.body.status, scheduled); assert.equal(detail.body.canCancel, true);
    assert.ok(latestEmailTo('student-a@e2e.test'), 'confirmation goes to the account email');
  });

  await step('other student and guardian cannot open that lesson', async () => {
    expectStatus(await studentB.call('GET', `/lessons/${lessonA}`), 403, 'student B');
    expectStatus(await guardian.call('GET', `/lessons/${lessonA}`), 403, 'unlinked guardian');
  });

  await step('teacher sees the student and the lesson', async () => {
    const lessons = await teacher.call('GET', '/teacher/lessons');
    expectStatus(lessons, 200, 'teacher lessons');
    assert.ok(lessons.body.upcomingLessons.some((lesson: { id: string }) => lesson.id === lessonA));
    const students = await teacher.call('GET', '/teacher/students');
    assert.ok(students.body.students.some((student: { id: string }) => student.id === ids.studentA));
    const detail = await teacher.call('GET', `/lessons/${lessonA}`);
    assert.equal(detail.body.student?.id, ids.studentA);
  });

  await step('teacher starts Google Meet: email + notification', async () => {
    const started = await teacher.call('POST', `/lessons/${lessonA}/start-meet`);
    expectStatus(started, 200, 'start meet');
    assert.match(started.body.meetUrl, /^https:\/\//);
    const notifications = await studentA.call('GET', '/notifications');
    assert.ok(notifications.body.notifications.some((item: { lessonId: string }) => item.lessonId === lessonA), 'student notified');
  });

  await step('student cancels another lesson in time', async () => {
    const booked = await studentA.call('POST', '/booking/trial', { fullName: 'Student A', email: 'ignored@e2e.test', level: 'intermediate', goal: 'Second lesson', startsAt: slots[2]!.startsAt });
    expectStatus(booked, 201, 'second booking');
    lessonCancel = booked.body.bookingId;
    expectStatus(await studentA.call('POST', `/lessons/${lessonCancel}/cancel`), 200, 'student cancel');
    const detail = await studentA.call('GET', `/lessons/${lessonCancel}`);
    assert.equal(detail.body.status, 'cancelled');
    expectStatus(await studentA.call('POST', `/lessons/${lessonCancel}/cancel`), 409, 'second cancel refused');
  });

  await step('teacher cannot record a lesson before it ends', async () => {
    const body = v2 ? { outcome: 'completed' } : { attendanceStatus: 'present' };
    expectStatus(await teacher.call('PUT', `/lessons/${lessonA}`, body), 409, 'early recording');
  });

  // Move the lesson into the past so it can be recorded.
  await db.query(`UPDATE ${lessonTable} SET starts_at = date_trunc('hour', now()) - interval '3 days', ends_at = date_trunc('hour', now()) - interval '3 days' + interval '1 hour' WHERE id = $1`, [lessonA]);

  await step('teacher records attendance, notes, homework and vocabulary', async () => {
    const body = v2
      ? { outcome: 'completed', sharedNotes: 'Great progress on past tenses.', privateNotes: 'Shy at first; push speaking.' }
      : { attendanceStatus: 'present', lessonNotes: 'Shy at first; push speaking.' };
    const updated = await teacher.call('PUT', `/lessons/${lessonA}`, body);
    expectStatus(updated, 200, 'record lesson');
    if (v2) {
      assert.equal(updated.body.status, 'completed');
      assert.equal(updated.body.privateNotes, 'Shy at first; push speaking.');
      assert.equal(updated.body.sharedNotes, 'Great progress on past tenses.');
    } else {
      assert.equal(updated.body.attendanceStatus, 'present');
    }
    expectStatus(await teacher.call('POST', `/lessons/${lessonA}/homework`, { title: 'Write a diary entry', instructions: 'Use five past-tense verbs.', dueAt: null }), 201, 'homework');
    expectStatus(await teacher.call('POST', `/lessons/${lessonA}/vocabulary`, { term: 'commute', definition: 'travel to work', example: null }), 201, 'vocabulary');
  });

  await step('student sees materials but never private notes', async () => {
    const detail = await studentA.call('GET', `/lessons/${lessonA}`);
    expectStatus(detail, 200, 'student detail');
    assert.equal(detail.body.homework.length, 1); assert.equal(detail.body.vocabulary.length, 1);
    assert.ok(!JSON.stringify(detail.body).includes('Shy at first'), 'private notes hidden from student');
    if (v2) assert.equal(detail.body.sharedNotes, 'Great progress on past tenses.');
    const learning = await studentA.call('GET', '/lessons/learning');
    expectStatus(learning, 200, 'learning');
    assert.ok(!JSON.stringify(learning.body).includes('Shy at first'), 'private notes hidden from learning page');
    if (v2) assert.ok(learning.body.notes.some((note: { notes: string }) => note.notes === 'Great progress on past tenses.'), 'shared note listed');
    const homeworkId = learning.body.homework[0].id;
    const vocabularyId = learning.body.vocabulary[0].id;
    const done = await studentA.call('POST', `/lessons/homework/${homeworkId}/complete`);
    assert.ok(done.body.homework[0].completedAt, 'homework completed');
    const reviewed = await studentA.call('POST', `/lessons/vocabulary/${vocabularyId}/review`);
    assert.ok(reviewed.body.vocabulary[0].reviewedAt, 'vocabulary reviewed');
    const dashboard = await studentA.call('GET', '/dashboard/student');
    assert.ok(dashboard.body.pastLessons.some((lesson: { id: string }) => lesson.id === lessonA), 'lesson in past list');
  });

  await step('guardian creates a child, books and cancels for them', async () => {
    const created = await guardian.call('POST', '/guardian/students', { kind: 'child', firstName: 'Lina', lastName: 'Tester', dateOfBirth: '2019-05-04', relationship: 'Mother' });
    expectStatus(created, 201, 'create child');
    childId = created.body.student.id;
    const booked = await guardian.call('POST', `/guardian/students/${childId}/bookings`, { level: 'beginner', goal: 'School support', startsAt: slots[3]!.startsAt });
    expectStatus(booked, 201, 'guardian booking');
    childLesson = booked.body.bookingId;
    assert.ok(latestEmailTo('guardian@e2e.test'), 'confirmation goes to the guardian');
    const lessons = await guardian.call('GET', `/guardian/students/${childId}/lessons`);
    expectStatus(lessons, 200, 'guardian lessons');
    assert.ok(lessons.body.upcomingLessons.some((lesson: { id: string }) => lesson.id === childLesson));
    const detail = await guardian.call('GET', `/lessons/${childLesson}`);
    expectStatus(detail, 200, 'guardian lesson detail');
    assert.equal(detail.body.homework.length, 0, 'guardian gets no homework');
    expectStatus(await guardian.call('POST', `/lessons/${childLesson}/cancel`), 200, 'guardian cancel');
    expectStatus(await studentB.call('GET', `/lessons/${childLesson}`), 403, 'other student blocked');
  });

  await step('teacher cancels a lesson; slot is freed', async () => {
    const booked = await studentB.call('POST', '/booking/trial', { fullName: 'Student B', email: 'x@e2e.test', level: 'advanced', goal: 'Exam prep', startsAt: slots[4]!.startsAt });
    expectStatus(booked, 201, 'student B booking');
    expectStatus(await teacher.call('POST', `/lessons/${booked.body.bookingId}/cancel`), 200, 'teacher cancel');
    const availability = await guest.call('GET', '/booking/availability?days=14');
    assert.ok(availability.body.slots.some((slot: { startsAt: string }) => slot.startsAt === slots[4]!.startsAt), 'slot freed');
  });

  await step('unavailability over a booked lesson is refused', async () => {
    const booked = await studentB.call('POST', '/booking/trial', { fullName: 'Student B', email: 'x@e2e.test', level: 'advanced', goal: 'Exam prep', startsAt: slots[5]!.startsAt });
    expectStatus(booked, 201, 'booking for lock');
    const end = new Date(new Date(slots[5]!.startsAt).getTime() + 30 * 60 * 1000).toISOString();
    expectStatus(await teacher.call('POST', '/teacher/availability/unavailable', { startsAt: slots[5]!.startsAt, endsAt: end }), 409, 'locked period');
  });

  if (v2) {
    await step('lesson model records who cancelled, outcomes and kinds', async () => {
      const rows = await db.query<{ id: string; status: string; kind: string; cancelled_by: string | null; late_cancellation: boolean; completed_at: Date | null }>(
        'SELECT id, status::text, kind::text, cancelled_by, late_cancellation, completed_at FROM lessons',
      );
      const byId = new Map(rows.rows.map((row) => [row.id, row]));
      assert.equal(byId.get(lessonCancel)?.cancelled_by, 'student');
      assert.equal(byId.get(lessonCancel)?.late_cancellation, false);
      assert.equal(byId.get(childLesson)?.cancelled_by, 'guardian');
      assert.equal(byId.get(lessonA)?.status, 'completed');
      assert.ok(byId.get(lessonA)?.completed_at, 'completed_at set');
      assert.ok(rows.rows.every((row) => row.kind === 'trial'), 'all bookings are trials for now');
      const past = await teacher.call('GET', '/teacher/lessons');
      assert.equal(past.body.pastLessons.find((lesson: { id: string }) => lesson.id === lessonA)?.status, 'completed');
      const dashboard = await studentA.call('GET', '/dashboard/student');
      assert.equal(dashboard.body.latestLessonNote, 'Great progress on past tenses.');
    });

    await step('teacher can mark a no-show; a paid lesson needs a student', async () => {
      expectStatus(await teacher.call('PUT', `/lessons/${lessonA}`, { outcome: 'no_show' }), 200, 'switch to no-show');
      expectStatus(await teacher.call('PUT', `/lessons/${lessonA}`, { outcome: 'completed' }), 200, 'back to completed');
      await assert.rejects(
        db.query(`INSERT INTO lessons (teacher_id, kind, starts_at, ends_at) SELECT id, 'paid', now() + interval '40 days', now() + interval '40 days 1 hour' FROM teacher_profiles WHERE is_default`),
        /lessons_paid_needs_student/,
      );
    });
  }

  await db.end();
}

async function main() {
  let api: ChildProcess | undefined;
  try {
    await resetDatabase();
    api = await startApi();
    await run();
  } finally {
    api?.kill();
    await withAdmin((client) => client.query(`DROP DATABASE IF EXISTS ${testDbName} WITH (FORCE)`)).catch(() => undefined);
    rmSync(outbox, { recursive: true, force: true });
  }
  for (const result of results) console.log(`${result.ok ? '✔' : '✘'} ${result.name}${result.detail ? `\n    ${result.detail}` : ''}`);
  const failed = results.filter((result) => !result.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exitCode = failed ? 1 : 0;
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });
