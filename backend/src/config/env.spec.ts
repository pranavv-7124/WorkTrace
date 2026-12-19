import { describe, expect, it } from 'vitest';
import { deriveSecret, loadEnv } from './env.js';

const url = 'postgresql://owner:Np9xKq2Lw7Rt4Vz@ep-x.neon.tech/neondb?sslmode=require';

describe('hosted configuration', () => {
  it('derives unrelated secrets from the database password, matching the AI service', () => {
    expect(deriveSecret(url, 'jwt')).toBe('cdc276f3bba245771aa0c13a0743d6e92f87497fedb1cd58f057452fc3a4b537');
    expect(deriveSecret(url, 'ai-db')).toBe('1e32688eace86b52c0e2eab397f0db725332d84b8eb02a8a2ce81c504e86a0c3');
  });

  it('uses the derived sign-in secret only when none is set', () => {
    expect(loadEnv({ DATABASE_URL: url }).JWT_SECRET).toBe(deriveSecret(url, 'jwt'));
    expect(loadEnv({ DATABASE_URL: url, JWT_SECRET: 'x'.repeat(40) }).JWT_SECRET).toBe('x'.repeat(40));
  });

  it('keeps the local rules: a password and a sign-in secret are required without DATABASE_URL', () => {
    expect(() => loadEnv({})).toThrow(/JWT_SECRET is required[\s\S]*DB_PASSWORD is required/);
    expect(() => loadEnv({ JWT_SECRET: 'short', DB_PASSWORD: 'p' })).toThrow(/at least 32/);
    expect(loadEnv({ JWT_SECRET: 'y'.repeat(32), DB_PASSWORD: 'p' })).toMatchObject({ AI_TRIGGER: 'off', DEMO_PUBLIC: 'off', LIVE_UPDATES: 'on', UPLOAD_STORE: 'disk' });
  });

  it('refuses to derive from a URL without a real password', () => {
    expect(() => loadEnv({ DATABASE_URL: 'postgresql://u@h/d' })).toThrow(/no usable password/);
  });
});

describe('hosted defaults', async () => {
  const { applyHostedDefaults } = await import('./hosted-defaults.js');
  it('apply only on Vercel, and never override what the project sets', () => {
    const local: NodeJS.ProcessEnv = {};
    applyHostedDefaults(local);
    expect(local).toEqual({});
    const hosted: NodeJS.ProcessEnv = { VERCEL: '1', VERCEL_PROJECT_PRODUCTION_URL: 'worktrace.vercel.app', DEMO_PUBLIC: 'off' };
    applyHostedDefaults(hosted);
    expect(hosted).toMatchObject({ UPLOAD_STORE: 'none', LIVE_UPDATES: 'off', AI_TRIGGER: 'on', REMINDERS: 'off', DEMO_PUBLIC: 'off', ASSISTANT_ROUTE: 'off', APP_BASE_URL: 'https://worktrace.vercel.app', CORS_ALLOWED_ORIGINS: 'https://worktrace.vercel.app' });
  });
});
