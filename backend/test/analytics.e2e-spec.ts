import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Database } from '../src/database/database.module.js';
import { addMember, auth, createTestApp, orgWithAdmin, resetDb, signUp } from './helpers.js';

type Q = { $client: { query: (q: string, p?: unknown[]) => Promise<{ rows: any[] }> } };
const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

describe('Analytics (e2e)', () => {
  let app: INestApplication; let db: Database;
  beforeAll(async () => { ({ app, db } = await createTestApp()); await resetDb(db); });
  afterAll(async () => { await app.close(); });
  const http = () => request(app.getHttpServer());
  const sqlq = (q: string, p?: unknown[]) => (db as unknown as Q).$client.query(q, p);

  it('counts only recorded work, by status, owner, project and week', async () => {
    const { admin, org } = await orgWithAdmin(app, 'Metrics Co');
    const base = `/api/v1/organizations/${org.id}`;
    const emp = await addMember(app, org.id, admin.token, 'EMPLOYEE', 'Kiran');
    const kiran = (await sqlq('select m.id from organization_members m join users u on u.id = m.user_id where u.email = $1', [emp.email])).rows[0].id;
    const p1 = (await http().post(`${base}/projects`).set(auth(admin.token)).send({ name: 'Alpha' })).body.data.id;
    const p2 = (await http().post(`${base}/projects`).set(auth(admin.token)).send({ name: 'Beta' })).body.data.id;
    const mk = async (title: string, projectId: string, deadline: string | null, owner?: string) =>
      (await http().post(`${base}/commitments`).set(auth(admin.token)).send({ title, projectId, deadline, ownerMemberId: owner }).expect(201)).body.data.id as string;
    const status = (id: string, to: string, reason?: string) => http().post(`${base}/commitments/${id}/status`).set(auth(admin.token)).send({ to, reason }).expect(201);

    const late = await mk('Late one', p1, iso(-5), kiran);
    await mk('Open, no deadline', p1, null, kiran);
    const done1 = await mk('Done on time', p2, iso(5));
    const done2 = await mk('Done late', p2, iso(-2));
    const blocked = await mk('Stuck', p2, iso(9), kiran);
    await status(done1, 'COMPLETED'); await status(done2, 'COMPLETED');
    await sqlq("update commitments set completed_at = (deadline + 1)::timestamptz + interval '12 hours' where id = $1", [done2]); // finished after its deadline
    await status(blocked, 'IN_PROGRESS'); await status(blocked, 'BLOCKED', 'Waiting on vendor');
    void late;

    const a = (await http().get(`${base}/analytics?days=30`).set(auth(admin.token)).expect(200)).body.data;
    expect(a.totals).toMatchObject({ open: 3, overdue: 1, blocked: 1, no_deadline: 1, created: 5, completed: 2, completed_with_deadline: 2, completed_on_time: 1 });
    expect(a.status.find((s: { status: string }) => s.status === 'BLOCKED').n).toBe(1);
    expect(a.owners.find((o: { name: string }) => o.name === 'Kiran')).toMatchObject({ open: 3, overdue: 1, blocked: 1, completed: 0 });
    expect(a.projects.map((p: { name: string; overdue: number }) => [p.name, p.overdue])).toEqual([['Alpha', 1], ['Beta', 0]]);
    expect(a.weekly.reduce((n: number, w: { created: number }) => n + w.created, 0)).toBe(5);

    const onlyBeta = (await http().get(`${base}/analytics?days=30&projectId=${p2}`).set(auth(admin.token)).expect(200)).body.data;
    expect(onlyBeta.totals).toMatchObject({ open: 1, completed: 2 });
    expect(onlyBeta.projects.map((p: { name: string }) => p.name)).toEqual(['Beta']);
  });

  it('validates the range and keeps organizations apart', async () => {
    const { admin, org } = await orgWithAdmin(app, 'Other Co');
    await http().get(`/api/v1/organizations/${org.id}/analytics?days=7`).set(auth(admin.token)).expect(400);
    const outsider = await signUp(app, 'Outsider');
    await http().get(`/api/v1/organizations/${org.id}/analytics`).set(auth(outsider.token)).expect(404);
    const empty = (await http().get(`/api/v1/organizations/${org.id}/analytics`).set(auth(admin.token)).expect(200)).body.data;
    expect(empty.totals).toMatchObject({ open: 0, completed: 0, created: 0 });
  });
});
