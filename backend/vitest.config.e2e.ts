import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    env: { NODE_ENV: 'test', DB_NAME: 'worktrace_test', WT_DISABLE_RATE_LIMIT: '1', DEMO_WAIT_MS: '1500', NOTIFY_SWEEP_MS: '0', REMINDERS: 'off' },
    fileParallelism: false,
  },
});
