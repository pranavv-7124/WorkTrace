import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

/**
 * Loads the project-root .env (one file shared by all three services) and
 * validates it at startup, so a missing or malformed setting fails fast with
 * a clear message instead of surfacing later as a confusing runtime error.
 */
const rootEnv = resolve(process.cwd(), '..', '.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SERVER_PORT: z.coerce.number().int().positive().default(8080),
  CORS_ALLOWED_ORIGINS: z.string().default('http://localhost:5173'),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().positive().default(5432),
  DB_NAME: z.string().default('worktrace'),
  DB_USER: z.string().default('worktrace_app'),
  DB_PASSWORD: z.string().min(1, 'DB_PASSWORD is required (run scripts/db-init.ps1 to generate it)'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
  APP_BASE_URL: z.string().url().default('http://localhost:5173'),
  UPLOAD_DIR: z.string().default('./data/uploads'),
  // Email delivery (optional). Without SMTP_HOST, invitation and reset links are shown to the person who created them instead.
  SMTP_HOST: z.string().optional().transform((v) => v || undefined),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  SMTP_USER: z.string().optional().transform((v) => v || undefined),
  SMTP_PASSWORD: z.string().optional().transform((v) => v || undefined),
  /** Comma-separated emails of the people who run this WorkTrace installation (platform console). */
  PLATFORM_ADMIN_EMAILS: z.string().default(''),
  SMTP_FROM: z.string().default('WorkTrace <no-reply@worktrace.local>'),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration in .env:\n${issues}`);
  }
  return parsed.data;
}

export const env = loadEnv();
