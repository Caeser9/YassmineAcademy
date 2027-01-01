'use client';

import { currentLang, t, translateFields } from './i18n';

/**
 * `fetch` for the API. Access tokens live 15 minutes; when a call answers 401 this
 * rotates the refresh cookie once and retries. Concurrent refreshes are serialized
 * across tabs (Web Locks) because a refresh token reused twice revokes the session.
 */
const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? '/api';
const noRetryPaths = ['/v1/auth/login', '/v1/auth/refresh', '/v1/auth/logout', '/v1/auth/signup', '/v1/auth/verify-email', '/v1/auth/password-reset'];

let refreshInFlight: Promise<boolean> | null = null;

async function rotate(): Promise<boolean> {
  const response = await fetch(`${apiBaseUrl}/v1/auth/refresh`, { method: 'POST', credentials: 'include' });
  return response.ok;
}

async function lockedRotate(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.locks) return rotate();
  let ok = false;
  await navigator.locks.request('ya-auth-refresh', async () => { ok = await rotate(); });
  return ok;
}

/**
 * For the calls that move the refresh cookie from one account to another: holds the refresh
 * lock, so that no tab renews a session while it is being moved.
 */
export async function withAuthLock<T>(task: () => Promise<T>): Promise<T> {
  if (typeof navigator === 'undefined' || !navigator.locks) return task();
  let result!: T;
  await navigator.locks.request('ya-auth-refresh', async () => { result = await task(); });
  return result;
}

export function refreshSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  const pending = lockedRotate().catch(() => false).finally(() => { refreshInFlight = null; });
  refreshInFlight = pending;
  return pending;
}

type Messages = { message?: unknown; error?: { message?: string; fields?: Record<string, string[]> } };

/** The API answers in English: its messages are shown in the language of the site. */
async function localized(response: Response, method = 'GET'): Promise<Response> {
  if (currentLang() === 'en' || (response.ok && method === 'GET') || !response.headers.get('content-type')?.includes('application/json')) return response;
  const body = await response.clone().json().catch(() => null) as Messages | null;
  if (!body || typeof body !== 'object' || (typeof body.message !== 'string' && !body.error?.message)) return response;
  if (typeof body.message === 'string') body.message = t(body.message);
  if (body.error?.message) body.error = { ...body.error, message: t(body.error.message), ...(body.error.fields ? { fields: translateFields(body.error.fields) } : {}) };
  return new Response(JSON.stringify(body), { status: response.status, statusText: response.statusText, headers: response.headers });
}

/** `fetch` for the pages without a session: signing in, signing up, passwords. */
export async function publicFetch(input: string, init: RequestInit = {}): Promise<Response> {
  return localized(await fetch(input, init), init.method);
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const options: RequestInit = { credentials: 'include', ...init };
  const response = await fetch(input, options);
  if (response.status !== 401 || noRetryPaths.some((path) => input.includes(path))) return localized(response, init.method);
  // A FormData or JSON string body can be sent again; streams are not used by the app.
  if (!(await refreshSession())) return localized(response, init.method);
  return localized(await fetch(input, options), init.method);
}
