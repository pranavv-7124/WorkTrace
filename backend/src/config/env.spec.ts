import { loadEnv } from './env.js';

describe('loadEnv', () => {
  const base = { DB_PASSWORD: 'x', JWT_SECRET: 'a'.repeat(32) };

  it('applies defaults for optional settings', () => {
    const e = loadEnv(base);
    expect(e.SERVER_PORT).toBe(8080);
    expect(e.DB_NAME).toBe('worktrace');
  });

  it('rejects a short JWT secret with a readable message', () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET must be at least 32 characters/);
  });

  it('rejects a missing database password', () => {
    expect(() => loadEnv({ JWT_SECRET: 'a'.repeat(32) })).toThrow(/DB_PASSWORD/);
  });
});
