import { env } from '../config/env.js';

const listed = () => new Set((process.env.PLATFORM_ADMIN_EMAILS ?? env.PLATFORM_ADMIN_EMAILS).split(',').map((e) => e.trim().toLowerCase()).filter(Boolean));

/** People who run this installation: named in PLATFORM_ADMIN_EMAILS (or flagged directly in the database). */
export function isPlatformAdmin(email: string, flag = false) {
  return flag || listed().has(email.toLowerCase());
}
