'use client';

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

export function refreshSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  const pending = lockedRotate().catch(() => false).finally(() => { refreshInFlight = null; });
  refreshInFlight = pending;
  return pending;
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const options: RequestInit = { credentials: 'include', ...init };
  const response = await fetch(input, options);
  if (response.status !== 401 || noRetryPaths.some((path) => input.includes(path))) return response;
  // A FormData or JSON string body can be sent again; streams are not used by the app.
  if (!(await refreshSession())) return response;
  return fetch(input, options);
}
