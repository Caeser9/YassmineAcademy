import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { CookieOptions, Request, Response } from 'express';

export const ACCESS_COOKIE = 'ya_access';
export const REFRESH_COOKIE = 'ya_refresh';
export const MFA_COOKIE = 'ya_mfa';
/** Refresh token of the other student account kept on this browser, for switching. */
export const OTHER_COOKIE = 'ya_other';

// The browser reaches the API through the web app's `/api` proxy, so the refresh
// and MFA cookies are scoped to the auth routes as the browser sees them.
export const AUTH_COOKIE_PATH = process.env.AUTH_COOKIE_PATH ?? '/api/v1/auth';
export const ACCESS_TOKEN_TTL_SECONDS = Number(process.env.ACCESS_TOKEN_TTL_MINUTES ?? 15) * 60;
export const MFA_CHALLENGE_TTL_SECONDS = 5 * 60;

type TokenAudience = 'ya-access' | 'ya-mfa';
export type AccessClaims = { sub: string; email: string; role: string; mfa: boolean; sid: string };
export type MfaClaims = { sub: string };

function tokenSecret() {
  const secret = process.env.AUTH_TOKEN_SECRET ?? '';
  if (secret.length < 32) throw new Error('AUTH_TOKEN_SECRET must be at least 32 characters.');
  return secret;
}

export function assertTokenConfiguration() {
  tokenSecret();
  if (!Number.isInteger(ACCESS_TOKEN_TTL_SECONDS) || ACCESS_TOKEN_TTL_SECONDS < 60 || ACCESS_TOKEN_TTL_SECONDS > 3600) {
    throw new Error('ACCESS_TOKEN_TTL_MINUTES must be an integer between 1 and 60.');
  }
}

function sign(data: string) {
  return createHmac('sha256', tokenSecret()).update(data).digest('base64url');
}

function encode(audience: TokenAudience, claims: object, ttlSeconds: number) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ ...claims, aud: audience, iat: now, exp: now + ttlSeconds })).toString('base64url');
  return `${header}.${payload}.${sign(`${header}.${payload}`)}`;
}

function decode(token: string | undefined, audience: TokenAudience): Record<string, unknown> | null {
  if (!token || token.length > 2048) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts as [string, string, string];
  const expected = Buffer.from(sign(`${header}.${payload}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const parsedHeader = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as { alg?: unknown };
    if (parsedHeader.alg !== 'HS256') return null;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (claims.aud !== audience || typeof claims.exp !== 'number' || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    if (typeof claims.sub !== 'string') return null;
    return claims;
  } catch {
    return null;
  }
}

export function signAccessToken(claims: AccessClaims) {
  return encode('ya-access', claims, ACCESS_TOKEN_TTL_SECONDS);
}

export function verifyAccessToken(token: string | undefined): AccessClaims | null {
  const claims = decode(token, 'ya-access');
  if (!claims || typeof claims.email !== 'string' || typeof claims.role !== 'string' || typeof claims.mfa !== 'boolean' || typeof claims.sid !== 'string') return null;
  return { sub: claims.sub as string, email: claims.email, role: claims.role, mfa: claims.mfa, sid: claims.sid };
}

export function signMfaChallenge(userId: string) {
  return encode('ya-mfa', { sub: userId }, MFA_CHALLENGE_TTL_SECONDS);
}

export function verifyMfaChallenge(token: string | undefined): MfaClaims | null {
  const claims = decode(token, 'ya-mfa');
  return claims ? { sub: claims.sub as string } : null;
}

export function newOpaqueToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: sha256(token) };
}

export function sha256(value: string) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function readCookie(request: Request, name: string) {
  const cookie = request.headers.cookie;
  if (!cookie) return undefined;
  const encodedValue = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
  if (!encodedValue) return undefined;
  try { return decodeURIComponent(encodedValue); } catch { return undefined; }
}

function baseCookie(path: string): CookieOptions {
  return { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path };
}

export function setAuthCookies(response: Response, tokens: { access: string; refresh: string; refreshExpiresAt: Date }) {
  response.cookie(ACCESS_COOKIE, tokens.access, { ...baseCookie('/'), maxAge: ACCESS_TOKEN_TTL_SECONDS * 1000 });
  response.cookie(REFRESH_COOKIE, tokens.refresh, { ...baseCookie(AUTH_COOKIE_PATH), maxAge: Math.max(0, tokens.refreshExpiresAt.getTime() - Date.now()) });
  response.clearCookie(MFA_COOKIE, baseCookie(AUTH_COOKIE_PATH));
}

export function setMfaCookie(response: Response, token: string) {
  response.cookie(MFA_COOKIE, token, { ...baseCookie(AUTH_COOKIE_PATH), maxAge: MFA_CHALLENGE_TTL_SECONDS * 1000 });
}

export function setOtherCookie(response: Response, token: string, expiresAt: Date) {
  response.cookie(OTHER_COOKIE, token, { ...baseCookie(AUTH_COOKIE_PATH), maxAge: Math.max(0, expiresAt.getTime() - Date.now()) });
}

export function clearOtherCookie(response: Response) {
  response.clearCookie(OTHER_COOKIE, baseCookie(AUTH_COOKIE_PATH));
}

export function clearAuthCookies(response: Response) {
  response.clearCookie(ACCESS_COOKIE, baseCookie('/'));
  response.clearCookie(REFRESH_COOKIE, baseCookie(AUTH_COOKIE_PATH));
  response.clearCookie(MFA_COOKIE, baseCookie(AUTH_COOKIE_PATH));
  clearOtherCookie(response);
}
