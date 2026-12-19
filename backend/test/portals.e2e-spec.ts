import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Database } from '../src/database/database.module.js';
import { addMember, auth, createTestApp, memberIdOf, resetDb, signUp } from './helpers.js';

type Q = { $client: { query: (q: string, p?: unknown[]) => Promise<{ rows: any[] }> } };
const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/**
 * One company, two departments:
 *   Engineering (managed by Maya) → Platform team: Eli, Pia   → project "Portal"
 *   Sales (no manager)            → Field team:    Sam        → project "Deals"
 * plus Cora, a co-founder manager with org-wide access.
 */
describe('Three portals, role dashboards and scope (e2e)', () => {
  let app: INestApplication; let db: Database;
  const http = () => request(app.getHttpServer());
  const sqlq = (q: string, p?: unknown[]) => (db as unknown as Q).$client.query(q, p);
  let w: Awaited<ReturnType<typeof world>>;

  async function world() {
    const admin = await signUp(app, 'Ada Founder', 'Northwind');
    const base = `/api/v1/organizations/${admin.orgId}`;
    const post = async (path: string, body: object, token = admin.token, code = 201) => (await http().post(`${base}${path}`).set(auth(token)).send(body).expect(code)).body.data;
    const eng = await post('/departments', { name: 'Engineering' });
    const sales = await post('/departments', { name: 'Sales' });
    const platform = await post('/teams', { name: 'Platform', departmentId: eng.id });
    const field = await post('/teams', { name: 'Field', departmentId: sales.id });
    const maya = await addMember(app, admin.orgId, admin.token, 'MANAGER', 'Maya Manager', { departmentId: eng.id });
    const cora = await addMember(app, admin.orgId, admin.token, 'MANAGER', 'Cora Cofounder', { permissions: ['ORG_WIDE_ACCESS'] });
    const eli = await addMember(app, admin.orgId, admin.token, 'EMPLOYEE', 'Eli Employee', { teamId: platform.id });
    const pia = await addMember(app, admin.orgId, admin.token, 'EMPLOYEE', 'Pia Platform', { teamId: platform.id });
    const sam = await addMember(app, admin.orgId, admin.token, 'EMPLOYEE', 'Sam Sales', { teamId: field.id });
    const id = (u: { email: string }) => memberIdOf(app, admin.orgId, admin.token, u.email);
    const [mayaId, eliId, piaId, samId] = [await id(maya), await id(eli), await id(pia), await id(sam)];
    const portal = await post('/projects', { name: 'Portal', departmentId: eng.id, teamId: platform.id });
    const deals = await post('/projects', { name: 'Deals', departmentId: sales.id, teamId: field.id });
    const c = (title: string, projectId: string, owner: string, deadline: string) => post('/commitments', { title, projectId, ownerMemberId: owner, deadline });
    const login = await c('Build the login page', portal.id, eliId, iso(3));
    const api = await c('Ship the session API', portal.id, piaId, iso(-2));
    const deal = await c('Close the Q4 renewal', deals.id, samId, iso(-4));
    // Portal work waits on a Sales item: risk must flow across teams without revealing the Sales title.
    await post('/dependencies', { fromCommitmentId: login.id, toCommitmentId: deal.id });
    return { admin, base, eng, sales, platform, field, maya, cora, eli, pia, sam, mayaId, eliId, piaId, samId, portal, deals, login, api, deal };
  }

  beforeAll(async () => { ({ app, db } = await createTestApp()); await resetDb(db); w = await world(); });
  afterAll(async () => { await app.close(); });

  const get = (token: string, path: string, code = 200) => http().get(`${w.base}${path}`).set(auth(token)).expect(code).then((r) => r.body);
  const loginAs = (email: string, portal: string) => http().post('/api/v1/auth/login').send({ email, password: 'correct-horse-9', portal });

  describe('sign-in portals', () => {
    it('each portal admits only its roles, after the password is checked', async () => {
      expect((await loginAs(w.admin.email, 'admin').expect(200)).body.data.organizationId).toBe(w.admin.orgId);
      expect((await loginAs(w.maya.email, 'manager').expect(200)).body.data.organizationId).toBe(w.admin.orgId);
      expect((await loginAs(w.eli.email, 'employee').expect(200)).body.data.organizationId).toBe(w.admin.orgId);

      const wrong = (await loginAs(w.eli.email, 'admin').expect(403)).body;
      expect(wrong).toMatchObject({ code: 'PORTAL_MISMATCH', portals: ['employee'] });
      expect(wrong.detail).toBe("This account doesn't have admin access. Use the Employee login.");
      expect((await loginAs(w.eli.email, 'manager').expect(403)).body.code).toBe('PORTAL_MISMATCH');
      expect((await loginAs(w.maya.email, 'admin').expect(403)).body.portals).toEqual(['manager']);
      expect((await loginAs(w.admin.email, 'employee').expect(403)).body.portals).toEqual(['admin']);
      // A wrong password never learns anything about portals.
      const bad = await http().post('/api/v1/auth/login').send({ email: w.eli.email, password: 'wrong-pass-123', portal: 'admin' }).expect(401);
      expect(bad.body.code).toBe('INVALID_CREDENTIALS');
      await http().post('/api/v1/auth/login').send({ email: w.eli.email, password: 'x', portal: 'superuser' }).expect(400);
    });

    it('there is no public sign-up for managers or employees: registering always creates a new, separate company', async () => {
      const r = await http().post('/api/v1/auth/register').send({ email: 'sneaky@example.com', password: 'correct-horse-9', displayName: 'Sneaky', companyName: 'Northwind' }).expect(201);
      const mine = (await http().get('/api/v1/organizations').set(auth(r.body.data.accessToken))).body.data;
      expect(mine).toHaveLength(1); expect(mine[0].id).not.toBe(w.admin.orgId);
      await http().get(`${w.base}/projects`).set(auth(r.body.data.accessToken)).expect(404);
    });

    it("the platform super admin flag is not an organization role", async () => {
      const ops = await signUp(app, 'Platform Ops');
      await sqlq('update users set is_super_admin = true where email = $1', [ops.email]);
      const fresh = (await http().post('/api/v1/auth/login').send({ email: ops.email, password: 'correct-horse-9' }).expect(200)).body.data.accessToken;
      await http().get(`${w.base}/dashboard`).set(auth(fresh)).expect(404);
    });
  });

  describe('admin', () => {
    it('sees the whole company on an admin dashboard', async () => {
      const d = (await get(w.admin.token, '/dashboard')).data;
      expect(d.kind).toBe('admin');
      expect(d.people).toMatchObject({ admins: 1, managers: 2, employees: 3, deactivated: 0, pendingInvitations: 0 });
      expect(d.departments.map((x: { name: string; managers: string[] }) => [x.name, x.managers])).toEqual([['Engineering', ['Maya Manager']], ['Sales', []]]);
      expect(d.commitments).toMatchObject({ open: 3, overdue: 2 });
      expect(d.highRisk.map((x: { title: string }) => x.title).sort()).toEqual(['Close the Q4 renewal', 'Ship the session API']);
      expect(d.activity.length).toBeGreaterThan(0);
    });
  });

  describe('manager', () => {
    it('sees only their departments, teams, people and work', async () => {
      const t = w.maya.token;
      expect((await get(t, '/departments')).data.map((x: { name: string }) => x.name)).toEqual(['Engineering']);
      expect((await get(t, '/teams')).data.map((x: { name: string }) => x.name)).toEqual(['Platform']);
      expect((await get(t, '/projects')).data.map((x: { name: string }) => x.name)).toEqual(['Portal']);
      expect((await get(t, '/members')).data.map((x: { displayName: string }) => x.displayName)).toEqual(['Eli Employee', 'Maya Manager', 'Pia Platform']);
      expect((await get(t, '/commitments')).data.map((x: { title: string }) => x.title).sort()).toEqual(['Build the login page', 'Ship the session API']);
      await get(t, `/projects/${w.deals.id}`, 404);
      await get(t, `/commitments/${w.deal.id}`, 404);
      await get(t, `/analytics?projectId=${w.deals.id}`, 404);
      const a = (await get(t, '/analytics?days=30')).data;
      expect(a.totals.open).toBe(2);
      expect(a.projects.map((p: { name: string }) => p.name)).toEqual(['Portal']);
      const overdue = (await get(t, '/reports/overdue')).data;
      expect(overdue.sections.flatMap((s: { items: { title: string }[] }) => s.items.map((i) => i.title))).toEqual(['Ship the session API']);
    });

    it('sees cross-team risk without seeing the other team’s work', async () => {
      const g = (await get(w.maya.token, '/graph?show=all')).data;
      expect(g.nodes.map((n: { title: string }) => n.title).sort()).toEqual(['Build the login page', 'Ship the session API']);
      expect(g.edges).toEqual([]);
      const login = g.nodes.find((n: { title: string }) => n.title === 'Build the login page');
      const reason = login.risk.indicators.map((i: { reason: string }) => i.reason).join(' ');
      expect(reason).toMatch(/^Work in another team/); expect(reason).not.toMatch(/Q4 renewal/);
      const links = (await get(w.maya.token, `/commitments/${w.login.id}/links`)).data;
      expect(links.upstream).toEqual([]);
    });

    it('gets a manager dashboard for their team', async () => {
      const d = (await get(w.maya.token, '/dashboard')).data;
      expect(d.kind).toBe('manager');
      expect(d.team.map((m: { name: string }) => m.name).sort()).toEqual(['Eli Employee', 'Pia Platform']);
      expect(d.commitments).toMatchObject({ open: 2, overdue: 1 });
      expect(d.overdue.map((x: { title: string }) => x.title)).toEqual(['Ship the session API']);
      expect(d.atRiskFromDependencies.map((x: { title: string }) => x.title)).toEqual(['Build the login page']);
      expect(JSON.stringify(d)).not.toMatch(/Q4 renewal|Sam Sales/);
    });

    it('assigns and creates work only inside their scope', async () => {
      const t = w.maya.token;
      await http().post(`${w.base}/commitments`).set(auth(t)).send({ title: 'For Eli', projectId: w.portal.id, ownerMemberId: w.eliId }).expect(201);
      expect((await http().post(`${w.base}/commitments`).set(auth(t)).send({ title: 'For Sam', projectId: w.portal.id, ownerMemberId: w.samId }).expect(404)).body.code).toBe('MEMBER_NOT_FOUND');
      await http().post(`${w.base}/commitments`).set(auth(t)).send({ title: 'In Deals', projectId: w.deals.id }).expect(404);
      expect((await http().post(`${w.base}/projects`).set(auth(t)).send({ name: 'Sales tool', departmentId: w.sales.id }).expect(403)).body.code).toBe('OUTSIDE_SCOPE');
      const mine = (await http().post(`${w.base}/projects`).set(auth(t)).send({ name: 'Mobile', departmentId: w.eng.id }).expect(201)).body.data;
      expect(mine.name).toBe('Mobile');
      expect((await http().post(`${w.base}/departments`).set(auth(t)).send({ name: 'Ops' }).expect(403)).body.code).toBe('PERMISSION_REQUIRED');
      await http().patch(`${w.base}/members/${w.eliId}`).set(auth(t)).send({ role: 'VIEWER' }).expect(403);
      await http().get(`${w.base}/review`).set(auth(t)).expect(200);
    });

    it('invites employees only when an admin allows it, only into their own teams', async () => {
      const t = w.maya.token;
      const body = { email: 'newhire@example.com', displayName: 'New Hire', role: 'EMPLOYEE', teamId: w.platform.id };
      expect((await http().post(`${w.base}/invitations`).set(auth(t)).send(body).expect(403)).body.code).toBe('PERMISSION_REQUIRED');
      await http().patch(`${w.base}/members/${w.mayaId}`).set(auth(w.admin.token)).send({ permissions: ['INVITE_EMPLOYEES'] }).expect(200);
      expect((await http().post(`${w.base}/invitations`).set(auth(t)).send({ ...body, role: 'MANAGER' }).expect(403)).body.code).toBe('ROLE_NOT_ALLOWED');
      expect((await http().post(`${w.base}/invitations`).set(auth(t)).send({ ...body, teamId: w.field.id }).expect(404)).body.code).toBe('TEAM_NOT_FOUND');
      expect((await http().post(`${w.base}/invitations`).set(auth(t)).send({ ...body, teamId: undefined }).expect(400)).body.code).toBe('TEAM_REQUIRED');
      expect((await http().post(`${w.base}/invitations`).set(auth(t)).send({ ...body, permissions: ['ORG_WIDE_ACCESS'] }).expect(403)).body.code).toBe('PERMISSION_REQUIRED');
      const inv = (await http().post(`${w.base}/invitations`).set(auth(t)).send(body).expect(201)).body.data;
      await http().post(`/api/v1/auth/activate/${inv.inviteUrl.split('/invite/')[1]}`).send({ password: 'new-hire-pass-1' }).expect(201);
      expect((await get(t, '/members')).data.map((m: { displayName: string }) => m.displayName)).toContain('New Hire');
      // invitations they sent or that placed someone in their teams, never other departments'
      const emails = (await get(t, '/invitations')).data.map((i: { email: string }) => i.email);
      expect(emails).toEqual(expect.arrayContaining(['newhire@example.com', w.eli.email, w.pia.email]));
      expect(emails).not.toContain(w.sam.email);
    });

    it('a co-founder with org-wide access sees everything but still cannot manage people', async () => {
      expect((await get(w.cora.token, '/projects')).data.map((x: { name: string }) => x.name).sort()).toEqual(['Deals', 'Mobile', 'Portal']);
      await get(w.cora.token, `/commitments/${w.deal.id}`);
      await http().post(`${w.base}/members/${w.samId}/deactivate`).set(auth(w.cora.token)).expect(403);
      expect((await get(w.cora.token, '/dashboard')).data.kind).toBe('manager');
    });
  });

  describe('employee', () => {
    it('gets an employee dashboard of their own work', async () => {
      const d = (await get(w.eli.token, '/dashboard')).data;
      expect(d.kind).toBe('employee');
      expect(d.commitments).toMatchObject({ open: 2 });
      expect(d.upcoming.map((x: { title: string }) => x.title)).toContain('Build the login page');
      expect(d.inProgress.map((x: { title: string }) => x.title)).toContain('Build the login page');
      expect(d.waiting.map((x: { title: string }) => x.title)).toEqual(['Build the login page']);
      expect(d.waiting[0].reason).toMatch(/work in another team/i);
      expect(d.teams.map((t: { name: string }) => t.name)).toEqual(['Platform']);
      expect(d.projects.map((p: { name: string }) => p.name)).toContain('Portal');
      expect(JSON.stringify(d)).not.toMatch(/Q4 renewal|Deals/);
    });

    it('updates their own work: status, blocker, comments and evidence', async () => {
      const t = w.eli.token; const p = `${w.base}/commitments/${w.login.id}`;
      await http().post(`${p}/status`).set(auth(t)).send({ to: 'IN_PROGRESS' }).expect(201);
      expect((await http().post(`${p}/status`).set(auth(t)).send({ to: 'BLOCKED' }).expect(400)).body.code).toBeTruthy(); // a blocker needs a reason
      await http().post(`${p}/status`).set(auth(t)).send({ to: 'BLOCKED', reason: 'Waiting on the renewal terms' }).expect(201);
      await http().post(`${p}/comments`).set(auth(t)).send({ body: 'Mock-ups are in Figma.' }).expect(201);
      await http().post(`${p}/evidence`).set(auth(t)).send({ kind: 'LINK', url: 'https://example.com/pr/12', note: 'Pull request' }).expect(201);
      // the manager sees the update on their dashboard
      const d = (await get(w.maya.token, '/dashboard')).data;
      expect(d.updates.slice(0, 2).map((u: { kind: string; actorName: string }) => [u.kind, u.actorName])).toEqual([['COMMENT', 'Eli Employee'], ['STATUS', 'Eli Employee']]);
      expect(d.blocked.map((x: { title: string; blockedReason: string }) => [x.title, x.blockedReason])).toEqual([['Build the login page', 'Waiting on the renewal terms']]);
      // blocked work stays on the employee's own list
      expect((await get(w.eli.token, '/dashboard')).data.inProgress.map((x: { title: string; status: string }) => [x.title, x.status])).toContainEqual(['Build the login page', 'BLOCKED']);
    });

    it("can read team work but not change a teammate's commitment or reassign work", async () => {
      const t = w.eli.token;
      await get(t, `/commitments/${w.api.id}`);
      expect((await http().post(`${w.base}/commitments/${w.api.id}/status`).set(auth(t)).send({ to: 'IN_PROGRESS' }).expect(403)).body.code).toBe('NOT_OWNER');
      expect((await http().post(`${w.base}/commitments`).set(auth(t)).send({ title: 'For Pia', projectId: w.portal.id, ownerMemberId: w.piaId }).expect(403)).body.code).toBe('ROLE_REQUIRED');
      await http().post(`${w.base}/commitments`).set(auth(t)).send({ title: 'My own follow-up', projectId: w.portal.id }).expect(201);
    });

    it("can't reach another team's work, other people's private details, or manager and admin tools", async () => {
      const t = w.eli.token;
      await get(t, `/commitments/${w.deal.id}`, 404);
      await get(t, `/projects/${w.deals.id}`, 404);
      expect((await get(t, '/commitments')).data.map((x: { title: string }) => x.title)).not.toContain('Close the Q4 renewal');
      const people = (await get(t, '/members')).data as { displayName: string; email: string | null; permissions?: unknown }[];
      expect(people.map((x) => x.displayName)).not.toContain('Sam Sales');
      expect(people.find((x) => x.displayName === 'Pia Platform')!.email).toBeNull();
      expect(people.find((x) => x.displayName === 'Eli Employee')!.email).toBe(w.eli.email);
      expect(people.every((x) => x.permissions === undefined)).toBe(true);
      for (const path of ['/review', '/analytics', '/reports/weekly', '/graph', '/risks', '/invitations']) await get(t, path, 403);
      await http().post(`${w.base}/projects`).set(auth(t)).send({ name: 'Nope', teamId: w.platform.id }).expect(403);
      await http().put(`${w.base}/teams/${w.platform.id}/members`).set(auth(t)).send({ memberIds: [] }).expect(403);
      await http().patch(w.base).set(auth(t)).send({ name: 'Mine now' }).expect(403);
    });

    it('cannot widen their view through request parameters', async () => {
      const t = w.eli.token;
      expect((await get(t, `/commitments?projectId=${w.deals.id}`)).data).toEqual([]);
      expect((await get(t, `/commitments?ownerMemberId=${w.samId}`)).data).toEqual([]);
      expect((await get(t, `/decisions?projectId=${w.deals.id}`)).data).toEqual([]);
      expect((await get(t, `/meetings?projectId=${w.deals.id}`)).data).toEqual([]);
      const other = await signUp(app, 'Rival', 'Rival Inc');
      await http().get(`/api/v1/organizations/${other.orgId}/dashboard`).set(auth(t)).expect(404);
      await http().get(`/api/v1/organizations/${other.orgId}/commitments`).set(auth(t)).expect(404);
    });
  });
});
