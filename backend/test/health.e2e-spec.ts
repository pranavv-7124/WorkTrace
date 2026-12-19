import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/main.js';
import { DB, runMigrations, type Database } from '../src/database/database.module.js';

describe('Phase 1 foundation (e2e, real PostgreSQL)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication());
    await app.init();
    await runMigrations(app.get<Database>(DB));
  });

  afterAll(async () => { await app.close(); });

  it('GET /api/v1/health reports the API and database as UP', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body.data).toMatchObject({ status: 'UP', components: { database: { status: 'UP' } } });
  });

  it('unknown routes return RFC 7807 problem details, not an HTML page', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/does-not-exist').expect(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(res.body.traceId).toBeTypeOf('string');
  });

  it('sends security headers', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('records the baseline migration', async () => {
    const db = app.get<Database>(DB);
    const { rows } = await (db as unknown as { $client: { query: (q: string) => Promise<{ rows: unknown[] }> } })
      .$client.query("select extname from pg_extension where extname in ('citext','pgcrypto') order by 1");
    expect(rows).toEqual([{ extname: 'citext' }, { extname: 'pgcrypto' }]);
  });
});
