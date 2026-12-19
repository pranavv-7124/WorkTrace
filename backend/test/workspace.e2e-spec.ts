import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { resolve } from 'node:path';
import type { Database } from '../src/database/database.module.js';
import { addMember, auth, createTestApp, orgWithAdmin, resetDb } from './helpers.js';

const fx = (f: string) => resolve(import.meta.dirname, 'fixtures', f);

describe('Structure, projects, meetings and uploads (e2e)', () => {
  let app: INestApplication; let db: Database;
  beforeAll(async () => { ({ app, db } = await createTestApp()); await resetDb(db); });
  afterAll(async () => { await app.close(); });
  const http = () => request(app.getHttpServer());

  async function setup() {
    const { admin, org } = await orgWithAdmin(app, `Org ${Math.random().toString(36).slice(2, 7)}`);
    const base = `/api/v1/organizations/${org.id}`;
    const dept = (await http().post(`${base}/departments`).set(auth(admin.token)).send({ name: 'Engineering' }).expect(201)).body.data;
    const project = (await http().post(`${base}/projects`).set(auth(admin.token)).send({ name: 'Customer Portal', departmentId: dept.id, targetDate: '2027-03-31' }).expect(201)).body.data;
    const meeting = (await http().post(`${base}/meetings`).set(auth(admin.token)).send({
      title: 'Sprint planning', projectId: project.id, meetingDate: '2026-12-14T10:00:00+05:30', timezone: 'Asia/Kolkata',
      participants: [{ displayName: 'Om' }],
    }).expect(201)).body.data;
    return { admin, org, base, dept, project, meeting };
  }

  it('creates departments and teams, rejects duplicate names case-insensitively', async () => {
    const { admin, base, dept } = await setup();
    expect((await http().post(`${base}/departments`).set(auth(admin.token)).send({ name: 'engineering' }).expect(409)).body.code).toBe('DUPLICATE_NAME');
    const team = (await http().post(`${base}/teams`).set(auth(admin.token)).send({ name: 'Platform', departmentId: dept.id }).expect(201)).body.data;
    const members = (await http().get(`${base}/members`).set(auth(admin.token))).body.data;
    await http().put(`${base}/teams/${team.id}/members`).set(auth(admin.token)).send({ memberIds: [members[0].id] }).expect(204);
    const teams = (await http().get(`${base}/teams`).set(auth(admin.token))).body.data;
    expect(teams[0]).toMatchObject({ name: 'Platform', departmentName: 'Engineering', members: [{ displayName: 'Admin' }] });
  });

  it('lists projects with department, meeting count and filters', async () => {
    const { admin, base } = await setup();
    const list = (await http().get(`${base}/projects?status=ACTIVE&q=portal`).set(auth(admin.token)).expect(200)).body.data;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Customer Portal', departmentName: 'Engineering', meetingCount: 1, status: 'ACTIVE' });
  });

  it('rejects a target date before the start date', async () => {
    const { admin, base } = await setup();
    await http().post(`${base}/projects`).set(auth(admin.token)).send({ name: 'Backwards', startDate: '2027-02-01', targetDate: '2027-01-01' }).expect(409);
  });

  it('uploads a TXT transcript, extracts text and suggests speakers as participants', async () => {
    const { admin, base, meeting } = await setup();
    const r = await http().post(`${base}/meetings/${meeting.id}/documents`).set(auth(admin.token)).attach('file', fx('standup.txt')).expect(201);
    expect(r.body.data.status).toBe('UPLOADED');
    expect(r.body.data.documents[0]).toMatchObject({ kind: 'TRANSCRIPT_FILE', mimeType: 'text/plain', speakers: ['Om', 'Saniya', 'Aman'] });
    expect(r.body.data.suggestedParticipants).toEqual(['Saniya', 'Aman']); // Om is already a participant
    const doc = (await http().get(`${base}/documents/${r.body.data.documents[0].id}`).set(auth(admin.token)).expect(200)).body.data;
    expect(doc.textContent).toContain('I will complete the backend authentication API by Friday.');
  });

  it('extracts text from real PDF and DOCX files', async () => {
    const { admin, base, meeting } = await setup();
    await http().post(`${base}/meetings/${meeting.id}/documents`).set(auth(admin.token)).attach('file', fx('sprint-planning.pdf')).expect(201);
    const r = await http().post(`${base}/meetings/${meeting.id}/documents`).set(auth(admin.token)).attach('file', fx('research-sync.docx')).expect(201);
    const [pdf, docx] = r.body.data.documents;
    expect(pdf.mimeType).toBe('application/pdf');
    expect(docx.speakers).toEqual(expect.arrayContaining(['Dr. Mehta', 'Priya', 'Rahul']));
    const text = (await http().get(`${base}/documents/${pdf.id}`).set(auth(admin.token))).body.data.textContent;
    expect(text).toContain('Saniya: I will integrate the frontend after the API is available.');
  });

  it('converts meeting-tool exports (Teams captions, pasted Meet transcripts) into speaker turns', async () => {
    const { admin, base, meeting } = await setup();
    const r = await http().post(`${base}/meetings/${meeting.id}/documents`).set(auth(admin.token)).attach('file', fx('teams-sprint.vtt')).expect(201);
    expect(r.body.data.documents[0]).toMatchObject({ mimeType: 'text/vtt', sourceFormat: 'teams', lineCount: 2, speakers: expect.arrayContaining(['Om Patil', 'Saniya Khan']) });
    const doc = (await http().get(`${base}/documents/${r.body.data.documents[0].id}`).set(auth(admin.token))).body.data;
    expect(doc.textContent).toBe("[00:00:03] Om Patil: Okay, let's go through the open items.\n[00:00:06] Saniya Khan: I will complete the backend authentication API by Friday.");
    expect(doc.sourceFormat).toBe('teams');
    const pasted = await http().post(`${base}/meetings/${meeting.id}/notes`).set(auth(admin.token))
      .send({ title: 'Pasted from Meet', content: 'Transcript\n00:00:00\nPriya Shah: I will share the dataset by Monday.\n00:00:40\nRahul Jain: Thanks.' }).expect(201);
    const notes = pasted.body.data.documents.find((d: { originalFilename: string }) => d.originalFilename === 'Pasted from Meet');
    expect(notes).toMatchObject({ sourceFormat: 'meet', speakers: expect.arrayContaining(['Priya Shah', 'Rahul Jain']) });
  });

  it('refuses binary files disguised as text and duplicate uploads', async () => {
    const { admin, base, meeting } = await setup();
    expect((await http().post(`${base}/meetings/${meeting.id}/documents`).set(auth(admin.token)).attach('file', fx('fake.txt')).expect(400)).body.code).toBe('UNSUPPORTED_FILE');
    await http().post(`${base}/meetings/${meeting.id}/documents`).set(auth(admin.token)).attach('file', fx('standup.txt')).expect(201);
    expect((await http().post(`${base}/meetings/${meeting.id}/documents`).set(auth(admin.token)).attach('file', fx('standup.txt')).expect(409)).body.code).toBe('DUPLICATE_DOCUMENT');
  });

  it('accepts typed notes, and removing the last document returns the meeting to draft', async () => {
    const { admin, base, meeting } = await setup();
    const r = await http().post(`${base}/meetings/${meeting.id}/notes`).set(auth(admin.token)).send({ title: 'Notes from the call', content: 'Priya: I will share the dataset by Monday.' }).expect(201);
    expect(r.body.data.documents[0]).toMatchObject({ kind: 'TYPED_NOTES', originalFilename: 'Notes from the call' });
    await http().delete(`${base}/documents/${r.body.data.documents[0].id}`).set(auth(admin.token)).expect(204);
    expect((await http().get(`${base}/meetings/${meeting.id}`).set(auth(admin.token))).body.data.status).toBe('DRAFT');
  });

  it('enforces roles: employees can read meetings but not create them or upload', async () => {
    const { admin, org, base, project, meeting } = await setup();
    const team = (await http().post(`${base}/teams`).set(auth(admin.token)).send({ name: 'Portal crew' }).expect(201)).body.data;
    await http().patch(`${base}/projects/${project.id}`).set(auth(admin.token)).send({ teamId: team.id }).expect(200);
    const emp = await addMember(app, org.id, admin.token, 'EMPLOYEE', 'Emp', { teamId: team.id });
    await http().get(`${base}/meetings/${meeting.id}`).set(auth(emp.token)).expect(200);
    await http().post(`${base}/meetings`).set(auth(emp.token)).send({ title: 'X meeting', projectId: project.id, meetingDate: '2026-12-15T10:00:00Z' }).expect(403);
    await http().post(`${base}/meetings/${meeting.id}/documents`).set(auth(emp.token)).attach('file', fx('standup.txt')).expect(403);
    await http().post(`${base}/projects`).set(auth(emp.token)).send({ name: 'Nope' }).expect(403);
  });

  it('tenant isolation: ids from another organization behave as if they do not exist', async () => {
    const a = await setup(); const b = await setup();
    // B's admin cannot read A's meeting or document through B's organization path
    const up = await http().post(`${a.base}/meetings/${a.meeting.id}/documents`).set(auth(a.admin.token)).attach('file', fx('standup.txt')).expect(201);
    const docId = up.body.data.documents[0].id;
    await http().get(`${b.base}/meetings/${a.meeting.id}`).set(auth(b.admin.token)).expect(404);
    await http().get(`${b.base}/documents/${docId}`).set(auth(b.admin.token)).expect(404);
    await http().delete(`${b.base}/documents/${docId}`).set(auth(b.admin.token)).expect(404);
    // …nor attach A's project to a meeting in B
    expect((await http().post(`${b.base}/meetings`).set(auth(b.admin.token)).send({ title: 'Sneaky', projectId: a.project.id, meetingDate: '2026-12-15T10:00:00Z' }).expect(404)).body.code).toBe('PROJECT_NOT_FOUND');
    // …nor use A's org path at all
    await http().get(`${a.base}/meetings`).set(auth(b.admin.token)).expect(404);
  });
});
