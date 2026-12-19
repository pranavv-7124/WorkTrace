import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import type { Database } from '../src/database/database.module.js';
import { EventsService } from '../src/events/events.js';
import { RemindersService } from '../src/reminders/reminders.js';
import { addMember, auth, createTestApp, memberIdOf, resetDb, signUp } from './helpers.js';

type Q = { $client: { query: (q: string, p?: unknown[]) => Promise<{ rows: any[] }> } };
const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** An open event stream that collects what arrives. */
async function open(baseUrl: string, path: string, token: string) {
  const ctrl = new AbortController();
  const res = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal });
  const events: { event: string; data: any }[] = [];
  if (res.ok && res.body) {
    void (async () => {
      const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = '';
      try {
        for (;;) {
          const { value, done } = await reader.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          let i; while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2);
            const ev = block.match(/^event: (.+)$/m)?.[1]; const data = block.match(/^data: (.+)$/m)?.[1];
            if (ev && data) events.push({ event: ev, data: JSON.parse(data) });
          }
        }
      } catch { /* aborted */ }
    })();
  }
  return { status: res.status, events, close: () => ctrl.abort(), kinds: () => events.filter((e) => e.event === 'change').map((e) => e.data.kind) };
}
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 4000) { const t = Date.now(); while (!fn() && Date.now() - t < ms) await settle(50); return fn(); }

describe('Live updates (e2e)', () => {
  let app: INestApplication; let db: Database; let url: string;
  const http = () => request(app.getHttpServer());
  const sqlq = (q: string, p?: unknown[]) => (db as unknown as Q).$client.query(q, p);
  const streams: { close: () => void }[] = [];

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    const server = app.getHttpServer().listen(0);
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  afterEach(() => { streams.splice(0).forEach((s) => s.close()); });
  afterAll(async () => { await app.close(); });
  beforeEach(async () => { await resetDb(db); });

  async function world() {
    const admin = await signUp(app, 'Ada Admin', 'Live Co');
    const base = `/api/v1/organizations/${admin.orgId}`;
    const post = async (path: string, body: object) => (await http().post(`${base}${path}`).set(auth(admin.token)).send(body).expect(201)).body.data;
    const team = await post('/teams', { name: 'Field' });
    const eli = await addMember(app, admin.orgId, admin.token, 'EMPLOYEE', 'Eli Field', { teamId: team.id });
    const eliId = await memberIdOf(app, admin.orgId, admin.token, eli.email);
    const project = await post('/projects', { name: 'Rollout', teamId: team.id });
    const rival = await signUp(app, 'Rival', 'Rival Co');
    return { admin, base, post, eli, eliId, project, rival, path: `/organizations/${admin.orgId}/events` };
  }
  const watch = async (path: string, token: string) => { const s = await open(url, path, token); streams.push(s); await until(() => s.events.some((e) => e.event === 'ready')); return s; };

  it('tells every member of the organization that something changed, without any record content', async () => {
    const w = await world();
    const eli = await watch(w.path, w.eli.token);
    const admin = await watch(w.path, w.admin.token);
    await w.post('/commitments', { title: 'Secret title should not travel', projectId: w.project.id, ownerMemberId: w.eliId, deadline: iso(1) });
    expect(await until(() => eli.kinds().includes('commitments') && admin.kinds().includes('commitments'))).toBe(true);
    expect(JSON.stringify(eli.events)).not.toContain('Secret title');
    // After the change, the owner's notification count reflects the assignment straight away.
    const n = (await http().get(`${w.base}/notifications/unread-count`).set(auth(w.eli.token)).expect(200)).body.data.count;
    expect(n).toBeGreaterThan(0);
  });

  it('never sends one organization’s changes to another, and refuses outsiders', async () => {
    const w = await world();
    const rival = await watch(`/organizations/${w.rival.orgId}/events`, w.rival.token);
    await w.post('/commitments', { title: 'Ours', projectId: w.project.id });
    await settle();
    expect(rival.kinds()).toEqual([]);
    const outsider = await open(url, w.path, w.rival.token); streams.push(outsider);
    expect(outsider.status).toBe(404);
    expect((await open(url, w.path, 'not-a-token')).status).toBe(401);
  });

  it('marking notifications read updates only that person’s other tabs', async () => {
    const w = await world();
    const eliTab = await watch(w.path, w.eli.token);
    const admin = await watch(w.path, w.admin.token);
    await http().post(`${w.base}/notifications/read-all`).set(auth(w.eli.token)).expect(204);
    expect(await until(() => eliTab.kinds().includes('notifications'))).toBe(true);
    await settle();
    expect(admin.kinds()).not.toContain('notifications');
  });

  it('chatting with the assistant and reading data send nothing', async () => {
    const w = await world();
    const admin = await watch(w.path, w.admin.token);
    await http().post(`${w.base}/assistant/ask`).set(auth(w.eli.token)).send({ message: 'hello' });
    await http().get(`${w.base}/commitments`).set(auth(w.eli.token)).expect(200);
    await settle();
    expect(admin.kinds()).toEqual([]);
  });

  it('background reminders and the AI worker reach open browsers', async () => {
    const w = await world();
    await w.post('/commitments', { title: 'Late thing', projectId: w.project.id, ownerMemberId: w.eliId, deadline: iso(-2) });
    const eli = await watch(w.path, w.eli.token);
    await app.get(RemindersService).tick();
    expect(await until(() => eli.kinds().includes('notifications'))).toBe(true);
    // The Python worker signals through the database the same way.
    await sqlq("SELECT pg_notify('worktrace_events', $1)", [JSON.stringify({ orgId: w.admin.orgId, kind: 'review' })]);
    expect(await until(() => eli.kinds().includes('review'))).toBe(true);
  });

  it('publishes across API processes through the database', async () => {
    const w = await world();
    const eli = await watch(w.path, w.eli.token);
    // Another process would publish with its own pool; the listener here must pick it up.
    await sqlq("SELECT pg_notify('worktrace_events', $1)", [JSON.stringify({ orgId: w.admin.orgId, kind: 'decisions' })]);
    expect(await until(() => eli.kinds().includes('decisions'))).toBe(true);
    await app.get(EventsService).publish({ orgId: w.admin.orgId, kind: 'notifications', memberIds: ['00000000-0000-0000-0000-000000000000'] });
    await settle();
    expect(eli.kinds()).not.toContain('notifications');
  });
});
