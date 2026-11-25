import { ConflictException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { getLessonMeetUrl, type AvailabilityResponse, type CancelTrialBookingResponse, type TrialBookingInput, type TrialBookingResponse } from '@yassmine/shared';
import { Database } from '../db/database';
import { EmailService } from '../auth/email.service';

type TeacherProfile = {
  id: string;
  time_zone: string;
  trial_duration_minutes: number;
  booking_lead_hours: number;
  cancellation_notice_hours: number;
};

type AvailabilityRule = { weekday: number; starts_at: string; ends_at: string };

const weekdayIndex: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function partsFor(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { year: Number(value('year')), month: Number(value('month')), day: Number(value('day')), hour: Number(value('hour')), minute: Number(value('minute')), weekday: weekdayIndex[value('weekday')]! };
}

function offsetMilliseconds(date: Date, timeZone: string) {
  const label = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(date).find((part) => part.type === 'timeZoneName')?.value;
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(label ?? '');
  if (!match) return 0;
  const offset = (Number(match[2]) * 60 + Number(match[3])) * 60 * 1000;
  return match[1] === '+' ? offset : -offset;
}

function zonedDate(year: number, month: number, day: number, hour: number, minute: number, timeZone: string) {
  const localTimestamp = Date.UTC(year, month - 1, day, hour, minute);
  let result = new Date(localTimestamp - offsetMilliseconds(new Date(localTimestamp), timeZone));
  result = new Date(localTimestamp - offsetMilliseconds(result, timeZone));
  return result;
}

function addCivilDays(year: number, month: number, day: number, days: number) {
  const value = new Date(Date.UTC(year, month - 1, day + days));
  return { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1, day: value.getUTCDate(), weekday: value.getUTCDay() };
}

function timeParts(value: string) {
  const [hour, minute] = value.slice(0, 5).split(':').map(Number);
  return { hour: hour!, minute: minute! };
}

@Injectable()
export class BookingService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(EmailService) private readonly email: EmailService,
  ) {}

  private async teacher() {
    const result = await this.db.pool.query<TeacherProfile>(
      `SELECT id, time_zone, trial_duration_minutes, booking_lead_hours, cancellation_notice_hours
       FROM teacher_profiles WHERE is_default = TRUE`,
    );
    const teacher = result.rows[0];
    if (!teacher) throw new ServiceUnavailableException({ error: { code: 'BOOKING_UNAVAILABLE', message: 'Booking is temporarily unavailable.' } });
    return teacher;
  }

  private async rules(teacherId: string) {
    const result = await this.db.pool.query<AvailabilityRule>(
      'SELECT weekday, starts_at::text, ends_at::text FROM teacher_availability_rules WHERE teacher_id = $1 ORDER BY weekday, starts_at',
      [teacherId],
    );
    return result.rows;
  }

  private slotsFor(teacher: TeacherProfile, rules: AvailabilityRule[], days: number) {
    const current = partsFor(new Date(), teacher.time_zone);
    const slots: { startsAt: string; endsAt: string }[] = [];
    for (let index = 0; index < days; index += 1) {
      const civil = addCivilDays(current.year, current.month, current.day, index);
      for (const rule of rules.filter((item) => item.weekday === civil.weekday)) {
        const start = timeParts(rule.starts_at);
        const end = timeParts(rule.ends_at);
        for (let minutes = start.hour * 60 + start.minute; minutes + teacher.trial_duration_minutes <= end.hour * 60 + end.minute; minutes += teacher.trial_duration_minutes) {
          const startsAt = zonedDate(civil.year, civil.month, civil.day, Math.floor(minutes / 60), minutes % 60, teacher.time_zone);
          const endsAt = new Date(startsAt.getTime() + teacher.trial_duration_minutes * 60 * 1000);
          if (startsAt.getTime() >= Date.now() + teacher.booking_lead_hours * 60 * 60 * 1000) slots.push({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() });
        }
      }
    }
    return slots;
  }

  async availability(days: number): Promise<AvailabilityResponse> {
    const teacher = await this.teacher();
    const rules = await this.rules(teacher.id);
    const slots = this.slotsFor(teacher, rules, days);
    if (!slots.length) return { timeZone: teacher.time_zone, durationMinutes: teacher.trial_duration_minutes, slots: [] };
    const booked = await this.db.pool.query<{ starts_at: Date }>(
      `SELECT starts_at FROM lessons
       WHERE teacher_id = $1 AND status <> 'cancelled' AND starts_at >= $2 AND starts_at < $3`,
      [teacher.id, slots[0]!.startsAt, slots.at(-1)!.endsAt],
    );
    const occupied = new Set(booked.rows.map((booking) => booking.starts_at.toISOString()));
    const unavailable = await this.db.pool.query<{ starts_at: Date; ends_at: Date }>(
      `SELECT starts_at, ends_at FROM teacher_unavailabilities
       WHERE teacher_id = $1 AND starts_at < $3 AND ends_at > $2`,
      [teacher.id, slots[0]!.startsAt, slots.at(-1)!.endsAt],
    );
    return {
      timeZone: teacher.time_zone,
      durationMinutes: teacher.trial_duration_minutes,
      slots: slots.filter((slot) => !occupied.has(slot.startsAt) && !unavailable.rows.some((period) => new Date(slot.startsAt) < period.ends_at && new Date(slot.endsAt) > period.starts_at)),
    };
  }

  private newCancellationToken() {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: createHash('sha256').update(token, 'utf8').digest('hex') };
  }

  async createTrialBooking(input: TrialBookingInput, studentId?: string): Promise<TrialBookingResponse> {
    if (!this.email.isConfigured) {
      throw new ServiceUnavailableException({ error: { code: 'EMAIL_DELIVERY_UNAVAILABLE', message: 'Booking is temporarily unavailable. Please try again later.' } });
    }
    const teacher = await this.teacher();
    const rules = await this.rules(teacher.id);
    const startsAt = new Date(input.startsAt);
    if (Number.isNaN(startsAt.getTime()) || startsAt.getTime() < Date.now() + teacher.booking_lead_hours * 60 * 60 * 1000) {
      throw new ConflictException({ error: { code: 'SLOT_UNAVAILABLE', message: 'This time is no longer available.' } });
    }
    const civil = partsFor(startsAt, teacher.time_zone);
    const matchingRule = rules.find((rule) => rule.weekday === civil.weekday && (() => {
      const start = timeParts(rule.starts_at); const end = timeParts(rule.ends_at);
      const selectedMinutes = civil.hour * 60 + civil.minute;
      return selectedMinutes >= start.hour * 60 + start.minute && selectedMinutes + teacher.trial_duration_minutes <= end.hour * 60 + end.minute && (selectedMinutes - (start.hour * 60 + start.minute)) % teacher.trial_duration_minutes === 0;
    })());
    const expected = matchingRule ? zonedDate(civil.year, civil.month, civil.day, civil.hour, civil.minute, teacher.time_zone) : undefined;
    if (!expected || expected.getTime() !== startsAt.getTime()) {
      throw new ConflictException({ error: { code: 'SLOT_UNAVAILABLE', message: 'This time is no longer available.' } });
    }

    const endsAt = new Date(startsAt.getTime() + teacher.trial_duration_minutes * 60 * 1000);
    const unavailable = await this.db.pool.query<{ id: string }>(
      'SELECT id FROM teacher_unavailabilities WHERE teacher_id = $1 AND starts_at < $3 AND ends_at > $2 LIMIT 1',
      [teacher.id, startsAt, endsAt],
    );
    if (unavailable.rowCount) throw new ConflictException({ error: { code: 'SLOT_UNAVAILABLE', message: 'This time is no longer available.' } });
    const cancellation = this.newCancellationToken();
    try {
      const bookingId = await this.db.transaction(async (client) => {
        const result = await client.query<{ id: string }>(
          `INSERT INTO lessons (teacher_id, student_id, kind, starts_at, ends_at)
           VALUES ($1, $2, 'trial', $3, $4) RETURNING id`,
          [teacher.id, studentId ?? null, startsAt, endsAt],
        );
        const id = result.rows[0]!.id;
        await client.query(
          `INSERT INTO trial_details (lesson_id, full_name, email, level, goal, cancellation_token_hash)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, input.fullName, input.email, input.level, input.goal, cancellation.hash],
        );
        await client.query('UPDATE lessons SET video_url = $1 WHERE id = $2', [getLessonMeetUrl(id), id]);
        return id;
      });

      try {
        await this.email.sendTrialBookingConfirmation(input.email, startsAt, teacher.time_zone, cancellation.token, teacher.cancellation_notice_hours);
      } catch (error) {
        await this.db.pool.query("UPDATE lessons SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'system' WHERE id = $1", [bookingId]);
        throw error;
      }
      return { bookingId, startsAt: startsAt.toISOString(), message: 'Your trial lesson is confirmed. Check your inbox for the details.' };
    } catch (error: unknown) {
      if ((error as { code?: string }).code === '23P01') {
        throw new ConflictException({ error: { code: 'SLOT_UNAVAILABLE', message: 'This time was just booked. Please choose another slot.' } });
      }
      throw error;
    }
  }

  async cancelTrialBooking(token: string): Promise<CancelTrialBookingResponse> {
    const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
    return this.db.transaction(async (client) => {
      const result = await client.query<{ id: string; starts_at: Date; cancellation_notice_hours: number }>(
        `SELECT lessons.id, lessons.starts_at, teacher_profiles.cancellation_notice_hours
         FROM lessons
         JOIN trial_details ON trial_details.lesson_id = lessons.id
         JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id
         WHERE trial_details.cancellation_token_hash = $1 AND lessons.status = 'scheduled'
         FOR UPDATE OF lessons`,
        [tokenHash],
      );
      const booking = result.rows[0];
      if (!booking) return { cancelled: false, message: 'This cancellation link is invalid or has already been used.' };
      if (booking.starts_at.getTime() < Date.now() + booking.cancellation_notice_hours * 60 * 60 * 1000) {
        return { cancelled: false, message: `This lesson can no longer be cancelled online within ${booking.cancellation_notice_hours} hours of its start.` };
      }
      await client.query("UPDATE lessons SET status = 'cancelled', cancelled_at = now(), cancelled_by = 'student' WHERE id = $1", [booking.id]);
      return { cancelled: true, message: 'Your trial lesson has been cancelled. This time is now available again.' };
    });
  }
}
