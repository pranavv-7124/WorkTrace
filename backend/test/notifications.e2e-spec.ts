import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Database } from '../src/database/database.module.js';
import { addMember, auth, createTestApp, orgWithAdmin, resetDb, signUp } from './helpers.js';

type Q = { $client: { query: (q: string, p?: unknown[]) => Promise<{ rows: any[] }> } };
const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

describe('Notifications (e2e)', () => {
  let app: INestApplication; let db: Database;
  beforeAll(async () => { ({ app, db } = await createTestApp()); await resetDb(db); });
  afterAll(async () => { await app.close(); });
  const http = () => request(app.getHttpServer());
  const sqlq = (q: string, p?: unknown[]) => (db as unknown as Q).$client.query(q, p);

  async function setup() {
    const { admin, org } = await orgWithAdmin(app, `N ${Math.random().toString(36).slice(2, 7)}`);
    const base = `/api/v1/organizations/${org.id}`;
    const emp = await addMember(app, org.id, admin.token, 'EMPLOYEE', 'Saniya Patel');
    const empMember = (await sqlq('select m.id from organization_members m join users u on u.id = m.user_id where u.email = $1', [emp.email])).rows[0].id as string;
    const project = (await http().post(`${base}/projects`).set(auth(admin.token)).send({ name: 'Portal' })).body.data;
    const mk = async (title: string, deadline: string | null, owner = empMember) =>
      (await http().post(`${base}/commitments`).set(auth(admin.token)).send({ title, projectId: project.id, deadline, ownerMemberId: owner }).expect(201)).body.data.id as string;
    const list = async (token: string, filter = 'all') => (await http().get(`${base}/notifications?filter=${filter}`).set(auth(token)).expect(200)).body.data as { id: string; type: string; title: string; body: string }[];
    return { admin, org, base, emp, empMember, mk, list };
  }

  it('tells an owner about assignment, due-soon and overdue work, once each', async () => {
    const { emp, mk, list } = await setup();
    await mk('Write the login tests', iso(1));
    await mk('Fix the session bug', iso(-3));
    const first = await list(emp.token);
    const kinds = first.map((n) => `${n.type}:${n.title}`).sort();
    expect(kinds).toEqual(['ASSIGNED:Fix the session bug', 'ASSIGNED:Write the login tests', 'DUE_SOON:Write the login tests', 'OVERDUE:Fix the session bug']);
    expect(first.find((n) => n.type === 'DUE_SOON')!.body).toBe('Due tomorrow');
    expect(first.find((n) => n.type === 'ASSIGNED')!.body).toMatch(/made you the owner$/);
    expect(await list(emp.token)).toHaveLength(4); // asking again raises nothing new
  });

  it('does not notify people about their own actions', async () => {
    const { admin, mk, list } = await setup();
    const adminMember = (await sqlq("select m.id from organization_members m join users u on u.id = m.user_id where u.email = $1", [admin.email])).rows[0].id;
    await mk('My own task', iso(10), adminMember);
    expect((await list(admin.token)).filter((n) => n.type === 'ASSIGNED')).toEqual([]);
  });

  it('tells you when work you wait on is blocked, and about comments from others', async () => {
    const { admin, base, emp, mk, list } = await setup();
    const adminMember = (await sqlq("select m.id from organization_members m join users u on u.id = m.user_id where u.email = $1", [admin.email])).rows[0].id;
    const api = await mk('Backend API', iso(20), adminMember);
    const fe = await mk('Frontend integration', iso(30));
    await http().post(`${base}/dependencies`).set(auth(admin.token)).send({ fromCommitmentId: fe, toCommitmentId: api }).expect(201);
    await http().post(`${base}/commitments/${api}/status`).set(auth(admin.token)).send({ to: 'IN_PROGRESS' }).expect(201);
    await http().post(`${base}/commitments/${api}/status`).set(auth(admin.token)).send({ to: 'BLOCKED', reason: 'Waiting on client credentials' }).expect(201);
    await http().post(`${base}/commitments/${fe}/comments`).set(auth(admin.token)).send({ body: 'Can you start on the layout meanwhile?' }).expect(201);
    const n = await list(emp.token);
    expect(n.find((x) => x.type === 'UPSTREAM_BLOCKED')!.body).toBe('“Backend API”, which this waits on, is blocked: Waiting on client credentials');
    expect(n.find((x) => x.type === 'COMMENT')!.body).toMatch(/: Can you start on the layout meanwhile\?$/);
  });

  it('marks read, counts unread, and respects muted types', async () => {
    const { base, emp, mk, list } = await setup();
    await mk('Task A', iso(1));
    const count = async () => (await http().get(`${base}/notifications/unread-count`).set(auth(emp.token)).expect(200)).body.data.count;
    expect(await count()).toBe(2);
    const [first] = await list(emp.token);
    await http().post(`${base}/notifications/${first.id}/read`).set(auth(emp.token)).expect(204);
    expect(await count()).toBe(1);
    expect(await list(emp.token, 'unread')).toHaveLength(1);
    await http().post(`${base}/notifications/read-all`).set(auth(emp.token)).expect(204);
    expect(await count()).toBe(0);

    const prefs = (await http().put(`${base}/notifications/preferences`).set(auth(emp.token)).send({ muted: ['DUE_SOON'] }).expect(200)).body.data;
    expect(prefs.muted).toEqual(['DUE_SOON']);
    await mk('Task B', iso(0));
    expect((await list(emp.token)).filter((n) => n.title === 'Task B').map((n) => n.type)).toEqual(['ASSIGNED']);
    await http().put(`${base}/notifications/preferences`).set(auth(emp.token)).send({ muted: ['NOT_A_TYPE'] }).expect(400);
  });

  it('only team leads and above hear about meetings waiting for review', async () => {
    const { admin, org, base, emp, list } = await setup();
    const project = (await http().get(`${base}/projects`).set(auth(admin.token))).body.data[0];
    const m = (await sqlq("insert into meetings (organization_id, project_id, title, meeting_date, created_by) values ($1, $2, 'Standup', now(), (select id from users where email = $3)) returning id", [org.id, project.id, admin.email])).rows[0].id;
    const d = (await sqlq("insert into documents (organization_id, meeting_id, kind, original_filename, mime_type, size_bytes, sha256, text_content, char_count, line_count, uploaded_by) values ($1, $2, 'TYPED_NOTES', 'n.txt', 'text/plain', 1, 'x', 'x', 1, 1, (select id from users where email = $3)) returning id", [org.id, m, admin.email])).rows[0].id;
    const j = (await sqlq("insert into ai_processing_jobs (organization_id, meeting_id, requested_by, status, finished_at) values ($1, $2, (select id from users where email = $3), 'SUCCEEDED', now()) returning id", [org.id, m, admin.email])).rows[0].id;
    await sqlq("insert into extracted_items (organization_id, job_id, meeting_id, document_id, type, description, evidence_text, confidence) values ($1, $2, $3, $4, 'COMMITMENT', 'Do it', 'x', 0.9)", [org.id, j, m, d]);
    const a = await list(admin.token);
    expect(a.find((n) => n.type === 'REVIEW_WAITING')).toMatchObject({ title: 'Standup', body: '1 item is waiting for review' });
    expect((await list(emp.token)).some((n) => n.type === 'REVIEW_WAITING')).toBe(false);
  });

  it("is private: you can't read or mark another member's notifications or another org's", async () => {
    const { base, emp, mk, list } = await setup();
    await mk('Private task', iso(5));
    const [n] = await list(emp.token);
    const outsider = await signUp(app, 'Outsider');
    await http().get(`${base}/notifications`).set(auth(outsider.token)).expect(404);
    await http().post(`${base}/notifications/${n.id}/read`).set(auth(outsider.token)).expect(404);
    expect((await list(emp.token, 'unread')).some((x) => x.id === n.id)).toBe(true);
  });
});
