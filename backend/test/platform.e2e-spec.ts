import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Database } from '../src/database/database.module.js';
import { addMember, auth, createTestApp, resetDb, signUp } from './helpers.js';

describe('Platform owner console (e2e)', () => {
  let app: INestApplication; let db: Database;
  const http = () => request(app.getHttpServer());
  beforeAll(async () => { ({ app, db } = await createTestApp()); });
  afterAll(async () => { delete process.env.PLATFORM_ADMIN_EMAILS; await app.close(); });
  beforeEach(async () => { await resetDb(db); });

  async function owner() {
    const o = await signUp(app, 'Platform Owner', 'Owner Co');
    process.env.PLATFORM_ADMIN_EMAILS = ` someone@else.dev , ${o.email.toUpperCase()} `;
    const login = await http().post('/api/v1/auth/login').send({ email: o.email, password: 'correct-horse-9', portal: 'admin' }).expect(200);
    return { ...o, token: login.body.data.accessToken as string };
  }

  it('is only for the people named in PLATFORM_ADMIN_EMAILS, and hidden from everyone else', async () => {
    const customer = await signUp(app, 'Customer Admin', 'Acme');
    for (const path of ['/api/v1/platform/overview', '/api/v1/platform/organizations']) await http().get(path).set(auth(customer.token)).expect(404);
    await http().get('/api/v1/platform/overview').expect(401);
    const o = await owner();
    const me = (await http().get('/api/v1/auth/me').set(auth(o.token)).expect(200)).body.data;
    expect(me.isSuperAdmin).toBe(true);
    const ov = (await http().get('/api/v1/platform/overview').set(auth(o.token)).expect(200)).body.data;
    expect(ov.organizations).toMatchObject({ total: 2, suspended: 0 });
    expect(ov.users.total).toBe(2);
    expect(ov.services.reminders).toMatchObject({ enabled: false });
    expect(ov.services.aiService).toHaveProperty('reachable');
    // A customer admin still isn't one, even with a token minted before.
    await http().get('/api/v1/platform/organizations').set(auth(customer.token)).expect(404);
  });

  it('lists organizations with counts and admin contacts, never their content', async () => {
    const o = await owner();
    const acme = await signUp(app, 'Customer Admin', 'Acme');
    const proj = (await http().post(`/api/v1/organizations/${acme.orgId}/projects`).set(auth(acme.token)).send({ name: 'Launch' }).expect(201)).body.data;
    await http().post(`/api/v1/organizations/${acme.orgId}/commitments`).set(auth(acme.token)).send({ title: 'Very secret plan', projectId: proj.id }).expect(201);
    const list = (await http().get('/api/v1/platform/organizations?q=acm').set(auth(o.token)).expect(200)).body.data;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Acme', members: 1, openCommitments: 1, meetings: 0, suspendedAt: null, admins: [{ name: 'Customer Admin', email: acme.email }] });
    expect(JSON.stringify(list)).not.toContain('Very secret plan');
    // The platform owner isn't a member, so the organization's own data stays closed to them.
    await http().get(`/api/v1/organizations/${acme.orgId}/commitments`).set(auth(o.token)).expect(404);
  });

  it('suspending blocks every member until restored, and is recorded', async () => {
    const o = await owner();
    const acme = await signUp(app, 'Customer Admin', 'Acme');
    const emp = await addMember(app, acme.orgId, acme.token, 'EMPLOYEE', 'Eli');
    await http().post(`/api/v1/platform/organizations/${acme.orgId}/suspend`).set(auth(o.token)).send({ reason: 'x' }).expect(400);
    const s = (await http().post(`/api/v1/platform/organizations/${acme.orgId}/suspend`).set(auth(o.token)).send({ reason: 'Unpaid invoice' }).expect(200)).body.data;
    expect(s).toMatchObject({ suspendedReason: 'Unpaid invoice' });
    for (const t of [acme.token, emp.token]) {
      expect((await http().get(`/api/v1/organizations/${acme.orgId}/projects`).set(auth(t)).expect(403)).body.code).toBe('ORG_SUSPENDED');
    }
    const me = (await http().get('/api/v1/auth/me').set(auth(emp.token)).expect(200)).body.data;
    expect(me.memberships[0]).toMatchObject({ suspended: true });
    await http().post(`/api/v1/platform/organizations/${acme.orgId}/suspend`).set(auth(o.token)).send({ reason: 'Again' }).expect(403);
    await http().post(`/api/v1/platform/organizations/${acme.orgId}/suspend`).set(auth(acme.token)).send({ reason: 'Self' }).expect(404);
    await http().post(`/api/v1/platform/organizations/${acme.orgId}/restore`).set(auth(o.token)).expect(200);
    await http().get(`/api/v1/organizations/${acme.orgId}/projects`).set(auth(emp.token)).expect(200);
    const { rows } = await (db as unknown as { $client: { query: (q: string) => Promise<{ rows: { action: string }[] }> } }).$client.query("select action from audit_logs where action like 'platform.%' order by created_at");
    expect(rows.map((r) => r.action)).toEqual(['platform.organization_suspended', 'platform.organization_restored']);
  });
});
