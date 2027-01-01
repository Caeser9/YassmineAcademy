import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Pool } from 'pg';

const migrations = [
  { version: '001_identity', file: '001_identity.sql' },
  { version: '002_signup_profile', file: '002_signup_profile.sql' },
  { version: '003_email_verification', file: '003_email_verification.sql' },
  { version: '004_sessions', file: '004_sessions.sql' },
  { version: '005_trial_booking', file: '005_trial_booking.sql' },
  { version: '006_student_dashboard_profile', file: '006_student_dashboard_profile.sql' },
  { version: '007_student_avatar', file: '007_student_avatar.sql' },
  { version: '008_student_onboarding_assessment', file: '008_student_onboarding_assessment.sql' },
  { version: '009_teacher_availability_and_lessons', file: '009_teacher_availability_and_lessons.sql' },
  { version: '010_notifications', file: '010_notifications.sql' },
  { version: '011_guardians', file: '011_guardians.sql' },
  { version: '012_access_refresh_totp_audit', file: '012_access_refresh_totp_audit.sql' },
  { version: '013_lessons', file: '013_lessons.sql' },
  { version: '014_classes_and_courses', file: '014_classes_and_courses.sql' },
  { version: '015_class_meeting_links', file: '015_class_meeting_links.sql' },
  { version: '016_google_meet_automation', file: '016_google_meet_automation.sql' },
  { version: '017_google_meet_creation_mode', file: '017_google_meet_creation_mode.sql' },
  { version: '018_lesson_students_notified', file: '018_lesson_students_notified.sql' },
  { version: '019_baccalaureate_stage', file: '019_baccalaureate_stage.sql' },
  { version: '020_services_and_prices', file: '020_services_and_prices.sql' },
  { version: '021_student_services', file: '021_student_services.sql' },
  { version: '022_class_services', file: '022_class_services.sql' },
  { version: '023_student_service_source', file: '023_student_service_source.sql' },
  { version: '024_open_groups', file: '024_open_groups.sql' },
  { version: '025_credits', file: '025_credits.sql' },
  { version: '026_remove_guardians', file: '026_remove_guardians.sql' },
  { version: '027_payments', file: '027_payments.sql' },
  { version: '028_payment_proofs', file: '028_payment_proofs.sql' },
  { version: '029_join_without_credit', file: '029_join_without_credit.sql' },
  { version: '030_password_reset', file: '030_password_reset.sql' },
  { version: '031_parent_consent', file: '031_parent_consent.sql' },
  { version: '032_lesson_reminders', file: '032_lesson_reminders.sql' },
  { version: '033_homework_reminders', file: '033_homework_reminders.sql' },
  { version: '034_student_tour', file: '034_student_tour.sql' },
  { version: '035_shared_teacher_access', file: '035_shared_teacher_access.sql' },
  { version: '036_switch_to_jitsi', file: '036_switch_to_jitsi.sql' },
  { version: '037_archive_payments', file: '037_archive_payments.sql' },
  { version: '038_wafa_cash', file: '038_wafa_cash.sql' },
  { version: '039_course_unit_availability', file: '039_course_unit_availability.sql' },
  { version: '040_continuous_support', file: '040_continuous_support.sql' },
];

async function migrate() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

    for (const migration of migrations) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version = $1', [migration.version]);
        if (applied.rowCount) {
          await client.query('COMMIT');
          continue;
        }

        // The identity schema may have been created before migration tracking was added.
        if (migration.version === '001_identity') {
          const existingTables = await client.query<{ users_exists: boolean; credentials_exists: boolean }>(
            `SELECT to_regclass('public.users') IS NOT NULL AS users_exists,
                    to_regclass('public.credentials') IS NOT NULL AS credentials_exists`,
          );
          if (existingTables.rows[0]?.users_exists && existingTables.rows[0]?.credentials_exists) {
            await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [migration.version]);
            await client.query('COMMIT');
            continue;
          }
        }

        const sql = await readFile(join(__dirname, 'migrations', migration.file), 'utf8');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [migration.version]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
  } finally {
    await pool.end();
  }
}

void migrate();
