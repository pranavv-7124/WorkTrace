import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resolve } from 'node:path';
import type { Database } from '../src/database/database.module.js';
import { addMember, auth, createTestApp, orgWithAdmin, resetDb } from './helpers.js';

type Q = { $client: { query: (q: string, p?: unknown[]) => Promise<{ rows: any[] }> } };

describe('Review center and commitments (e2e)', () => {
  let app: INestApplication; let db: Database;
  beforeAll(async () => { ({ app, db } = await createTestApp()); await resetDb(db); });
  afterAll(async () => { await app.close(); });
  const http = () => request(app.getHttpServer());
  const sqlq = (q: string, p?: unknown[]) => (db as unknown as Q).$client.query(q, p);

  /** Org with a processed meeting and four suggestions inserted the way the worker would. */
  async function setup() {
    const { admin, org } = await orgWithAdmin(app, `R ${Math.random().toString(36).slice(2, 7)}`);
    const base = `/api/v1/organizations/${org.id}`;
    const project = (await http().post(`${base}/projects`).set(auth(admin.token)).send({ name: 'Portal' })).body.data;
    const m = (await http().post(`${base}/meetings`).set(auth(admin.token)).send({ title: 'Standup', projectId: project.id, meetingDate: '2026-12-14T10:00:00Z' })).body.data;
    const up = await http().post(`${base}/meetings/${m.id}/documents`).set(auth(admin.token)).attach('file', resolve(import.meta.dirname, 'fixtures', 'standup.txt'));
    const docId = up.body.data.documents[0].id;
    const userId = (await sqlq('select user_id from organization_members where organization_id = $1', [org.id])).rows[0].user_id;
    const memberId = (await sqlq('select id from organization_members where organization_id = $1', [org.id])).rows[0].id;
    const job = (await sqlq(`insert into ai_processing_jobs (organization_id, meeting_id, requested_by, status, provider) values ($1,$2,$3,'SUCCEEDED','rules') returning id`, [org.id, m.id, userId])).rows[0].id;
    const ins = async (type: string, description: string, evidence: string, line: number, extra: Record<string, unknown> = {}) =>
      (await sqlq(`insert into extracted_items (organization_id, job_id, meeting_id, document_id, type, description, evidence_text, line_number, confidence, owner_text, deadline_expression, deadline_resolved)
                   values ($1,$2,$3,$4,$5,$6,$7,$8,0.8,$9,$10,$11) returning id`,
        [org.id, job, m.id, docId, type, description, evidence, line, extra.owner ?? null, extra.dl ?? null, extra.dlDate ?? null])).rows[0].id as string;
    const items = {
      commit: await ins('COMMITMENT', 'Complete the backend authentication API', 'I will complete the backend authentication API by Friday.', 2, { owner: 'Om', dl: 'by Friday', dlDate: '2026-12-18' }),
      dup: await ins('COMMITMENT', 'Complete the authentication API', 'I will complete the backend authentication API by Friday.', 2),
      decision: await ins('DECISION', 'Use PostgreSQL', 'Database migration will be done before Thursday.', 4),
      blocker: await ins('BLOCKER', 'Waiting on credentials', 'I will integrate the frontend after the API is available.', 3),
    };
    return { admin, org, base, project, m, items, memberId };
  }

  it('lists pending suggestions with counts and shows evidence in context', async () => {
    const { admin, base, items } = await setup();
    const r = (await http().get(`${base}/review`).set(auth(admin.token)).expect(200)).body.data;
    expect(r.counts.PENDING).toBe(4);
    expect(r.items[0]).toMatchObject({ meetingTitle: 'Standup', projectName: 'Portal', documentName: 'standup.txt' });
    const one = (await http().get(`${base}/review/${items.commit}`).set(auth(admin.token)).expect(200)).body.data;
    expect(one.context.find((l: { number: number }) => l.number === 2).text).toContain('I will complete the backend authentication API');
  });

  it('a commitment cannot be confirmed without an owner', async () => {
    const { admin, base, items } = await setup();
    const r = await http().post(`${base}/review/${items.commit}/confirm`).set(auth(admin.token)).send({ title: 'Complete the backend authentication API' }).expect(400);
    expect(r.body.code).toBe('OWNER_REQUIRED');
  });

  it('confirming creates a commitment with history, source evidence and a record of what the reviewer changed', async () => {
    const { admin, base, items, memberId } = await setup();
    const r = (await http().post(`${base}/review/${items.commit}/confirm`).set(auth(admin.token))
      .send({ title: 'Finish the auth API', ownerMemberId: memberId, deadline: '2026-12-18', priority: 'HIGH' }).expect(200)).body.data;
    expect(r.entity).toBe('commitment');
    const c = (await http().get(`${base}/commitments/${r.id}`).set(auth(admin.token)).expect(200)).body.data;
    expect(c).toMatchObject({ title: 'Finish the auth API', status: 'CONFIRMED', priority: 'HIGH', deadline: '2026-12-18', verificationState: 'CONFIRMED_FROM_AI', deadlineExpression: 'by Friday', ownerName: 'Admin' });
    expect(c.history[0]).toMatchObject({ fromStatus: null, toStatus: 'CONFIRMED' });
    expect(c.evidence[0]).toMatchObject({ kind: 'SOURCE_QUOTE', quote: 'I will complete the backend authentication API by Friday.', lineNumber: 2, documentName: 'standup.txt' });
    const item = (await http().get(`${base}/review/${items.commit}`).set(auth(admin.token))).body.data;
    expect(item.reviewStatus).toBe('CONFIRMED');
    expect(item.history[0].changes.title).toEqual({ from: 'Complete the backend authentication API', to: 'Finish the auth API' });
    // a second confirm is refused, so one suggestion can never produce two records
    expect((await http().post(`${base}/review/${items.commit}/confirm`).set(auth(admin.token)).send({ title: 'Again', ownerMemberId: memberId }).expect(409)).body.code).toBe('ALREADY_REVIEWED');
  });

  it('decisions become decision records; blockers are acknowledged', async () => {
    const { admin, base, items } = await setup();
    const d = (await http().post(`${base}/review/${items.decision}/confirm`).set(auth(admin.token)).send({ title: 'Use PostgreSQL for sessions' }).expect(200)).body.data;
    expect(d.entity).toBe('decision');
    const list = (await http().get(`${base}/decisions`).set(auth(admin.token))).body.data;
    expect(list[0]).toMatchObject({ title: 'Use PostgreSQL for sessions', implementationStatus: 'NOT_STARTED', decisionDate: '2026-12-14', meetingTitle: 'Standup' });
    const b = (await http().post(`${base}/review/${items.blocker}/confirm`).set(auth(admin.token)).send({ title: 'Waiting on credentials' }).expect(200)).body.data;
    expect(b).toMatchObject({ entity: null, id: null });
  });

  it('reject, ambiguous (needs a note), reopen and merge', async () => {
    const { admin, base, items } = await setup();
    await http().post(`${base}/review/${items.blocker}/reject`).set(auth(admin.token)).send({ note: 'Not a blocker' }).expect(200);
    await http().post(`${base}/review/${items.blocker}/reopen`).set(auth(admin.token)).expect(200);
    await http().post(`${base}/review/${items.decision}/ambiguous`).set(auth(admin.token)).send({}).expect(400);
    await http().post(`${base}/review/${items.decision}/ambiguous`).set(auth(admin.token)).send({ note: 'Which database?' }).expect(200);
    await http().post(`${base}/review/${items.dup}/merge`).set(auth(admin.token)).send({ targetItemId: items.commit }).expect(200);
    const counts = (await http().get(`${base}/review`).set(auth(admin.token))).body.data.counts;
    expect(counts).toMatchObject({ PENDING: 2, AMBIGUOUS: 1, MERGED: 1 });
    const other = await setup();
    expect((await http().post(`${base}/review/${items.commit}/merge`).set(auth(admin.token)).send({ targetItemId: other.items.commit }).expect(404)).body.code).toBe('ITEM_NOT_FOUND');
  });

  it('employees cannot review; other organizations cannot see suggestions', async () => {
    const { admin, org, base, items } = await setup();
    const emp = await addMember(app, org.id, admin.token, 'EMPLOYEE', 'Employee');
    await http().get(`${base}/review`).set(auth(emp.token)).expect(403);
    await http().post(`${base}/review/${items.commit}/reject`).set(auth(emp.token)).send({}).expect(403);
    const other = await setup();
    await http().get(`${other.base}/review/${items.commit}`).set(auth(other.admin.token)).expect(404);
  });

  it('status follows the allowed moves; blocking needs a reason; the owner can update, others cannot', async () => {
    const { admin, org, base, items, memberId } = await setup();
    const emp = await addMember(app, org.id, admin.token, 'EMPLOYEE', 'Owner Person');
    const empMember = (await sqlq(`select m.id from organization_members m join users u on u.id = m.user_id where u.email = $1`, [emp.email])).rows[0].id;
    const { id } = (await http().post(`${base}/review/${items.commit}/confirm`).set(auth(admin.token)).send({ title: 'Auth API', ownerMemberId: empMember })).body.data;
    expect((await http().post(`${base}/commitments/${id}/status`).set(auth(emp.token)).send({ to: 'BLOCKED' }).expect(400)).body.code).toBe('REASON_REQUIRED');
    await http().post(`${base}/commitments/${id}/status`).set(auth(emp.token)).send({ to: 'IN_PROGRESS' }).expect(201);
    await http().post(`${base}/commitments/${id}/status`).set(auth(emp.token)).send({ to: 'BLOCKED', reason: 'Waiting on credentials' }).expect(201);
    await http().post(`${base}/commitments/${id}/status`).set(auth(emp.token)).send({ to: 'COMPLETED' }).expect(201);
    expect((await http().post(`${base}/commitments/${id}/status`).set(auth(emp.token)).send({ to: 'BLOCKED', reason: 'x' }).expect(400)).body.code).toBe('INVALID_TRANSITION');
    await http().post(`${base}/commitments/${id}/status`).set(auth(emp.token)).send({ to: 'IN_PROGRESS' }).expect(400); // reopening needs a reason
    const c = (await http().get(`${base}/commitments/${id}`).set(auth(emp.token))).body.data;
    expect(c.history.map((h: { toStatus: string }) => h.toStatus)).toEqual(['CONFIRMED', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED']);
    expect(c.completedAt).toBeTruthy();
    // owner cannot move the deadline; a team lead can, and it's logged and counted
    await http().patch(`${base}/commitments/${id}`).set(auth(emp.token)).send({ deadline: '2027-01-10' }).expect(403);
    const after = (await http().patch(`${base}/commitments/${id}`).set(auth(admin.token)).send({ deadline: '2027-01-10', version: c.version }).expect(200)).body.data;
    expect(after).toMatchObject({ deadline: '2027-01-10', deadlineChanges: 1 });
    expect(after.changes[0]).toMatchObject({ field: 'deadline', oldValue: null, newValue: '2027-01-10' });
    expect((await http().patch(`${base}/commitments/${id}`).set(auth(admin.token)).send({ title: 'Stale', version: c.version }).expect(409)).body.code).toBe('STALE_VERSION');
    // an employee outside this work's teams can't see it at all, let alone change it
    const other = await addMember(app, org.id, admin.token, 'EMPLOYEE', 'Someone Else');
    await http().post(`${base}/commitments/${id}/status`).set(auth(other.token)).send({ to: 'IN_PROGRESS', reason: 'x' }).expect(404);
    void memberId;
  });

  it('comments, evidence links, manual commitments, filters and isolation', async () => {
    const { admin, org, base, project, memberId } = await setup();
    const c = (await http().post(`${base}/commitments`).set(auth(admin.token)).send({ title: 'Write the release notes', projectId: project.id, deadline: '2020-01-01' }).expect(201)).body.data;
    expect(c).toMatchObject({ verificationState: 'MANUAL', ownerMemberId: memberId });
    await http().post(`${base}/commitments/${c.id}/comments`).set(auth(admin.token)).send({ body: 'Draft is in the shared folder.' }).expect(201);
    await http().post(`${base}/commitments/${c.id}/evidence`).set(auth(admin.token)).send({ kind: 'LINK', url: 'javascript:alert(1)' }).expect(400);
    const withEv = (await http().post(`${base}/commitments/${c.id}/evidence`).set(auth(admin.token)).send({ kind: 'LINK', url: 'https://example.com/notes', note: 'Draft' }).expect(201)).body.data;
    expect(withEv.comments).toHaveLength(1); expect(withEv.evidence[0]).toMatchObject({ kind: 'LINK', url: 'https://example.com/notes' });
    const overdue = (await http().get(`${base}/commitments?scope=mine&due=overdue`).set(auth(admin.token))).body.data;
    expect(overdue.map((x: { id: string }) => x.id)).toContain(c.id);
    const summary = (await http().get(`${base}/commitments/summary`).set(auth(admin.token))).body.data;
    expect(summary).toMatchObject({ mineOpen: 1, mineOverdue: 1, orgOverdue: 1 });
    const emp = await addMember(app, org.id, admin.token, 'EMPLOYEE', 'Emp Two');
    // the project isn't in this employee's teams, so it doesn't exist for them
    await http().post(`${base}/commitments`).set(auth(emp.token)).send({ title: 'For someone else', projectId: project.id, ownerMemberId: memberId }).expect(404);
    const other = await setup();
    await http().get(`${other.base}/commitments/${c.id}`).set(auth(other.admin.token)).expect(404);
    await http().post(`${other.base}/commitments`).set(auth(other.admin.token)).send({ title: 'Cross', projectId: project.id }).expect(404);
  });
});
