import { createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { applyHostedDefaults } from './hosted-defaults.js';

/**
 * Loads the project-root .env (one file shared by all three services) and
 * validates it at startup, so a missing or malformed setting fails fast with
 * a clear message instead of surfacing later as a confusing runtime error.
 */
const rootEnv = resolve(process.cwd(), '..', '.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
applyHostedDefaults();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SERVER_PORT: z.coerce.number().int().positive().default(8080),
  /** Address to listen on. 127.0.0.1 locally (a clash on the port then fails clearly); 0.0.0.0 inside a container. */
  SERVER_HOST: z.string().default('127.0.0.1'),
  CORS_ALLOWED_ORIGINS: z.string().default('http://localhost:5173'),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().positive().default(5432),
  DB_NAME: z.string().default('worktrace'),
  DB_USER: z.string().default('worktrace_app'),
  DB_PASSWORD: z.string().default(''),
  /** Hosted databases (e.g. Neon): a full connection string replaces the DB_* settings. */
  DATABASE_URL: z.string().optional().transform((v) => v || undefined),
  /** Direct (non-pooled) connection for LISTEN/NOTIFY when DATABASE_URL goes through a pooler. */
  DATABASE_URL_UNPOOLED: z.string().optional().transform((v) => v || undefined),
  /** disk: keep uploaded files under UPLOAD_DIR. none: keep only their text (serverless hosting has no lasting disk). */
  UPLOAD_STORE: z.enum(['disk', 'none']).default('disk'),
  /** off: no live-update stream (browsers fall back to refreshing every minute). */
  LIVE_UPDATES: z.enum(['on', 'off']).default('on'),
  /** on: ask the AI service to process a meeting straight away (hosting without a always-running worker). */
  AI_TRIGGER: z.enum(['on', 'off']).default('off'),
  /** Secret the scheduler sends to the daily job endpoint (Vercel Cron sends it as a Bearer token). */
  CRON_SECRET: z.string().optional().transform((v) => v || undefined),
  /** on: anyone can open the sample company from the welcome page, without an account. */
  DEMO_PUBLIC: z.enum(['on', 'off']).default('off'),
  /** Optional only with DATABASE_URL: then derived from the database password (see deriveSecret). */
  JWT_SECRET: z.string().optional().transform((v) => v || undefined).refine((v) => v === undefined || v.length >= 32, 'JWT_SECRET must be at least 32 characters'),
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

const checked = schema.superRefine((v, ctx) => {
  if (!v.DATABASE_URL && !v.JWT_SECRET) ctx.addIssue({ code: 'custom', path: ['JWT_SECRET'], message: 'JWT_SECRET is required' });
  if (!v.DATABASE_URL && !v.DB_PASSWORD) ctx.addIssue({ code: 'custom', path: ['DB_PASSWORD'], message: 'DB_PASSWORD is required (run scripts/db-init.ps1 to generate it), or set DATABASE_URL' });
});

export type Env = Omit<z.infer<typeof schema>, 'JWT_SECRET'> & { JWT_SECRET: string };

/**
 * Hosted setup: a secret derived from the database password the host already keeps secret, so no other
 * secret has to be copied into the hosting settings. Each purpose gets an unrelated value; the AI service
 * derives the same ones (ai-service/app/config.py).
 */
export function deriveSecret(databaseUrl: string, purpose: 'jwt' | 'ai-db') {
  const password = decodeURIComponent(new URL(databaseUrl).password);
  if (password.length < 12) throw new Error('DATABASE_URL has no usable password to derive secrets from; set JWT_SECRET');
  return createHmac('sha256', password).update(`worktrace:${purpose}`).digest('hex');
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = checked.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration in .env:\n${issues}`);
  }
  const d = parsed.data;
  return { ...d, JWT_SECRET: d.JWT_SECRET ?? deriveSecret(d.DATABASE_URL!, 'jwt') };
}

export const env = loadEnv();
