import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/main.js';
import { DB, runMigrations, type Database } from '../src/database/database.module.js';
import { sql } from 'drizzle-orm';

export async function createTestApp() {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = configureApp(moduleRef.createNestApplication());
  await app.init();
  const db = app.get<Database>(DB);
  await runMigrations(db);
  return { app, db };
}

export async function resetDb(db: Database) {
  await db.execute(sql`TRUNCATE assistant_actions, job_runs, member_email_settings, assistant_messages, assistant_conversations, department_managers, notification_preferences, notifications, decision_commitments, commitment_dependencies, review_actions, decisions, commitment_evidence, commitment_comments, commitment_changes, commitment_status_history, commitments, extracted_items, ai_processing_jobs, documents, meeting_participants, meetings, projects, team_members, teams, departments, audit_logs, invitations, organization_members, organizations, password_reset_tokens, refresh_tokens, users RESTART IDENTITY CASCADE`);
}

let n = 0;
const cookieOf = (res: request.Response) => (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('wt_refresh='))!.split(';')[0];

/** Public registration: a founder and their company workspace. */
export async function signUp(app: INestApplication, name = 'Test User', companyName?: string) {
  const email = `user${++n}-${Date.now()}@example.com`;
  const res = await request(app.getHttpServer()).post('/api/v1/auth/register')
    .send({ email, password: 'correct-horse-9', displayName: name, companyName: companyName ?? `${name} Company ${n}` }).expect(201);
  return { email, token: res.body.data.accessToken as string, cookie: cookieOf(res), orgId: res.body.data.organizationId as string };
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

export async function orgWithAdmin(app: INestApplication, name = 'Acme') {
  const admin = await signUp(app, 'Admin', name);
  const org = (await request(app.getHttpServer()).get(`/api/v1/organizations/${admin.orgId}`).set(auth(admin.token)).expect(200)).body.data;
  return { admin, org };
}

/** Invite + activate (the invitee sets their own password), returning the new member's session. */
export async function addMember(app: INestApplication, orgId: string, inviterToken: string, role: string, name = 'Member', extra: Record<string, unknown> = {}) {
  const email = `member${++n}-${Date.now()}@example.com`;
  const inv = (await request(app.getHttpServer()).post(`/api/v1/organizations/${orgId}/invitations`).set(auth(inviterToken))
    .send({ email, role, displayName: name, ...extra }).expect(201)).body.data;
  const token = inv.inviteUrl.split('/invite/')[1];
  const res = await request(app.getHttpServer()).post(`/api/v1/auth/activate/${token}`).send({ password: 'correct-horse-9' }).expect(201);
  return { email, token: res.body.data.accessToken as string, cookie: cookieOf(res), invitationId: inv.id as string };
}

export async function memberIdOf(app: INestApplication, orgId: string, token: string, email: string) {
  const list = (await request(app.getHttpServer()).get(`/api/v1/organizations/${orgId}/members`).set(auth(token)).expect(200)).body.data as { id: string; email: string | null }[];
  return list.find((m) => m.email === email)!.id;
}
