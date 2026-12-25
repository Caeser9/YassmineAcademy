/**
 * Start over with an empty academy, keeping the teacher accounts, the services and the prices.
 *
 *   pnpm trial:reset              shows what would be kept and removed, changes nothing
 *   pnpm trial:reset --confirm    does it (stop `pnpm dev` first)
 *
 * Nothing is deleted: a new database is built next to the current one, then they swap names.
 * The old database and the students' files are set aside under a dated name.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { connect } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { Client, escapeIdentifier as ident } from 'pg';
import { courseFilesDirectory } from '../src/classes/course-files';
import { avatarDirectory } from '../src/dashboard/avatar-storage';
import { paymentProofsDirectory } from '../src/payments/proof-files';

const teacherOnly = "user_id IN (SELECT id FROM users WHERE role = 'teacher')";
// In insertion order: a table comes after the ones it refers to.
const kept: { table: string; where?: string }[] = [
  { table: 'users', where: "role = 'teacher'" },
  { table: 'credentials', where: teacherOnly },
  { table: 'user_totp', where: teacherOnly },
  { table: 'totp_recovery_codes', where: teacherOnly },
  { table: 'teacher_profiles' },
  { table: 'teacher_members' },
  { table: 'teacher_availability_rules' },
  { table: 'teacher_unavailabilities' },
  { table: 'google_connections' },
  { table: 'services' },
  { table: 'session_prices' },
  { table: 'payment_methods' },
];

async function withClient<T>(url: string, work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

const tables = async (client: Client) =>
  (await client.query<{ name: string }>("SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).rows.map((row) => row.name);

const count = async (client: Client, table: string, where = 'TRUE') =>
  (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${ident(table)} WHERE ${where}`)).rows[0]!.n;

const columns = async (client: Client, table: string) =>
  (await client.query<{ name: string }>("SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY 1", [table])).rows.map((row) => row.name);

const portInUse = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => { socket.destroy(); done(true); });
    socket.once('error', () => done(false));
  });

// A connection that was just closed stays listed for a moment, so look again for a few seconds.
async function waitUntilFree(adminUrl: string, database: string) {
  await withClient(adminUrl, async (admin) => {
    for (let attempt = 0; ; attempt += 1) {
      const users = await admin.query<{ name: string }>("SELECT DISTINCT COALESCE(NULLIF(application_name, ''), 'unnamed program') AS name FROM pg_stat_activity WHERE datname = $1", [database]);
      if (!users.rowCount) return;
      if (attempt === 20) throw new Error(`Still connected to the database: ${users.rows.map((row) => row.name).join(', ')}. Close it, then try again. Nothing was changed.`);
      await new Promise((done) => setTimeout(done, 250));
    }
  });
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  const confirmed = process.argv.includes('--confirm');
  const currentUrl = process.env.DATABASE_URL;
  const urlOf = (name: string) => { const url = new URL(currentUrl); url.pathname = `/${name}`; return url.toString(); };
  const current = decodeURIComponent(new URL(currentUrl).pathname.slice(1));
  const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  const fresh = `${current}_new_${stamp}`;
  const archive = `${current}_before_${stamp}`;

  const before = await withClient(currentUrl, async (client) => {
    const rows: Record<string, { total: number; kept: number }> = {};
    for (const table of await tables(client)) {
      const rule = kept.find((item) => item.table === table);
      rows[table] = { total: await count(client, table), kept: table === 'schema_migrations' ? await count(client, table) : rule ? await count(client, table, rule.where) : 0 };
    }
    return rows;
  });
  console.table(before);
  if (!before.users?.kept) throw new Error('No teacher account was found. Nothing was changed.');
  if (!confirmed) {
    console.log('Preview only, nothing was changed. Run it again with --confirm to start over.');
    return;
  }

  if (await portInUse(Number(process.env.PORT ?? 4000))) throw new Error('The API is running. Stop it (Ctrl+C in the `pnpm dev` window), then try again. Nothing was changed.');

  await waitUntilFree(urlOf('postgres'), current);
  await withClient(urlOf('postgres'), (admin) => admin.query(`CREATE DATABASE ${ident(fresh)}`));
  let swapped = false;
  try {
    const migration = spawnSync(process.execPath, ['--import', 'tsx', 'src/db/migrate.ts'], { cwd: resolve(__dirname, '..'), env: { ...process.env, DATABASE_URL: urlOf(fresh) }, stdio: 'inherit' });
    if (migration.status !== 0) throw new Error('The new database could not be prepared.');

    const teacherAvatars = await withClient(currentUrl, (source) => withClient(urlOf(fresh), async (target) => {
      await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await target.query('BEGIN');
      // Remove the examples written by the migrations; the real rows replace them.
      await target.query(`TRUNCATE ${kept.map((item) => ident(item.table)).join(', ')} CASCADE`);
      for (const { table, where } of kept) {
        const names = await columns(source, table);
        if (names.join() !== (await columns(target, table)).join()) throw new Error(`The columns of ${table} differ. Run pnpm db:migrate first.`);
        const list = names.map(ident).join(', ');
        // Copied as text made by PostgreSQL, so dates and numbers keep their full precision.
        const data = await source.query<{ rows: string }>(`SELECT COALESCE(json_agg(t), '[]')::text AS rows FROM ${ident(table)} t WHERE ${where ?? 'TRUE'}`);
        await target.query(`INSERT INTO ${ident(table)} (${list}) OVERRIDING SYSTEM VALUE SELECT ${list} FROM json_populate_recordset(NULL::${ident(table)}, $1::json)`, [data.rows[0]!.rows]);
        if ((await count(target, table)) !== before[table]!.kept) throw new Error(`${table} was not copied completely.`);
      }
      await target.query("SELECT setval(pg_get_serial_sequence('session_prices', 'id'), (SELECT COALESCE(max(id), 1) FROM session_prices))");
      await target.query('COMMIT');
      return (await source.query<{ avatar_path: string | null }>("SELECT avatar_path FROM users WHERE role = 'teacher' AND avatar_path IS NOT NULL")).rows.map((row) => basename(row.avatar_path!));
    }));

    await waitUntilFree(urlOf('postgres'), current);
    await waitUntilFree(urlOf('postgres'), fresh);
    await withClient(urlOf('postgres'), async (admin) => {
      // PostgreSQL refuses to rename a database that is in use, so nothing can be cut off midway.
      await admin.query('BEGIN');
      await admin.query(`ALTER DATABASE ${ident(current)} RENAME TO ${ident(archive)}`);
      await admin.query(`ALTER DATABASE ${ident(fresh)} RENAME TO ${ident(current)}`);
      await admin.query('COMMIT');
    });
    swapped = true;

    let moved = 0;
    for (const directory of [courseFilesDirectory(), paymentProofsDirectory(), avatarDirectory()]) {
      if (!existsSync(directory)) continue;
      // Kept out of /uploads, which is public.
      const destination = join(dirname(courseFilesDirectory()), `before-${stamp}`, basename(directory));
      for (const name of readdirSync(directory)) {
        if (teacherAvatars.includes(name)) continue;
        mkdirSync(destination, { recursive: true });
        renameSync(join(directory, name), join(destination, name));
        moved += 1;
      }
    }
    console.log(`Done. The previous database is kept as "${archive}", with ${moved} file(s) in ${join(dirname(courseFilesDirectory()), `before-${stamp}`)}.`);
  } finally {
    if (!swapped) await withClient(urlOf('postgres'), (admin) => admin.query(`DROP DATABASE IF EXISTS ${ident(fresh)}`));
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
