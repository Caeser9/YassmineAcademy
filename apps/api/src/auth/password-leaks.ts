import { createHash } from 'node:crypto';

const ATTEMPTS = 3;

/**
 * True when the password is in a known data leak. Only the first 5 characters of its hash leave
 * the server. A short network failure is retried; `onFailure` gets the reason of each one.
 * Throws when the service never answers.
 */
export async function isLeakedPassword(password: string, onFailure: (reason: string) => void = () => undefined): Promise<boolean> {
  const sha1 = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  const url = `${process.env.PASSWORD_RANGE_URL?.trim() || 'https://api.pwnedpasswords.com/range'}/${sha1.slice(0, 5)}`;
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'Add-Padding': 'true', 'User-Agent': 'YassmineAcademy' },
        signal: AbortSignal.timeout(Number(process.env.HIBP_TIMEOUT_MS ?? 2500)),
      });
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      return (await response.text()).split(/\r?\n/).some((line) => line.split(':', 1)[0]?.toUpperCase() === sha1.slice(5));
    } catch (error) {
      const { name, message, cause } = error as Error & { cause?: { code?: string } };
      onFailure(cause?.code ?? (message.startsWith('HTTP_') ? message : name));
      if (attempt === ATTEMPTS) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
  }
}
