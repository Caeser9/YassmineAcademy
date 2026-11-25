import { join, resolve } from 'node:path';

export function uploadRootDirectory() {
  return resolve(process.env.AVATAR_UPLOAD_DIR?.trim() || join(process.cwd(), 'uploads'));
}

export function avatarDirectory() {
  return join(uploadRootDirectory(), 'avatars');
}

export const avatarPublicPrefix = '/uploads/avatars';
