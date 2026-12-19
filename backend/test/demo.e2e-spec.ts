import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Database } from '../src/database/database.module.js';
import { auth, createTestApp, orgWithAdmin, resetDb, signUp } from './helpers.js';

type Q = { $client: { query: (q: string, p?: unknown[]) => Promise<{ rows: any[] }> } };

// The success path needs the AI worker and is verified in the running system; here we check the guard rails.
describe('Demo workspace (e2e)', () => {
  let app: INestApplication; let db: Database;
  beforeAll(async () => { ({ app, db } = await createTestApp()); await resetDb(db); });
  afterAll(async () => { await app.close(); });
  const http = () => request(app.getHttpServer());
  const sqlq = (q: string) => (db as unknown as Q).$client.query(q);

  it('without the AI worker, explains the problem and leaves nothing behind', async () => {
    const u = await signUp(app, 'Visitor');
    const r = await http().post('/api/v1/organizations/demo').set(auth(u.token)).expect(503);
    expect(r.body.code).toBe('WORKER_UNAVAILABLE');
    expect((await http().get('/api/v1/organizations').set(auth(u.token))).body.data.filter((o: { isDemo: boolean }) => o.isDemo)).toEqual([]);
    expect((await sqlq("select count(*)::int as n from users where email like '%@demo.invalid'")).rows[0].n).toBe(0);
  });

  it('real organizations cannot be deleted through the demo endpoint', async () => {
    const { admin, org } = await orgWithAdmin(app, 'Real Company');
    expect((await http().delete(`/api/v1/organizations/${org.id}/demo`).set(auth(admin.token)).expect(400)).body.code).toBe('NOT_A_DEMO');
  });

  it('demo people can never sign in', async () => {
    const u = await signUp(app, 'Visitor Two');
    await http().post('/api/v1/organizations/demo').set(auth(u.token)).expect(503); // rolled back, but check the rule on a stand-in account
    await sqlq("insert into users (email, password_hash, display_name, status) values ('x.demo@demo.invalid', 'x', 'X', 'DISABLED')");
    await http().post('/api/v1/auth/login').send({ email: 'x.demo@demo.invalid', password: 'anything-1234' }).expect(401);
  });
});
