import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

/**
 * Proofs of payment can show bank details: they live outside the public `/uploads` directory
 * and are only streamed by the API to the student who sent them and to the teacher.
 */
export function paymentProofsDirectory() {
  return resolve(process.env.PAYMENT_PROOFS_DIR?.trim() || join(process.cwd(), 'private-files', 'payment-proofs'));
}

const formats: { type: string; extension: string; matches: (buffer: Buffer) => boolean }[] = [
  { type: 'image/jpeg', extension: 'jpg', matches: (buffer) => buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
  { type: 'image/png', extension: 'png', matches: (buffer) => buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: 'image/webp', extension: 'webp', matches: (buffer) => buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP' },
  { type: 'application/pdf', extension: 'pdf', matches: (buffer) => buffer.subarray(0, 5).toString('latin1') === '%PDF-' },
];

/** The format comes from the content, never from the name or the type sent by the browser. */
export function proofFormat(buffer: Buffer) {
  return formats.find((format) => format.matches(buffer)) ?? null;
}

/** Stores the file under a random name and returns it. */
export async function storeProof(buffer: Buffer, extension: string) {
  const key = `${randomUUID()}.${extension}`;
  await mkdir(paymentProofsDirectory(), { recursive: true });
  await writeFile(join(paymentProofsDirectory(), key), buffer, { flag: 'wx' });
  return key;
}

export async function readProof(key: string) {
  const name = basename(key);
  const format = formats.find((item) => name.endsWith(`.${item.extension}`))!;
  return { content: await readFile(join(paymentProofsDirectory(), name)), type: format.type, extension: format.extension };
}

export async function removeProof(key: string) {
  await rm(join(paymentProofsDirectory(), basename(key)), { force: true });
}
