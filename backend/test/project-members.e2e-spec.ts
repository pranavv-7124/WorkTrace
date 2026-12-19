import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Database } from '../src/database/database.module.js';
import { addMember, auth, createTestApp, memberIdOf, resetDb, signUp } from './helpers.js';

describe('Project members (e2e)', () => {
  let app: INestApplication; let db: Database;
  const http = () => request(app.getHttpServer());
  beforeAll(async () => { ({ app, db } = await createTestApp()); });
  afterAll(async () => { await app.close(); });
  beforeEach(async () => { await resetDb(db); });

  async function world() {
    const admin = await signUp(app, 'Ada Founder', 'Northwind');
    const base = `/api/v1/organizations/${admin.orgId}`;
    const post = async (path: string, body: object, token = admin.token) => (await http().post(`${base}${path}`).set(auth(token)).send(body).expect(201)).body.data;
    const eng = await post('/departments', { name: 'Engineering' });
    const sales = await post('/departments', { name: 'Sales' });
    const platform = await post('/teams', { name: 'Platform', departmentId: eng.id });
    const field = await post('/teams', { name: 'Field', departmentId: sales.id });
    const maya = await addMember(app, admin.orgId, admin.token, 'MANAGER', 'Maya Manager', { departmentId: eng.id });
    const eli = await addMember(app, admin.orgId, admin.token, 'EMPLOYEE', 'Eli Employee', { teamId: platform.id });
    const sam = await addMember(app, admin.orgId, admin.token, 'EMPLOYEE', 'Sam Sales', { teamId: field.id });
    const ids = { eli: await memberIdOf(app, admin.orgId, admin.token, eli.email), sam: await memberIdOf(app, admin.orgId, admin.token, sam.email) };
    const portal = await post('/projects', { name: 'Portal', departmentId: eng.id, teamId: platform.id });
    const internal = await post('/projects', { name: 'Internal tools', departmentId: eng.id, teamId: platform.id });
    await post('/commitments', { title: 'Design the pricing page', projectId: portal.id, ownerMemberId: ids.eli });
    return { admin, base, maya, eli, sam, ids, portal, internal };
  }

  it('adding someone from another department gives them that project only, and lets the team assign them', async () => {
    const w = await world();
    await http().get(`${w.base}/projects/${w.portal.id}`).set(auth(w.sam.token)).expect(404);
    const list = (await http().put(`${w.base}/projects/${w.portal.id}/members`).set(auth(w.admin.token)).send({ memberIds: [w.ids.sam] }).expect(200)).body.data;
    expect(list).toEqual([expect.objectContaining({ memberId: w.ids.sam, name: 'Sam Sales', status: 'ACTIVE' })]);

    await http().get(`${w.base}/projects/${w.portal.id}`).set(auth(w.sam.token)).expect(200);
    const samCommitments = (await http().get(`${w.base}/commitments`).set(auth(w.sam.token)).expect(200)).body.data;
    expect(JSON.stringify(samCommitments)).toContain('Design the pricing page');
    await http().get(`${w.base}/projects/${w.internal.id}`).set(auth(w.sam.token)).expect(404);
    const samProjects = (await http().get(`${w.base}/projects`).set(auth(w.sam.token)).expect(200)).body.data.map((p: { name: string }) => p.name);
    expect(samProjects).toEqual(['Portal']);

    // The project's manager can now see and assign Sam on it.
    const created = (await http().post(`${w.base}/commitments`).set(auth(w.maya.token)).send({ title: 'Review the pricing copy', projectId: w.portal.id, ownerMemberId: w.ids.sam }).expect(201)).body.data;
    expect(created.ownerName).toBe('Sam Sales');
  });

  it('managers add only people they can see; removal takes access away at once', async () => {
    const w = await world();
    expect((await http().put(`${w.base}/projects/${w.portal.id}/members`).set(auth(w.maya.token)).send({ memberIds: [w.ids.sam] }).expect(404)).body.code).toBe('MEMBER_NOT_FOUND');
    await http().put(`${w.base}/projects/${w.portal.id}/members`).set(auth(w.admin.token)).send({ memberIds: [w.ids.sam] }).expect(200);
    // Maya can keep or remove someone an admin added, even though she couldn't have added them herself.
    await http().put(`${w.base}/projects/${w.portal.id}/members`).set(auth(w.maya.token)).send({ memberIds: [w.ids.sam, w.ids.eli] }).expect(200);
    await http().put(`${w.base}/projects/${w.portal.id}/members`).set(auth(w.maya.token)).send({ memberIds: [w.ids.eli] }).expect(200);
    await http().get(`${w.base}/projects/${w.portal.id}`).set(auth(w.sam.token)).expect(404);
    const audit = (await http().get(`${w.base}/audit-logs`).set(auth(w.admin.token))).body.data;
    if (Array.isArray(audit)) expect(audit.some((a: { action: string }) => a.action === 'project.members_updated')).toBe(true);
  });

  it('only managers and admins can change the list; nobody outside can read it', async () => {
    const w = await world();
    await http().put(`${w.base}/projects/${w.portal.id}/members`).set(auth(w.eli.token)).send({ memberIds: [] }).expect(403);
    await http().get(`${w.base}/projects/${w.portal.id}/members`).set(auth(w.eli.token)).expect(200);
    await http().get(`${w.base}/projects/${w.portal.id}/members`).set(auth(w.sam.token)).expect(404);
    const rival = await signUp(app, 'Rival', 'Rival Co');
    await http().get(`${w.base}/projects/${w.portal.id}/members`).set(auth(rival.token)).expect(404);
    await http().put(`${w.base}/projects/${w.portal.id}/members`).set(auth(w.admin.token)).send({ memberIds: ['not-a-uuid'] }).expect(400);
    const rivalMember = await memberIdOf(app, rival.orgId, rival.token, rival.email);
    await http().put(`${w.base}/projects/${w.portal.id}/members`).set(auth(w.admin.token)).send({ memberIds: [rivalMember] }).expect(404);
  });

  it('deactivated people cannot be added', async () => {
    const w = await world();
    await http().post(`${w.base}/members/${w.ids.sam}/deactivate`).set(auth(w.admin.token)).expect(200);
    await http().put(`${w.base}/projects/${w.portal.id}/members`).set(auth(w.admin.token)).send({ memberIds: [w.ids.sam] }).expect(404);
  });
});
