import { defineConfig } from 'drizzle-kit';
import './src/config/env.js';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema/index.ts',
  out: './drizzle',
  dbCredentials: {
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 5432),
    database: process.env.DB_NAME ?? 'worktrace',
    user: process.env.DB_USER ?? 'worktrace_app',
    password: process.env.DB_PASSWORD ?? '',
    ssl: false,
  },
  migrations: { table: 'schema_migrations', schema: 'public' },
});
