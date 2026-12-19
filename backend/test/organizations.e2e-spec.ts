import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Database } from '../src/database/database.module.js';
import { Mailer } from '../src/mail/mailer.js';
import nodemailer from 'nodemailer';
import { addMember, auth, createTestApp, memberIdOf, resetDb, signUp } from './helpers.js';

describe('Organizations, invitations and tenant isolation (e2e)', () => {
  let app: INestApplication; let db: Database;
  beforeAll(async () => { ({ app, db } = await createTestApp()); await resetDb(db); });
  afterAll(async () => { await app.close(); });
  const http = () => request(app.getHttpServer());
  const q = (text: string, p?: unknown[]) => (db as unknown as { $client: { query: (t: string, p?: unknown[]) => Promise<{ rows: any[] }> } }).$client.query(text, p);

  it('registration creates the founder and the company together; the founder is its admin', async () => {
    const a = await signUp(app, 'Asha', 'Acme Labs');
    const mine = (await http().get('/api/v1/organizations').set(auth(a.token)).expect(200)).body.data;
    expect(mine).toMatchObject([{ id: a.orgId, name: 'Acme Labs', slug: 'acme-labs', role: 'ORG_ADMIN' }]);
    // A founder can open a second workspace; slugs stay unique.
    const o2 = (await http().post('/api/v1/organizations').set(auth(a.token)).send({ name: 'Acme Labs' }).expect(201)).body.data;
    expect(o2.slug).toBe('acme-labs-2');
  });

  it('a user cannot see or change another organization (404, existence not revealed)', async () => {
    const a = await signUp(app, 'Owner A', 'Private Co'); const b = await signUp(app, 'Outsider B');
    expect((await http().get(`/api/v1/organizations/${a.orgId}`).set(auth(b.token)).expect(404)).body.code).toBe('ORG_NOT_FOUND');
    await http().get(`/api/v1/organizations/${a.orgId}/members`).set(auth(b.token)).expect(404);
    await http().patch(`/api/v1/organizations/${a.orgId}`).set(auth(b.token)).send({ name: 'Hacked' }).expect(404);
    await http().post(`/api/v1/organizations/${a.orgId}/invitations`).set(auth(b.token)).send({ email: 'x@example.com', role: 'ORG_ADMIN', displayName: 'X' }).expect(404);
    await http().get(`/api/v1/organizations/${a.orgId}/dashboard`).set(auth(b.token)).expect(404);
    await http().get('/api/v1/organizations/not-a-uuid').set(auth(b.token)).expect(404);
  });

  it("invitation: preview, activation with the invitee's own password, single use, team placement", async () => {
    const admin = await signUp(app, 'Admin', 'Invite Co');
    const base = `/api/v1/organizations/${admin.orgId}`;
    const dept = (await http().post(`${base}/departments`).set(auth(admin.token)).send({ name: 'Engineering' }).expect(201)).body.data;
    const team = (await http().post(`${base}/teams`).set(auth(admin.token)).send({ name: 'Platform', departmentId: dept.id }).expect(201)).body.data;
    const inv = (await http().post(`${base}/invitations`).set(auth(admin.token))
      .send({ email: 'Saniya@Example.com', displayName: 'Saniya Patel', role: 'EMPLOYEE', jobTitle: 'Frontend engineer', teamId: team.id }).expect(201)).body.data;
    expect(inv).toMatchObject({ email: 'saniya@example.com', status: 'PENDING', emailed: false });
    const token = inv.inviteUrl.split('/invite/')[1];
    const preview = (await http().get(`/api/v1/invitations/${token}`).expect(200)).body.data;
    expect(preview).toMatchObject({ organizationName: 'Invite Co', role: 'EMPLOYEE', displayName: 'Saniya Patel', teamName: 'Platform', departmentName: 'Engineering', accountExists: false });
    // weak password refused, then activation signs them in
    expect((await http().post(`/api/v1/auth/activate/${token}`).send({ password: 'short' }).expect(400)).body.code).toBe('VALIDATION_FAILED');
    const s = await http().post(`/api/v1/auth/activate/${token}`).send({ password: 'my-own-pass-42' }).expect(201);
    expect(s.body.data.organizationId).toBe(admin.orgId);
    expect(s.headers['set-cookie']?.[0]).toMatch(/wt_refresh=.*HttpOnly/);
    await http().post(`/api/v1/auth/activate/${token}`).send({ password: 'my-own-pass-42' }).expect(410);
    // they can sign in through the employee portal with the password they chose
    await http().post('/api/v1/auth/login').send({ email: 'saniya@example.com', password: 'my-own-pass-42', portal: 'employee' }).expect(200);
    const me = (await http().get(`${base}/members`).set(auth(admin.token))).body.data.find((m: { email: string }) => m.email === 'saniya@example.com');
    expect(me).toMatchObject({ role: 'EMPLOYEE', jobTitle: 'Frontend engineer', status: 'ACTIVE', teams: [{ name: 'Platform' }] });
    const list = (await http().get(`${base}/invitations`).set(auth(admin.token))).body.data;
    expect(list.find((i: { email: string }) => i.email === 'saniya@example.com').status).toBe('ACCEPTED');
  });

  it('invitations: duplicates, expiry, resend replaces the link, revoke, existing accounts accept by signing in', async () => {
    const admin = await signUp(app, 'Admin', 'Lifecycle Co');
    const base = `/api/v1/organizations/${admin.orgId}`;
    const emp = await addMember(app, admin.orgId, admin.token, 'EMPLOYEE', 'Already Here');
    expect((await http().post(`${base}/invitations`).set(auth(admin.token)).send({ email: emp.email, displayName: 'Again', role: 'EMPLOYEE' }).expect(409)).body.code).toBe('ALREADY_MEMBER');

    const first = (await http().post(`${base}/invitations`).set(auth(admin.token)).send({ email: 'late@example.com', displayName: 'Late', role: 'VIEWER' }).expect(201)).body.data;
    const oldToken = first.inviteUrl.split('/invite/')[1];
    await q("update invitations set expires_at = now() - interval '1 minute' where id = $1", [first.id]);
    expect((await http().get(`/api/v1/invitations/${oldToken}`).expect(410)).body.code).toBe('INVITATION_CLOSED');
    expect((await http().get(`${base}/invitations?status=EXPIRED`).set(auth(admin.token))).body.data.map((i: { email: string }) => i.email)).toEqual(['late@example.com']);
    const resent = (await http().post(`${base}/invitations/${first.id}/resend`).set(auth(admin.token)).expect(200)).body.data;
    const newToken = resent.inviteUrl.split('/invite/')[1];
    expect(newToken).not.toBe(oldToken);
    await http().get(`/api/v1/invitations/${oldToken}`).expect(404);
    await http().get(`/api/v1/invitations/${newToken}`).expect(200);
    await http().delete(`${base}/invitations/${first.id}`).set(auth(admin.token)).expect(204);
    await http().get(`/api/v1/invitations/${newToken}`).expect(410);

    // someone with an account at another company joins with their existing sign-in, not a second account
    const founder = await signUp(app, 'Other Founder');
    const inv = (await http().post(`${base}/invitations`).set(auth(admin.token)).send({ email: founder.email, displayName: 'Other Founder', role: 'MANAGER' }).expect(201)).body.data;
    const t = inv.inviteUrl.split('/invite/')[1];
    expect((await http().get(`/api/v1/invitations/${t}`)).body.data.accountExists).toBe(true);
    expect((await http().post(`/api/v1/auth/activate/${t}`).send({ password: 'another-pass-9' }).expect(409)).body.code).toBe('ACCOUNT_EXISTS');
    const stranger = await signUp(app, 'Stranger');
    expect((await http().post(`/api/v1/invitations/${t}/accept`).set(auth(stranger.token)).expect(403)).body.code).toBe('INVITATION_EMAIL_MISMATCH');
    await http().post(`/api/v1/invitations/${t}/accept`).set(auth(founder.token)).expect(200);
  });

  it('sends the invitation by email when email delivery is configured, and then does not reveal the link', async () => {
    const mailer = app.get(Mailer);
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const sent: { to: string; subject: string; text: string }[] = [];
    const orig = transport.sendMail.bind(transport);
    transport.sendMail = (async (m: never) => { const r = await orig(m); sent.push(JSON.parse((r as { message: string }).message)); return r; }) as never;
    mailer.useTransport(transport);
    try {
      const admin = await signUp(app, 'Mailing Admin', 'Mail Co');
      const inv = (await http().post(`/api/v1/organizations/${admin.orgId}/invitations`).set(auth(admin.token)).send({ email: 'new@example.com', displayName: 'New Person', role: 'EMPLOYEE' }).expect(201)).body.data;
      expect(inv).toMatchObject({ emailed: true }); expect(inv.inviteUrl).toBeUndefined();
      expect(sent[0]).toMatchObject({ subject: 'Mailing Admin invited you to Mail Co on WorkTrace' });
      expect(sent[0].text).toMatch(/\/invite\/[A-Za-z0-9_-]{20,}/);
      const r = await http().post('/api/v1/auth/forgot-password').send({ email: 'new@example.com' }).expect(202);
      expect(r.body.data.devResetUrl).toBeUndefined(); // no account yet: nothing sent, nothing revealed
    } finally { mailer.useTransport(null); }
  });

  it('an employee cannot invite, rename the company, change roles or deactivate anyone', async () => {
    const admin = await signUp(app, 'Admin2', 'Roles Co');
    const base = `/api/v1/organizations/${admin.orgId}`;
    const emp = await addMember(app, admin.orgId, admin.token, 'EMPLOYEE', 'Employee');
    expect((await http().post(`${base}/invitations`).set(auth(emp.token)).send({ email: 'z@example.com', displayName: 'Z', role: 'ORG_ADMIN' }).expect(403)).body.code).toBe('ROLE_REQUIRED');
    await http().patch(base).set(auth(emp.token)).send({ name: 'Nope' }).expect(403);
    const adminId = await memberIdOf(app, admin.orgId, admin.token, admin.email);
    await http().patch(`${base}/members/${adminId}`).set(auth(emp.token)).send({ role: 'VIEWER' }).expect(403);
    await http().post(`${base}/members/${adminId}/deactivate`).set(auth(emp.token)).expect(403);
  });

  it('deactivation blocks access at once and keeps history; reactivation restores it; the last admin is protected', async () => {
    const admin = await signUp(app, 'Solo', 'Solo Co');
    const base = `/api/v1/organizations/${admin.orgId}`;
    const adminId = await memberIdOf(app, admin.orgId, admin.token, admin.email);
    expect((await http().patch(`${base}/members/${adminId}`).set(auth(admin.token)).send({ role: 'MANAGER' }).expect(400)).body.code).toBe('LAST_ADMIN');
    expect((await http().post(`${base}/members/${adminId}/deactivate`).set(auth(admin.token)).expect(400)).body.code).toBe('SELF_DEACTIVATION');

    const emp = await addMember(app, admin.orgId, admin.token, 'EMPLOYEE', 'Leaver');
    const empId = await memberIdOf(app, admin.orgId, admin.token, emp.email);
    await http().get(`${base}/dashboard`).set(auth(emp.token)).expect(200);
    await http().post(`${base}/members/${empId}/deactivate`).set(auth(admin.token)).expect(200);
    expect((await http().get(`${base}/dashboard`).set(auth(emp.token)).expect(403)).body.code).toBe('MEMBERSHIP_DEACTIVATED');
    expect((await http().post('/api/v1/auth/login').send({ email: emp.email, password: 'correct-horse-9', portal: 'employee' }).expect(403)).body.code).toBe('MEMBERSHIP_DEACTIVATED');
    await http().post('/api/v1/auth/refresh').set('Cookie', emp.cookie).expect(401); // their sessions ended too
    expect((await http().post(`${base}/invitations`).set(auth(admin.token)).send({ email: emp.email, displayName: 'Leaver', role: 'EMPLOYEE' }).expect(409)).body.code).toBe('MEMBER_DEACTIVATED');
    await http().post(`${base}/members/${empId}/reactivate`).set(auth(admin.token)).expect(200);
    await http().post('/api/v1/auth/login').send({ email: emp.email, password: 'correct-horse-9', portal: 'employee' }).expect(200);
  });

  it('records administrative actions in the audit log', async () => {
    const admin = await signUp(app, 'Auditor', 'Audit Co');
    const base = `/api/v1/organizations/${admin.orgId}`;
    const emp = await addMember(app, admin.orgId, admin.token, 'EMPLOYEE', 'Audited');
    const empId = await memberIdOf(app, admin.orgId, admin.token, emp.email);
    await http().patch(`${base}/members/${empId}`).set(auth(admin.token)).send({ role: 'MANAGER', permissions: ['INVITE_EMPLOYEES'] }).expect(200);
    await http().post(`${base}/members/${empId}/deactivate`).set(auth(admin.token)).expect(200);
    const { rows } = await q('select action from audit_logs where organization_id = $1 order by created_at', [admin.orgId]);
    expect(rows.map((r: { action: string }) => r.action)).toEqual(['organization.created', 'invitation.created', 'invitation.accepted', 'user.activated', 'member.updated', 'member.deactivated']);
  });
});
