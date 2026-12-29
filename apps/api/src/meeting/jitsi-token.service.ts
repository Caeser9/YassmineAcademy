import { createHmac } from 'node:crypto';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

/** Signs short-lived, room-scoped moderator tokens. The signing key never leaves the API. */
@Injectable()
export class JitsiTokenService {
  get jwtEnabled(): boolean {
    return process.env.JITSI_JWT_ENABLED === 'true';
  }

  moderatorUrl(roomUrl: string, displayName: string, expiresAt: Date): string {
    return this.jwtEnabled ? this.createModeratorUrl(roomUrl, displayName, expiresAt) : this.withDisplayName(roomUrl, displayName);
  }

  withDisplayName(roomUrl: string, displayName: string): string {
    const url = new URL(roomUrl);
    const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
    hash.set('userInfo.displayName', JSON.stringify(displayName.slice(0, 120)));
    url.hash = hash.toString();
    return url.toString();
  }

  createModeratorUrl(roomUrl: string, displayName: string, expiresAt: Date): string {
    const appId = process.env.JITSI_JWT_APP_ID?.trim();
    const secret = process.env.JITSI_JWT_APP_SECRET?.trim();
    if (!appId || !secret) {
      throw new ServiceUnavailableException({ error: { code: 'JITSI_TOKEN_NOT_CONFIGURED', message: 'Jitsi moderator access is not configured.' } });
    }

    const meeting = new URL(roomUrl);
    const room = meeting.pathname.replace(/^\/+|\/+$/g, '');
    if (meeting.protocol !== 'https:' || !room || room.includes('/')) {
      throw new ServiceUnavailableException({ error: { code: 'JITSI_ROOM_INVALID', message: 'The Jitsi room URL is invalid.' } });
    }

    const now = Math.floor(Date.now() / 1000);
    const payload = {
      iss: appId,
      aud: appId,
      sub: meeting.host,
      room,
      iat: now,
      nbf: now - 5,
      exp: Math.max(now + 60, Math.floor(expiresAt.getTime() / 1000) + 60),
      context: { user: { name: displayName.slice(0, 120), moderator: true } },
    };
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}`;
    const token = `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;
    meeting.searchParams.set('jwt', token);
    return meeting.toString();
  }
}
