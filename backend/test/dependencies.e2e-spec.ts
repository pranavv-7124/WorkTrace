import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resolve } from 'node:path';
import type { Database } from '../src/database/database.module.js';
import { addMember, auth, createTestApp, orgWithAdmin, resetDb } from './helpers.js';

type Q = { $client: { query: (q: string, p?: unknown[]) => Promise<{ rows: any[] }> } };

describe('Dependencies, impact and risk (e2e)', () => {
  let app: INestApplication; let db: Database;
  beforeAll(async () => { ({ app, db } = await createTestApp()); await resetDb(db); });
  afterAll(async () => { await app.close(); });
  const http = () => request(app.getHttpServer());
  const sqlq = (q: string, p?: unknown[]) => (db as unknown as Q).$client.query(q, p);

  async function chain() {
    const { admin, org } = await orgWithAdmin(app, `D ${Math.random().toString(36).slice(2, 7)}`);
    const base = `/api/v1/organizations/${org.id}`;
    const project = (await http().post(`${base}/projects`).set(auth(admin.token)).send({ name: 'Release 2.0' })).body.data;
    const mk = async (title: string, deadline: string | null) =>
      (await http().post(`${base}/commitments`).set(auth(admin.token)).send({ title, projectId: project.id, deadline })).body.data.id as string;
    const c = {
      mig: await mk('Database migration', '2020-01-10'), // long overdue
      api: await mk('Backend API', '2099-01-05'),
      fe: await mk('Frontend integration', '2099-01-10'),
      test: await mk('Testing', '2099-01-15'),
    };
    const link = (from: string, to: string) => http().post(`${base}/dependencies`).set(auth(admin.token)).send({ fromCommitmentId: from, toCommitmentId: to });
    await link(c.api, c.mig).expect(201); await link(c.fe, c.api).expect(201); await link(c.test, c.fe).expect(201);
    return { admin, org, base, project, c, link };
  }

  it('refuses a dependency that would create a loop, naming the loop', async () => {
    const { c, link } = await chain();
    const r = await link(c.mig, c.test).expect(409);
    expect(r.body.code).toBe('CYCLE');
    expect(r.body.detail).toContain('“Database migration” → “Testing” → “Frontend integration” → “Backend API” → “Database migration”');
    expect((await link(c.fe, c.api).expect(409)).body.code).toBe('DUPLICATE_DEPENDENCY');
    expect((await link(c.fe, c.fe).expect(400)).body.code).toBe('SELF_DEPENDENCY');
  });

  it('shows upstream and full downstream impact with paths', async () => {
    const { base, admin, c } = await chain();
    const l = (await http().get(`${base}/commitments/${c.mig}/links`).set(auth(admin.token)).expect(200)).body.data;
    expect(l.downstream.map((d: { title: string; depth: number }) => [d.title, d.depth])).toEqual([['Backend API', 1], ['Frontend integration', 2], ['Testing', 3]]);
    expect(l.downstream[2].via).toEqual(['Database migration', 'Backend API', 'Frontend integration', 'Testing']);
    expect(l.risk.level).toBe('HIGH');
    const fe = (await http().get(`${base}/commitments/${c.fe}/links`).set(auth(admin.token))).body.data;
    expect(fe.upstream.map((u: { title: string }) => u.title)).toEqual(['Backend API', 'Database migration']);
    expect(fe.risk.indicators[0]).toMatchObject({ code: 'UPSTREAM_DELAYED' });
    expect(fe.risk.indicators[0].reason).toContain('2 steps upstream');
  });

  it('graph returns layered nodes with risk, and the risk list explains itself', async () => {
    const { base, admin, c } = await chain();
    const g = (await http().get(`${base}/graph`).set(auth(admin.token)).expect(200)).body.data;
    const layer = Object.fromEntries(g.nodes.map((n: { id: string; layer: number }) => [n.id, n.layer]));
    expect([layer[c.mig], layer[c.api], layer[c.fe], layer[c.test]]).toEqual([0, 1, 2, 3]);
    expect(g.edges).toHaveLength(3);
    const risks = (await http().get(`${base}/risks`).set(auth(admin.token))).body.data;
    expect(risks[0]).toMatchObject({ title: 'Database migration', risk: { level: 'HIGH' } });
    expect(risks.slice(1).every((r: { risk: { level: string } }) => r.risk.level === 'MEDIUM')).toBe(true);
    // finishing the migration clears the downstream warnings
    await http().post(`${base}/commitments/${c.mig}/status`).set(auth(admin.token)).send({ to: 'COMPLETED' }).expect(201);
    expect((await http().get(`${base}/risks`).set(auth(admin.token))).body.data).toEqual([]);
  });

  it('suggests a dependency from what was said in the meeting, and stores it only when accepted', async () => {
    const { admin, org } = await orgWithAdmin(app, 'Suggest Co');
    const base = `/api/v1/organizations/${org.id}`;
    const project = (await http().post(`${base}/projects`).set(auth(admin.token)).send({ name: 'Portal' })).body.data;
    const m = (await http().post(`${base}/meetings`).set(auth(admin.token)).send({ title: 'Planning', projectId: project.id, meetingDate: '2026-12-14T10:00:00Z' })).body.data;
    const doc = (await http().post(`${base}/meetings/${m.id}/documents`).set(auth(admin.token)).attach('file', resolve(import.meta.dirname, 'fixtures', 'standup.txt'))).body.data.documents[0].id;
    const user = (await sqlq('select user_id, id from organization_members where organization_id = $1', [org.id])).rows[0];
    const job = (await sqlq(`insert into ai_processing_jobs (organization_id, meeting_id, requested_by, status) values ($1,$2,$3,'SUCCEEDED') returning id`, [org.id, m.id, user.user_id])).rows[0].id;
    const item = async (type: string, d: string, dep: string | null, cond: string | null) => (await sqlq(
      `insert into extracted_items (organization_id, job_id, meeting_id, document_id, type, description, evidence_text, confidence, depends_on_text, condition) values ($1,$2,$3,$4,$5,$6,'x',0.8,$7,$8) returning id`,
      [org.id, job, m.id, doc, type, d, dep, cond])).rows[0].id;
    const i1 = await item('COMMITMENT', 'Complete the backend authentication API', null, null);
    const i2 = await item('CONDITIONAL_COMMITMENT', 'Integrate the frontend', 'The API', 'once the API is available');
    const api = (await http().post(`${base}/review/${i1}/confirm`).set(auth(admin.token)).send({ title: 'Complete the backend authentication API', ownerMemberId: user.id })).body.data.id;
    const fe = (await http().post(`${base}/review/${i2}/confirm`).set(auth(admin.token)).send({ title: 'Integrate the frontend', ownerMemberId: user.id })).body.data.id;
    const g = (await http().get(`${base}/graph`).set(auth(admin.token))).body.data;
    expect(g.edges).toEqual([]);
    expect(g.suggestions).toEqual([expect.objectContaining({ fromId: fe, toId: api, phrase: 'The API' })]);
    await http().post(`${base}/dependencies`).set(auth(admin.token)).send({ fromCommitmentId: fe, toCommitmentId: api, note: g.suggestions[0].reason }).expect(201);
    const after = (await http().get(`${base}/graph`).set(auth(admin.token))).body.data;
    expect([after.edges.length, after.suggestions.length]).toEqual([1, 0]);
  });

  it('links commitments to a decision and reports execution progress', async () => {
    const { base, admin, org, c } = await chain();
    const userId = (await sqlq('select created_by from projects where organization_id = $1', [org.id])).rows[0].created_by;
    const projectId = (await sqlq('select id from projects where organization_id = $1', [org.id])).rows[0].id;
    const d = (await sqlq(`insert into decisions (organization_id, project_id, title, decision_date, created_by) values ($1,$2,'Adopt central auth','2026-12-14',$3) returning id`, [org.id, projectId, userId])).rows[0].id;
    await http().post(`${base}/decisions/${d}/commitments`).set(auth(admin.token)).send({ commitmentId: c.api }).expect(201);
    await http().post(`${base}/decisions/${d}/commitments`).set(auth(admin.token)).send({ commitmentId: c.fe }).expect(201);
    await http().post(`${base}/commitments/${c.api}/status`).set(auth(admin.token)).send({ to: 'COMPLETED' }).expect(201);
    expect((await http().get(`${base}/decisions-progress`).set(auth(admin.token))).body.data[d]).toEqual({ total: 2, completed: 1 });
  });

  it('employees cannot edit the graph; other organizations cannot use these ids', async () => {
    const { base, admin, org, c } = await chain();
    const emp = await addMember(app, org.id, admin.token, 'EMPLOYEE', 'Employee');
    await http().get(`${base}/graph`).set(auth(emp.token)).expect(403); // the graph is a manager tool now
    await http().post(`${base}/dependencies`).set(auth(emp.token)).send({ fromCommitmentId: c.test, toCommitmentId: c.mig }).expect(403);
    const other = await chain();
    expect((await http().post(`${other.base}/dependencies`).set(auth(other.admin.token)).send({ fromCommitmentId: other.c.test, toCommitmentId: c.mig }).expect(404)).body.code).toBe('COMMITMENT_NOT_FOUND');
    await http().get(`${other.base}/commitments/${c.mig}/links`).set(auth(other.admin.token)).expect(404);
  });
});
