import { BadRequestException, Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { LESSON_JOIN_LEAD_MINUTES, type GoogleConnectionStatus, type GoogleMeetCreationMode } from '@yassmine/shared';
import { Database } from '../db/database';
import { decryptSecret, encryptSecret } from '../auth/totp';
import { signGoogleState, verifyGoogleState } from '../auth/tokens';

/**
 * Creates a real Google Meet for each session, from the teacher's own Google account:
 * a Google Calendar event with a Meet conference (Calendar API, scope calendar.events),
 * created automatically 5 minutes before the session starts ("automatic" mode), or only when the
 * teacher clicks "Start lesson" ("manual" mode).
 *
 * Endpoints can be overridden (GOOGLE_*_URL) so the end-to-end test can use a fake Google.
 */
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events'];
const config = () => ({
  clientId: process.env.GOOGLE_CLIENT_ID?.trim() ?? '',
  clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() ?? '',
  redirectUri: process.env.GOOGLE_REDIRECT_URI?.trim() ?? '',
  authUrl: process.env.GOOGLE_AUTH_URL?.trim() || 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: process.env.GOOGLE_TOKEN_URL?.trim() || 'https://oauth2.googleapis.com/token',
  revokeUrl: process.env.GOOGLE_REVOKE_URL?.trim() || 'https://oauth2.googleapis.com/revoke',
  calendarApi: process.env.GOOGLE_CALENDAR_API?.trim() || 'https://www.googleapis.com/calendar/v3',
});

type LessonForLink = {
  id: string; teacher_id: string; starts_at: Date; ends_at: Date; status: string; video_url: string | null;
  class_meeting_url: string | null; class_name: string | null; time_zone: string; refresh_token_ciphertext: string | null;
  creation_mode: GoogleMeetCreationMode | null;
};

function errorText(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

@Injectable()
export class GoogleMeetService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GoogleMeetService.name);
  private ticker: NodeJS.Timeout | undefined;
  private ticking = false;

  constructor(@Inject(Database) private readonly db: Database) {}

  get isConfigured() {
    const settings = config();
    return Boolean(settings.clientId && settings.clientSecret && settings.redirectUri);
  }

  // ---------- background job: prepare links 5 minutes before each session ----------

  onModuleInit() {
    if (!this.isConfigured) return;
    const every = Number(process.env.GOOGLE_MEET_TICK_MS ?? 30_000);
    this.ticker = setInterval(() => void this.prepareDueLinks(), Math.max(1_000, every));
  }

  onModuleDestroy() {
    if (this.ticker) clearInterval(this.ticker);
  }

  /** Creates the Meet of every session whose join window is open and that has no link yet. */
  async prepareDueLinks() {
    if (this.ticking || !this.isConfigured) return;
    this.ticking = true;
    try {
      const due = await this.db.pool.query<{ id: string }>(
        `SELECT lessons.id FROM lessons
         JOIN google_connections ON google_connections.teacher_id = lessons.teacher_id
         LEFT JOIN classes ON classes.id = lessons.class_id
         WHERE google_connections.creation_mode = 'automatic'
           AND lessons.status = 'scheduled' AND lessons.video_url IS NULL AND classes.meeting_url IS NULL
           AND lessons.starts_at <= now() + ($1::int * interval '1 minute') AND lessons.ends_at > now()
         ORDER BY lessons.starts_at LIMIT 20`,
        [LESSON_JOIN_LEAD_MINUTES],
      );
      for (const lesson of due.rows) await this.ensureLessonLink(lesson.id);
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'google_meet_tick_failed', error: errorText(error) }));
    } finally {
      this.ticking = false;
    }
  }

  /**
   * Makes sure the lesson has a Meet link once its join window is open. Returns the link, or
   * null when it cannot be created (no Google connection, a fixed link is used, too early, error,
   * or manual mode and the request does not come from the teacher starting the lesson).
   * The lesson row stays locked during the call so two requests never create two meetings.
   */
  async ensureLessonLink(lessonId: string, by: 'platform' | 'teacher' = 'platform'): Promise<string | null> {
    if (!this.isConfigured) return null;
    return this.db.transaction(async (client) => {
      const row = (await client.query<LessonForLink>(
        `SELECT lessons.id, lessons.teacher_id, lessons.starts_at, lessons.ends_at, lessons.status::text AS status, lessons.video_url,
                classes.meeting_url AS class_meeting_url, classes.name AS class_name, teacher_profiles.time_zone,
                google_connections.refresh_token_ciphertext, google_connections.creation_mode
         FROM lessons
         JOIN teacher_profiles ON teacher_profiles.id = lessons.teacher_id
         LEFT JOIN classes ON classes.id = lessons.class_id
         LEFT JOIN google_connections ON google_connections.teacher_id = lessons.teacher_id
         WHERE lessons.id = $1
         FOR UPDATE OF lessons`,
        [lessonId],
      )).rows[0];
      if (!row) return null;
      if (row.video_url) return row.video_url;
      if (row.class_meeting_url || !row.refresh_token_ciphertext || row.status !== 'scheduled') return null;
      if (row.creation_mode === 'manual' && by !== 'teacher') return null;
      const opensAt = row.starts_at.getTime() - LESSON_JOIN_LEAD_MINUTES * 60_000;
      if (Date.now() < opensAt || Date.now() >= row.ends_at.getTime()) return null;

      try {
        const accessToken = await this.accessToken(decryptSecret(row.refresh_token_ciphertext));
        const event = await this.createMeetEvent(accessToken, row);
        await client.query('UPDATE lessons SET video_url = $2, google_event_id = $3 WHERE id = $1', [row.id, event.meetUrl, event.eventId]);
        await client.query('UPDATE google_connections SET last_error = NULL, last_error_at = NULL WHERE teacher_id = $1', [row.teacher_id]);
        return event.meetUrl;
      } catch (error) {
        this.logger.error(JSON.stringify({ event: 'google_meet_create_failed', lessonId: row.id, error: errorText(error) }));
        await client.query('UPDATE google_connections SET last_error = $2, last_error_at = now() WHERE teacher_id = $1', [row.teacher_id, errorText(error)]);
        return null;
      }
    });
  }

  private async accessToken(refreshToken: string) {
    const settings = config();
    const response = await fetch(settings.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: settings.clientId, client_secret: settings.clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
      signal: AbortSignal.timeout(10_000),
    });
    const payload = await response.json().catch(() => null) as { access_token?: string; error?: string } | null;
    if (!response.ok || !payload?.access_token) {
      throw new Error(payload?.error === 'invalid_grant'
        ? 'Google access was revoked or expired. Reconnect the Google account.'
        : `Google token refresh failed (${response.status}).`);
    }
    return payload.access_token;
  }

  /** Creates a private Calendar event (no guests) with a Google Meet, and returns its link. */
  private async createMeetEvent(accessToken: string, lesson: LessonForLink) {
    const settings = config();
    const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };
    const response = await fetch(`${settings.calendarApi}/calendars/primary/events?conferenceDataVersion=1`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        summary: `${lesson.class_name ?? 'Lesson'} — Yassmine Academy`,
        description: 'Created automatically by Yassmine Academy. Students join from their dashboard.',
        start: { dateTime: lesson.starts_at.toISOString(), timeZone: lesson.time_zone },
        end: { dateTime: lesson.ends_at.toISOString(), timeZone: lesson.time_zone },
        visibility: 'private',
        // The lesson id makes the request idempotent on Google's side.
        conferenceData: { createRequest: { requestId: lesson.id, conferenceSolutionKey: { type: 'hangoutsMeet' } } },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    let event = await response.json().catch(() => null) as { id?: string; hangoutLink?: string; conferenceData?: { createRequest?: { status?: { statusCode?: string } }; entryPoints?: { entryPointType?: string; uri?: string }[] } } | null;
    if (!response.ok || !event?.id) throw new Error(`Google Calendar refused the event (${response.status}).`);
    // Conference creation can be asynchronous: read the event again a few times.
    for (let attempt = 0; attempt < 4 && !this.meetUrl(event); attempt += 1) {
      if (event?.conferenceData?.createRequest?.status?.statusCode === 'failure') break;
      await new Promise((done) => setTimeout(done, 750));
      const again: Response = await fetch(`${settings.calendarApi}/calendars/primary/events/${encodeURIComponent(event!.id!)}`, { headers, signal: AbortSignal.timeout(10_000) });
      if (again.ok) event = await again.json() as typeof event;
    }
    const meetUrl = this.meetUrl(event);
    if (!meetUrl) throw new Error('Google did not attach a Meet link to the event.');
    return { eventId: event!.id!, meetUrl };
  }

  private meetUrl(event: { hangoutLink?: string; conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] } } | null) {
    const uri = event?.hangoutLink ?? event?.conferenceData?.entryPoints?.find((entry) => entry.entryPointType === 'video')?.uri;
    return uri?.startsWith('https://') ? uri : null;
  }

  // ---------- connecting the teacher's Google account ----------

  private async teacherProfileId(teacherUserId: string) {
    const result = await this.db.pool.query<{ id: string }>('SELECT id FROM teacher_profiles WHERE id = (SELECT teacher_access.teacher_id FROM teacher_access WHERE teacher_access.user_id = $1)', [teacherUserId]);
    return result.rows[0]?.id ?? null;
  }

  /** The creation mode of a teacher (by teacher profile id), or null without a Google connection. */
  async creationMode(teacherProfileId: string): Promise<GoogleMeetCreationMode | null> {
    const result = await this.db.pool.query<{ creation_mode: GoogleMeetCreationMode }>('SELECT creation_mode FROM google_connections WHERE teacher_id = $1', [teacherProfileId]);
    return result.rows[0]?.creation_mode ?? null;
  }

  async setCreationMode(teacherUserId: string, mode: GoogleMeetCreationMode) {
    const profileId = await this.teacherProfileId(teacherUserId);
    const updated = profileId ? await this.db.pool.query('UPDATE google_connections SET creation_mode = $2 WHERE teacher_id = $1', [profileId, mode]) : null;
    if (!updated?.rowCount) throw new BadRequestException({ error: { code: 'GOOGLE_NOT_CONNECTED', message: 'Connect your Google account first.' } });
  }

  async status(teacherUserId: string): Promise<GoogleConnectionStatus> {
    const profileId = await this.teacherProfileId(teacherUserId);
    const row = profileId ? (await this.db.pool.query<{ google_email: string | null; connected_at: Date; last_error: string | null; last_error_at: Date | null; creation_mode: GoogleMeetCreationMode }>(
      'SELECT google_email, connected_at, last_error, last_error_at, creation_mode FROM google_connections WHERE teacher_id = $1', [profileId],
    )).rows[0] : undefined;
    return {
      creationMode: row?.creation_mode ?? 'automatic',
      configured: this.isConfigured,
      connected: Boolean(row),
      email: row?.google_email ?? null,
      connectedAt: row?.connected_at.toISOString() ?? null,
      lastError: row?.last_error ?? null,
      lastErrorAt: row?.last_error_at?.toISOString() ?? null,
    };
  }

  connectUrl(teacherUserId: string) {
    if (!this.isConfigured) throw new ServiceUnavailableException({ error: { code: 'GOOGLE_NOT_CONFIGURED', message: 'Google sign-in is not configured on the server yet.' } });
    const settings = config();
    const url = new URL(settings.authUrl);
    url.search = new URLSearchParams({
      client_id: settings.clientId,
      redirect_uri: settings.redirectUri,
      response_type: 'code',
      scope: SCOPES.join(' '),
      access_type: 'offline',
      // Always ask again so Google returns a refresh token, even on a reconnection.
      prompt: 'consent',
      include_granted_scopes: 'true',
      state: signGoogleState(teacherUserId),
    }).toString();
    return url.toString();
  }

  async completeConnection(teacherUserId: string, code: string | undefined, state: string | undefined) {
    if (!code || verifyGoogleState(state) !== teacherUserId) {
      throw new BadRequestException({ error: { code: 'GOOGLE_STATE_INVALID', message: 'This Google sign-in link is invalid or has expired. Try again.' } });
    }
    const profileId = await this.teacherProfileId(teacherUserId);
    if (!profileId) throw new BadRequestException({ error: { code: 'TEACHER_PROFILE_MISSING', message: 'The teacher profile has not been activated.' } });
    const settings = config();
    const response = await fetch(settings.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: settings.clientId, client_secret: settings.clientSecret, redirect_uri: settings.redirectUri, grant_type: 'authorization_code' }),
      signal: AbortSignal.timeout(10_000),
    });
    const payload = await response.json().catch(() => null) as { refresh_token?: string; scope?: string; id_token?: string } | null;
    if (!response.ok || !payload?.refresh_token) {
      throw new BadRequestException({ error: { code: 'GOOGLE_CONNECTION_FAILED', message: 'Google did not grant access. Try again and accept the calendar permission.' } });
    }
    if (!payload.scope?.includes('calendar.events')) {
      throw new BadRequestException({ error: { code: 'GOOGLE_SCOPE_MISSING', message: 'Calendar access is needed to create Google Meet links. Try again and tick the calendar permission.' } });
    }
    // The id_token comes straight from Google's token endpoint over TLS: its email is only used for display.
    let email: string | null = null;
    try { email = (JSON.parse(Buffer.from(payload.id_token?.split('.')[1] ?? '', 'base64url').toString('utf8')) as { email?: string }).email ?? null; } catch { email = null; }
    await this.db.pool.query(
      `INSERT INTO google_connections (teacher_id, google_email, refresh_token_ciphertext, scope)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (teacher_id) DO UPDATE SET google_email = EXCLUDED.google_email, refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext,
         scope = EXCLUDED.scope, connected_at = now(), last_error = NULL, last_error_at = NULL`,
      [profileId, email, encryptSecret(payload.refresh_token), payload.scope],
    );
  }

  async disconnect(teacherUserId: string) {
    const profileId = await this.teacherProfileId(teacherUserId);
    if (!profileId) return;
    const row = (await this.db.pool.query<{ refresh_token_ciphertext: string }>('DELETE FROM google_connections WHERE teacher_id = $1 RETURNING refresh_token_ciphertext', [profileId])).rows[0];
    if (row) {
      // Best effort: also revoke the access at Google.
      await fetch(config().revokeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: decryptSecret(row.refresh_token_ciphertext) }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined);
    }
  }
}
