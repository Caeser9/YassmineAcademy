import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { TeacherAvailabilityInput, TeacherAvailabilityResponse, TeacherUnavailabilityInput } from '@yassmine/shared';
import { Database } from '../db/database';

type Profile = { id: string; time_zone: string; trial_duration_minutes: number };

@Injectable()
export class TeacherScheduleService {
  constructor(@Inject(Database) private readonly db: Database) {}

  private async profile(teacherUserId: string): Promise<Profile> {
    const result = await this.db.pool.query<Profile>('SELECT id, time_zone, trial_duration_minutes FROM teacher_profiles WHERE id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1)', [teacherUserId]);
    const profile = result.rows[0];
    if (!profile) throw new NotFoundException({ error: { code: 'TEACHER_PROFILE_MISSING', message: 'The teacher profile has not been activated.' } });
    return profile;
  }

  async get(teacherUserId: string): Promise<TeacherAvailabilityResponse> {
    const profile = await this.profile(teacherUserId);
    const [rules, unavailabilities] = await Promise.all([
      this.db.pool.query<{ id: string; weekday: number; starts_at: string; ends_at: string }>('SELECT id, weekday, starts_at::text, ends_at::text FROM teacher_availability_rules WHERE teacher_id = $1 ORDER BY weekday, starts_at', [profile.id]),
      this.db.pool.query<{ id: string; starts_at: Date; ends_at: Date; reason: string | null }>('SELECT id, starts_at, ends_at, reason FROM teacher_unavailabilities WHERE teacher_id = $1 AND ends_at > now() ORDER BY starts_at', [profile.id]),
    ]);
    return {
      timeZone: profile.time_zone,
      durationMinutes: profile.trial_duration_minutes,
      rules: rules.rows.map((rule) => ({ id: rule.id, weekday: rule.weekday, startsAt: rule.starts_at.slice(0, 5), endsAt: rule.ends_at.slice(0, 5) })),
      unavailabilities: unavailabilities.rows.map((item) => ({ id: item.id, startsAt: item.starts_at.toISOString(), endsAt: item.ends_at.toISOString(), reason: item.reason })),
    };
  }

  async replace(teacherUserId: string, input: TeacherAvailabilityInput): Promise<TeacherAvailabilityResponse> {
    await this.db.transaction(async (client) => {
      const profile = await client.query<Profile>('SELECT id, time_zone, trial_duration_minutes FROM teacher_profiles WHERE id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1) FOR UPDATE', [teacherUserId]);
      const teacher = profile.rows[0];
      if (!teacher) throw new NotFoundException({ error: { code: 'TEACHER_PROFILE_MISSING', message: 'The teacher profile has not been activated.' } });
      await client.query('UPDATE teacher_profiles SET time_zone = $1, updated_at = now() WHERE id = $2', [input.timeZone, teacher.id]);
      await client.query('DELETE FROM teacher_availability_rules WHERE teacher_id = $1', [teacher.id]);
      for (const rule of input.rules) {
        await client.query('INSERT INTO teacher_availability_rules (teacher_id, weekday, starts_at, ends_at) VALUES ($1, $2, $3::time, $4::time)', [teacher.id, rule.weekday, rule.startsAt, rule.endsAt]);
      }
    });
    return this.get(teacherUserId);
  }

  async addUnavailability(teacherUserId: string, input: TeacherUnavailabilityInput): Promise<TeacherAvailabilityResponse> {
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    if (startsAt <= new Date()) throw new ConflictException({ error: { code: 'UNAVAILABILITY_IN_PAST', message: 'Choose a future period.' } });
    await this.db.transaction(async (client) => {
      const profile = await client.query<Profile>('SELECT id, time_zone, trial_duration_minutes FROM teacher_profiles WHERE id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1) FOR UPDATE', [teacherUserId]);
      const teacher = profile.rows[0];
      if (!teacher) throw new NotFoundException({ error: { code: 'TEACHER_PROFILE_MISSING', message: 'The teacher profile has not been activated.' } });
      const booked = await client.query<{ id: string }>(
        `SELECT id FROM lessons WHERE teacher_id = $1 AND status <> 'cancelled'
         AND starts_at < $3 AND ends_at > $2 LIMIT 1 FOR UPDATE`,
        [teacher.id, startsAt, endsAt],
      );
      if (booked.rowCount) throw new ConflictException({ error: { code: 'BOOKED_SLOT_LOCKED', message: 'This period contains a booked lesson. Cancel or reschedule the lesson first.' } });
      await client.query('INSERT INTO teacher_unavailabilities (teacher_id, starts_at, ends_at, reason) VALUES ($1, $2, $3, $4)', [teacher.id, startsAt, endsAt, input.reason || null]);
    });
    return this.get(teacherUserId);
  }

  async removeUnavailability(teacherUserId: string, id: string): Promise<TeacherAvailabilityResponse> {
    const profile = await this.profile(teacherUserId);
    await this.db.pool.query('DELETE FROM teacher_unavailabilities WHERE id = $1 AND teacher_id = $2', [id, profile.id]);
    return this.get(teacherUserId);
  }
}
