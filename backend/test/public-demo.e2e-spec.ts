import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import type { Database } from '../src/database/database.module.js';
import { env } from '../src/config/env.js';
import nodemailer from 'nodemailer';
import { Mailer } from '../src/mail/mailer.js';
import { auth, createTestApp, resetDb, signUp } from './helpers.js';

type Q = { $client: { query: (q: string, p?: unknown[]) => Promise<{ rows: any[] }> } };
const AI_PORT = 8011;

/**
 * The hosted setup end to end: no always-running worker; the API asks a real AI service process to work
 * through the queue (AI_TRIGGER=on), the public demo is opened without an account, and the daily job resets it.
 */
describe('Public demo and serverless hosting (e2e)', () => {
  let app: INestApplication; let db: Database; let ai: ChildProcess;
  const http = () => request(app.getHttpServer());
  const sqlq = (q: string, p?: unknown[]) => (db as unknown as Q).$client.query(q, p);
  const saved = { DEMO_PUBLIC: env.DEMO_PUBLIC, AI_TRIGGER: env.AI_TRIGGER, CRON_SECRET: env.CRON_SECRET };

  beforeAll(async () => {
    const python = process.env.WT_PYTHON ?? resolve(import.meta.dirname, '../../ai-service/.venv/bin/python');
    ai = spawn(python, ['-m', 'uvicorn', 'app.main:app', '--port', String(AI_PORT)], {
      cwd: resolve(import.meta.dirname, '../../ai-service'),
      env: { ...process.env, DB_NAME: 'worktrace_test', WORKER_ENABLED: 'false', LLM_PROVIDER: 'none', AI_DB_PASSWORD: process.env.AI_DB_PASSWORD ?? 'devpass_ai' },
      stdio: 'ignore',
    });
    process.env.AI_SERVICE_URL = `http://127.0.0.1:${AI_PORT}`;
    process.env.DEMO_WAIT_MS = '40000';
    ({ app, db } = await createTestApp());
    await resetDb(db);
    for (let i = 0; i < 60; i++) {
      if (await fetch(`http://127.0.0.1:${AI_PORT}/health`).then((r) => r.ok).catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    Object.assign(env, { AI_TRIGGER: 'on', CRON_SECRET: 'cron-secret-for-tests-0123456789' });
  }, 30_000);

  afterAll(async () => {
    Object.assign(env, saved);
    process.env.DEMO_WAIT_MS = '1500'; delete process.env.AI_SERVICE_URL;
    ai?.kill();
    await app.close();
  });

  it('is closed unless DEMO_PUBLIC is on', async () => {
    env.DEMO_PUBLIC = 'off';
    expect((await http().get('/api/v1/auth/demo').expect(200)).body.data.available).toBe(false);
    await http().post('/api/v1/auth/demo').send({ portal: 'admin' }).expect(404);
  });

  it('opens each portal as its fictional person, with that role and scope only', async () => {
    env.DEMO_PUBLIC = 'on';
    const info = (await http().get('/api/v1/auth/demo').expect(200)).body.data;
    expect(info).toMatchObject({ available: true, personas: { admin: { name: 'Aditi Verma' }, manager: { name: 'Neha Kapoor' }, employee: { name: 'Arjun Rao' } } });
    await http().post('/api/v1/auth/demo').send({ portal: 'owner' }).expect(400);
    await http().post('/api/v1/auth/demo').send({ portal: 'admin', organizationId: 'x' }).expect(400);

    const admin = await http().post('/api/v1/auth/demo').send({ portal: 'admin' }).expect(200);
    expect(admin.headers['set-cookie']?.[0]).toMatch(/^wt_refresh=.*HttpOnly/i);
    const orgId = admin.body.data.organizationId as string;
    const commitments = (await http().get(`/api/v1/organizations/${orgId}/commitments`).set(auth(admin.body.data.accessToken)).expect(200)).body.data;
    expect(commitments.length).toBeGreaterThan(3); // real extraction by the AI service, kicked by the API

    const role = async (token: string) => (await http().get('/api/v1/auth/me').set(auth(token)).expect(200)).body.data.memberships.find((m: { organizationId: string }) => m.organizationId === orgId);
    expect((await role(admin.body.data.accessToken))).toMatchObject({ role: 'ORG_ADMIN' });
    const manager = (await http().post('/api/v1/auth/demo').send({ portal: 'manager' }).expect(200)).body.data;
    const employee = (await http().post('/api/v1/auth/demo').send({ portal: 'employee' }).expect(200)).body.data;
    expect(manager.organizationId).toBe(orgId); expect(employee.organizationId).toBe(orgId); // one shared demo, not one per click
    expect(await role(manager.accessToken)).toMatchObject({ role: 'MANAGER' });
    expect(await role(employee.accessToken)).toMatchObject({ role: 'EMPLOYEE' });
    // The employee sees less than the admin; and no demo person can see a real company.
    const mine = (await http().get(`/api/v1/organizations/${orgId}/commitments`).set(auth(employee.accessToken)).expect(200)).body.data;
    expect(mine.length).toBeLessThan(commitments.length);
    const real = await signUp(app, 'Real Admin', 'Real Co');
    await http().get(`/api/v1/organizations/${real.orgId}/projects`).set(auth(employee.accessToken)).expect(404);
    await http().get(`/api/v1/organizations/${orgId}/projects`).set(auth(real.token)).expect(404);
    // Its people can't be signed into with a password, and the shared demo can't be deleted.
    const { rows } = await sqlq("select email from users where email like '%@demo.invalid' and status = 'ACTIVE'");
    expect(rows).toHaveLength(3);
    for (const r of rows) await http().post('/api/v1/auth/login').send({ email: r.email, password: 'correct-horse-9' }).expect(401);
    expect((await http().delete(`/api/v1/organizations/${orgId}/demo`).set(auth(admin.body.data.accessToken)).expect(400)).body.code).toBe('SHARED_DEMO');
  }, 90_000);

  it('the daily job needs its secret, then sends reminders and rebuilds the demo from scratch', async () => {
    env.DEMO_PUBLIC = 'on';
    const before = (await http().post('/api/v1/auth/demo').send({ portal: 'admin' }).expect(200)).body.data;
    await http().post(`/api/v1/organizations/${before.organizationId}/projects`).set(auth(before.accessToken)).send({ name: 'Visitor scribble' }).expect(201);

    await http().get('/api/v1/internal/cron').expect(403);
    await http().get('/api/v1/internal/cron').set('Authorization', 'Bearer wrong').expect(403);
    const r = (await http().get('/api/v1/internal/cron').set('Authorization', `Bearer ${env.CRON_SECRET}`).expect(200)).body.data;
    expect(r.reminders).toBeDefined();
    expect(r.demo.organizationId).not.toBe(before.organizationId);

    const after = (await http().post('/api/v1/auth/demo').send({ portal: 'admin' }).expect(200)).body.data;
    expect(after.organizationId).toBe(r.demo.organizationId);
    const names = (await http().get(`/api/v1/organizations/${after.organizationId}/projects`).set(auth(after.accessToken)).expect(200)).body.data.map((p: { name: string }) => p.name);
    expect(names).not.toContain('Visitor scribble');
    // Old sessions point at an organization that no longer exists; the old people are gone.
    await http().get(`/api/v1/organizations/${before.organizationId}/projects`).set(auth(before.accessToken)).expect(404);
    expect((await sqlq('select count(*)::int n from organizations where id = $1', [before.organizationId])).rows[0].n).toBe(0);
    expect((await sqlq("select count(*)::int n from users where email like $1", [`%.${before.organizationId.slice(0, 8)}@demo.invalid`])).rows[0].n).toBe(0);
  }, 120_000);

  it('never sends email from the demo, even with email delivery switched on', async () => {
    env.DEMO_PUBLIC = 'on';
    const mailer = app.get(Mailer);
    const sent: string[] = [];
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const orig = transport.sendMail.bind(transport);
    transport.sendMail = (async (m: { to: string }) => { sent.push(m.to); return orig(m as never); }) as never;
    mailer.useTransport(transport);
    try {
      const admin = (await http().post('/api/v1/auth/demo').send({ portal: 'admin' }).expect(200)).body.data;
      const inv = (await http().post(`/api/v1/organizations/${admin.organizationId}/invitations`).set(auth(admin.accessToken))
        .send({ email: 'someone.real@example.com', displayName: 'Someone', role: 'EMPLOYEE' }).expect(201)).body.data;
      expect(inv.emailed).toBe(false);
      expect(inv.inviteUrl).toMatch(/\/invite\//); // shown to the visitor instead
      await http().post('/api/v1/auth/forgot-password').send({ email: (await sqlq("select email from users where email like 'neha.%@demo.invalid' limit 1")).rows[0].email }).expect(202);
      expect(sent).toEqual([]);
      // A real company still gets its invitations by email.
      const real = await signUp(app, 'Real Mailer', 'Mail Works Co');
      const ok = (await http().post(`/api/v1/organizations/${real.orgId}/invitations`).set(auth(real.token))
        .send({ email: 'colleague@example.com', displayName: 'Colleague', role: 'EMPLOYEE' }).expect(201)).body.data;
      expect(ok.emailed).toBe(true);
      expect(sent).toEqual(['colleague@example.com']);
    } finally { mailer.useTransport(null); }
  }, 60_000);

  it('the daily job is switched off entirely without CRON_SECRET', async () => {
    env.CRON_SECRET = undefined;
    await http().get('/api/v1/internal/cron').set('Authorization', 'Bearer anything').expect(404);
  });
});
