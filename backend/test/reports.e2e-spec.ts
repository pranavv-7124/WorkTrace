import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Database } from '../src/database/database.module.js';
import { auth, createTestApp, orgWithAdmin, resetDb, signUp } from './helpers.js';

type Q = { $client: { query: (q: string, p?: unknown[]) => Promise<{ rows: any[] }> } };
const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

describe('Reports (e2e)', () => {
  let app: INestApplication; let db: Database;
  beforeAll(async () => { ({ app, db } = await createTestApp()); await resetDb(db); });
  afterAll(async () => { await app.close(); });
  const http = () => request(app.getHttpServer());
  const sqlq = (q: string, p?: unknown[]) => (db as unknown as Q).$client.query(q, p);

  async function setup() {
    const { admin, org } = await orgWithAdmin(app, `R ${Math.random().toString(36).slice(2, 7)}`);
    const base = `/api/v1/organizations/${org.id}`;
    const project = (await http().post(`${base}/projects`).set(auth(admin.token)).send({ name: 'Portal' })).body.data;
    const mk = async (title: string, deadline: string | null) =>
      (await http().post(`${base}/commitments`).set(auth(admin.token)).send({ title, projectId: project.id, deadline }).expect(201)).body.data.id as string;
    return { admin, org, base, project, mk };
  }
  const get = (base: string, token: string, path: string) => http().get(`${base}/reports/${path}`).set(auth(token));

  it('weekly: sorts work into completed, new, blocked, overdue and upcoming, with a summary period', async () => {
    const { admin, base, mk } = await setup();
    const done = await mk('Ship the login page', iso(3));
    await http().post(`${base}/commitments/${done}/status`).set(auth(admin.token)).send({ to: 'COMPLETED' }).expect(201);
    await mk('Fix the session bug', iso(-2));
    await mk('Write release notes', iso(4));
    const stuck = await mk('Load test', iso(20));
    await http().post(`${base}/commitments/${stuck}/status`).set(auth(admin.token)).send({ to: 'IN_PROGRESS' }).expect(201);
    await http().post(`${base}/commitments/${stuck}/status`).set(auth(admin.token)).send({ to: 'BLOCKED', reason: 'No staging cluster' }).expect(201);

    const r = (await get(base, admin.token, 'weekly').expect(200)).body.data;
    expect(r.period.to).toBe(iso(0));
    const s = Object.fromEntries(r.sections.map((x: { key: string; items: { title: string }[] }) => [x.key, x.items.map((i) => i.title)]));
    expect(s.completed).toEqual(['Ship the login page']);
    expect(s.new).toHaveLength(4);
    expect(s.overdue).toEqual(['Fix the session bug']);
    expect(s.blocked).toEqual(['Load test']);
    expect(s.upcoming).toEqual(['Write release notes']);
    const blocked = r.sections.find((x: { key: string }) => x.key === 'blocked').items[0];
    expect(blocked).toMatchObject({ blockedReason: 'No staging cluster', verification: 'MANUAL', evidence: null });

    await get(base, admin.token, `weekly?from=${iso(1)}&to=${iso(0)}`).expect(400);
  });

  it('carries the exact quote and source for commitments confirmed from a meeting', async () => {
    const { admin, org, base, project } = await setup();
    const uid = (await sqlq('select id from users where email = $1', [admin.email])).rows[0].id;
    const m = (await sqlq("insert into meetings (organization_id, project_id, title, meeting_date, created_by) values ($1, $2, 'Sprint planning', now(), $3) returning id", [org.id, project.id, uid])).rows[0].id;
    const d = (await sqlq("insert into documents (organization_id, meeting_id, kind, original_filename, mime_type, size_bytes, sha256, text_content, char_count, line_count, uploaded_by) values ($1, $2, 'TRANSCRIPT_FILE', 'sprint.txt', 'text/plain', 1, 'x', 'x', 1, 1, $3) returning id", [org.id, m, uid])).rows[0].id;
    const j = (await sqlq("insert into ai_processing_jobs (organization_id, meeting_id, requested_by, status, finished_at) values ($1, $2, $3, 'SUCCEEDED', now()) returning id", [org.id, m, uid])).rows[0].id;
    const item = (await sqlq("insert into extracted_items (organization_id, job_id, meeting_id, document_id, type, description, evidence_text, speaker, line_number, confidence, deadline_resolved) values ($1, $2, $3, $4, 'COMMITMENT', 'Finish the API', 'I will finish the API by Friday.', 'Arjun', 7, 0.9, $5) returning id", [org.id, j, m, d, iso(-1)])).rows[0].id;
    await http().post(`${base}/review/${item}/confirm`).set(auth(admin.token)).send({ title: 'Finish the API', deadline: iso(-1), ownerMemberId: (await sqlq('select id from organization_members where user_id = $1', [uid])).rows[0].id }).expect(200);

    const r = (await get(base, admin.token, 'overdue').expect(200)).body.data;
    expect(r.total).toBe(1);
    expect(r.sections[0].items[0]).toMatchObject({
      title: 'Finish the API', daysOverdue: 1, verification: 'CONFIRMED_FROM_AI',
      evidence: { quote: 'I will finish the API by Friday.', speaker: 'Arjun', line: 7, document: 'sprint.txt', meetingTitle: 'Sprint planning' },
    });
  });

  it('project: requires a project from this organization, and reports are private', async () => {
    const { admin, base, project, mk } = await setup();
    await mk('Late thing', iso(-3));
    expect((await get(base, admin.token, 'project').expect(400)).body.code).toBe('PROJECT_REQUIRED');
    const r = (await get(base, admin.token, `project?projectId=${project.id}`).expect(200)).body.data;
    expect(r.title).toBe('Project report: Portal');
    expect(r.sections.find((s: { key: string }) => s.key === 'attention').items.map((i: { title: string }) => i.title)).toEqual(['Late thing']);

    const other = await setup();
    await get(base, admin.token, `project?projectId=${other.project.id}`).expect(404);
    const outsider = await signUp(app, 'Outsider');
    await get(base, outsider.token, 'weekly').expect(404);
    await get(base, admin.token, 'nonsense').expect(404);
  });
});
