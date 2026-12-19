import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resolve } from 'node:path';
import type { Database } from '../src/database/database.module.js';
import { addMember, auth, createTestApp, orgWithAdmin, resetDb } from './helpers.js';

describe('Processing requests (e2e)', () => {
  let app: INestApplication; let db: Database;
  beforeAll(async () => { ({ app, db } = await createTestApp()); await resetDb(db); });
  afterAll(async () => { await app.close(); });
  const http = () => request(app.getHttpServer());

  async function meeting() {
    const { admin, org } = await orgWithAdmin(app, `P ${Math.random().toString(36).slice(2, 7)}`);
    const base = `/api/v1/organizations/${org.id}`;
    const project = (await http().post(`${base}/projects`).set(auth(admin.token)).send({ name: 'Portal' })).body.data;
    const m = (await http().post(`${base}/meetings`).set(auth(admin.token)).send({ title: 'Planning', projectId: project.id, meetingDate: '2026-12-14T10:00:00Z' })).body.data;
    return { admin, org, base, m };
  }

  it('refuses to process a meeting without a transcript', async () => {
    const { admin, base, m } = await meeting();
    expect((await http().post(`${base}/meetings/${m.id}/process`).set(auth(admin.token)).send({}).expect(409)).body.code).toBe('NO_TRANSCRIPT');
  });

  it('queues a job, marks the meeting as processing and refuses a second concurrent job', async () => {
    const { admin, base, m } = await meeting();
    await http().post(`${base}/meetings/${m.id}/documents`).set(auth(admin.token)).attach('file', resolve(import.meta.dirname, 'fixtures', 'standup.txt')).expect(201);
    const job = (await http().post(`${base}/meetings/${m.id}/process`).set(auth(admin.token)).send({ provider: 'rules' }).expect(202)).body.data;
    expect(job).toMatchObject({ status: 'QUEUED', requestedProvider: 'rules' });
    expect((await http().get(`${base}/meetings/${m.id}`).set(auth(admin.token))).body.data.status).toBe('PROCESSING');
    expect((await http().post(`${base}/meetings/${m.id}/process`).set(auth(admin.token)).send({}).expect(409)).body.code).toBe('ALREADY_PROCESSING');
    expect((await http().get(`${base}/meetings/${m.id}/processing`).set(auth(admin.token)).expect(200)).body.data.id).toBe(job.id);
    expect((await http().get(`${base}/meetings/${m.id}/extracted-items`).set(auth(admin.token)).expect(200)).body.data).toEqual([]);
  });

  it('only team leads and above can start processing; another org cannot see the job', async () => {
    const { admin, org, base, m } = await meeting();
    const emp = await addMember(app, org.id, admin.token, 'EMPLOYEE', 'Employee');
    await http().post(`${base}/meetings/${m.id}/process`).set(auth(emp.token)).send({}).expect(403);
    const other = await meeting();
    await http().get(`${base}/meetings/${m.id}/processing`).set(auth(other.admin.token)).expect(404);
    await http().get(`${other.base}/meetings/${m.id}/extracted-items`).set(auth(other.admin.token)).expect(404);
  });
});
