import { join, resolve } from 'node:path';

/**
 * Course materials are private: they live outside the public `/uploads` directory and
 * are only streamed by the API to the teacher and to members once a unit is unlocked.
 */
export function courseFilesDirectory() {
  return resolve(process.env.COURSE_FILES_DIR?.trim() || join(process.cwd(), 'private-files', 'course-files'));
}

export const courseFileMaxBytes = 20 * 1024 * 1024;

const extensions: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  doc: 'application/msword', ppt: 'application/vnd.ms-powerpoint',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', txt: 'text/plain',
};

function startsWith(buffer: Buffer, bytes: number[], offset = 0) {
  return buffer.length >= offset + bytes.length && bytes.every((byte, index) => buffer[offset + index] === byte);
}

/**
 * Decides the stored type from the file extension *and* its first bytes, never from the
 * browser-supplied type. Returns null for anything that is not an accepted course material.
 */
export function detectCourseFileType(originalName: string, buffer: Buffer): string | null {
  const extension = originalName.toLowerCase().split('.').pop() ?? '';
  const mimeType = extensions[extension];
  if (!mimeType) return null;
  const zip = startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]);
  const ole = startsWith(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const matches: Record<string, boolean> = {
    pdf: startsWith(buffer, [0x25, 0x50, 0x44, 0x46]),
    jpg: startsWith(buffer, [0xff, 0xd8, 0xff]), jpeg: startsWith(buffer, [0xff, 0xd8, 0xff]),
    png: startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    webp: startsWith(buffer, [0x52, 0x49, 0x46, 0x46]) && startsWith(buffer, [0x57, 0x45, 0x42, 0x50], 8),
    docx: zip, pptx: zip, xlsx: zip, doc: ole, ppt: ole,
    mp3: startsWith(buffer, [0x49, 0x44, 0x33]) || (buffer[0] === 0xff && ((buffer[1] ?? 0) & 0xe0) === 0xe0),
    m4a: startsWith(buffer, [0x66, 0x74, 0x79, 0x70], 4),
    txt: !buffer.subarray(0, 4096).includes(0),
  };
  return matches[extension] ? mimeType : null;
}

/** Keeps a readable name for the download without path separators or control characters. */
export function safeFileName(originalName: string) {
  const cleaned = originalName.replace(/[\\/\u0000-\u001f\u007f"]/g, '_').trim().slice(-200);
  return cleaned || 'file';
}
