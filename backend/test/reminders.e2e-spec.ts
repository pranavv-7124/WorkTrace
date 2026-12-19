import type { INestApplication } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import request from 'supertest';
import type { Database } from '../src/database/database.module.js';
import { Mailer } from '../src/mail/mailer.js';
import { localClock, RemindersService } from '../src/reminders/reminders.js';
import { addMember, auth, createTestApp, memberIdOf, resetDb, signUp } from './helpers.js';

type Q = { $client: { query: (q: string, p?: unknown[]) => Promise<{ rows: any[] }> } };
const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
/** A moment after the digest hour (08:00 India time) on the current local day. */
const morning = () => new Date(`${localClock(new Date(), 'Asia/Kolkata').day}T09:30:00+05:30`);

describe('Background reminders and email (e2e)', () => {
  let app: INestApplication; let db: Database; let reminders: RemindersService;
  const http = () => request(app.getHttpServer());
  const sqlq = (q: string, p?: unknown[]) => (db as unknown as Q).$client.query(q, p);
  const sent: { to: string; subject: string; text: string }[] = [];

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    reminders = app.get(RemindersService);
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const orig = transport.sendMail.bind(transport);
    transport.sendMail = (async (m: never) => { const r = await orig(m); sent.push(JSON.parse((r as { message: string }).message)); return r; }) as never;
    mailTransport = transport;
  });
  let mailTransport: Transporter;
  afterEach(() => app.get(Mailer).useTransport(null));
  afterAll(async () => { app.get(Mailer).useTransport(null); await app.close(); });
  beforeEach(async () => { await resetDb(db); sent.length = 0; });

  async function world() {
    const admin = await signUp(app, 'Ada Admin', 'Reminder Co');
    const base = `/api/v1/organizations/${admin.orgId}`;
    const post = async (path: string, body: object) => (await http().post(`${base}${path}`).set(auth(admin.token)).send(body).expect(201)).body.data;
    const dept = await post('/departments', { name: 'Ops' });
    const team = await post('/teams', { name: 'Field', departmentId: dept.id });
    const other = await post('/teams', { name: 'Other', departmentId: (await post('/departments', { name: 'Elsewhere' })).id });
    const eli = await addMember(app, admin.orgId, admin.token, 'EMPLOYEE', 'Eli Field', { teamId: team.id });
    const zed = await addMember(app, admin.orgId, admin.token, 'EMPLOYEE', 'Zed Other', { teamId: other.id });
    const eliId = await memberIdOf(app, admin.orgId, admin.token, eli.email);
    const zedId = await memberIdOf(app, admin.orgId, admin.token, zed.email);
    const project = await post('/projects', { name: 'Rollout', departmentId: dept.id, teamId: team.id });
    const otherProject = await post('/projects', { name: 'Hidden', teamId: other.id });
    const soon = await post('/commitments', { title: 'Send the rollout plan', projectId: project.id, ownerMemberId: eliId, deadline: iso(1) });
    const late = await post('/commitments', { title: 'Book the venue', projectId: project.id, ownerMemberId: eliId, deadline: iso(-3) });
    const secret = await post('/commitments', { title: 'Secret other-team work', projectId: otherProject.id, ownerMemberId: zedId, deadline: iso(-1) });
    app.get(Mailer).useTransport(mailTransport); // invitations above returned links; from here on email is configured
    return { admin, base, eli, zed, eliId, zedId, soon, late, secret };
  }

  it('raises reminders for people who have not opened the app, each within their own visibility', async () => {
    const w = await world();
    const r = await reminders.tick(morning());
    expect(r).not.toBeNull();
    expect(r!.members).toBe(3);
    const eliNotes = (await http().get(`${w.base}/notifications`).set(auth(w.eli.token)).expect(200)).body.data;
    expect(eliNotes.map((n: { type: string; title: string }) => `${n.type}:${n.title}`).sort()).toEqual(expect.arrayContaining(['DUE_SOON:Send the rollout plan', 'OVERDUE:Book the venue']));
    expect(JSON.stringify(eliNotes)).not.toContain('Secret other-team work');
    const { rows } = await sqlq("select count(*)::int as n from notifications where member_id = $1 and type = 'OVERDUE'", [w.zedId]);
    expect(rows[0].n).toBe(1);
    // A second run finds nothing new.
    expect((await reminders.tick(morning()))!.raised).toBe(0);
  });

  it('sends one daily summary per person per day, only with their own items, and never an empty one', async () => {
    const w = await world();
    const early = new Date(morning().getTime() - 3 * 3_600_000); // 06:30, before the digest hour
    await reminders.tick(early);
    expect(sent).toHaveLength(0);
    const r = await reminders.tick(morning());
    expect(r!.digestEmails).toBe(2); // Eli and Zed; the admin owns nothing
    const eliMail = sent.find((m) => (m.to as unknown as { address: string }[] | string).toString().includes(w.eli.email) || JSON.stringify(m.to).includes(w.eli.email))!;
    expect(eliMail.subject).toBe('Your WorkTrace summary for Reminder Co: 4 updates');
    expect(eliMail.text).toContain('Assigned to you: “Book the venue”. Ada Admin made you the owner');
    expect(eliMail.text).toContain('Overdue: “Book the venue”');
    expect(eliMail.text).toContain('Due soon: “Send the rollout plan”. Due tomorrow');
    expect(eliMail.text).not.toContain('Secret other-team work');
    expect(eliMail.text).toMatch(/http:\/\/localhost:5173\/notifications/);
    await reminders.tick(new Date(morning().getTime() + 2 * 3_600_000));
    expect(sent).toHaveLength(2);
  });

  it('follows each person’s email choice: instant, daily or off', async () => {
    const w = await world();
    await http().put(`${w.base}/notifications/email`).set(auth(w.eli.token)).send({ mode: 'INSTANT' }).expect(200);
    await http().put(`${w.base}/notifications/email`).set(auth(w.zed.token)).send({ mode: 'OFF' }).expect(200);
    const early = new Date(morning().getTime() - 3 * 3_600_000);
    const r = await reminders.tick(early);
    expect(r!.instantEmails).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('4 updates in Reminder Co');
    // Nothing is sent twice; a new comment produces one new email.
    expect((await reminders.tick(early))!.instantEmails).toBe(0);
    await http().post(`${w.base}/commitments/${w.soon.id}/comments`).set(auth(w.admin.token)).send({ body: 'Please include the budget' }).expect(201);
    await reminders.tick(early);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.subject).toMatch(/^Send the rollout plan: Ada Admin: Please include the budget/);
    expect(sent[1]!.text).toContain(`/commitments/${w.soon.id}`);
    // Off means nothing at all for Zed, even at summary time.
    await reminders.tick(morning());
    expect(sent.some((m) => JSON.stringify(m.to).includes(w.zed.email))).toBe(false);
  });

  it('does not email notifications already read, or anything when email is not configured', async () => {
    const w = await world();
    await reminders.tick(new Date(morning().getTime() - 3 * 3_600_000));
    await http().post(`${w.base}/notifications/read-all`).set(auth(w.eli.token)).expect(204);
    await reminders.tick(morning());
    expect(sent.some((m) => JSON.stringify(m.to).includes(w.eli.email))).toBe(false);
    const mailer = app.get(Mailer);
    const t = (mailer as unknown as { transport: unknown }).transport;
    mailer.useTransport(null);
    try {
      await sqlq('update member_email_settings set last_digest_on = null');
      await sqlq('update notifications set emailed_at = null, read_at = null');
      const r = await reminders.tick(morning());
      expect(r!.digestEmails + r!.instantEmails).toBe(0);
      const s = (await http().get(`${w.base}/notifications/email`).set(auth(w.eli.token)).expect(200)).body.data;
      expect(s).toMatchObject({ mode: 'DAILY', emailConfigured: false, digestHour: 8, timeZone: 'Asia/Kolkata' });
    } finally { mailer.useTransport(t as never); }
  });

  it('skips deactivated people and removes expired chat history and old read notifications', async () => {
    const w = await world();
    await http().post(`${w.base}/members/${w.zedId}/deactivate`).set(auth(w.admin.token)).expect(200);
    await http().post(`${w.base}/assistant/ask`).set(auth(w.eli.token)).send({ message: 'hello' });
    await reminders.tick(new Date(morning().getTime() - 3 * 3_600_000));
    await sqlq("update assistant_conversations set updated_at = now() - interval '120 days'");
    await sqlq("update notifications set read_at = now(), occurred_at = now() - interval '200 days' where type = 'DUE_SOON'");
    const r = await reminders.tick(new Date(morning().getTime() - 3 * 3_600_000));
    expect(r!.members).toBe(2);
    expect(r!.conversationsDeleted).toBe(1);
    expect(r!.notificationsDeleted).toBe(1);
    const { rows } = await sqlq('select count(*)::int as n from notifications where member_id = $1', [w.zedId]);
    expect(rows[0].n).toBe(0);
  });

  it('only one process runs at a time, and the outcome is recorded', async () => {
    await world();
    const [a, b] = await Promise.all([reminders.tick(morning()), reminders.tick(morning())]);
    expect([a, b].filter((x) => x === null)).toHaveLength(1);
    const s = await reminders.status();
    expect(s).toMatchObject({ enabled: false, emailConfigured: true, lastError: null });
    expect(s.lastResult).toMatchObject({ members: 3 });
  });

  it('validates the email setting and keeps it per organization', async () => {
    const w = await world();
    await http().put(`${w.base}/notifications/email`).set(auth(w.eli.token)).send({ mode: 'HOURLY' }).expect(400);
    app.get(Mailer).useTransport(null);
    const second = await signUp(app, 'Ada Two', 'Second Co');
    await http().get(`/api/v1/organizations/${second.orgId}/notifications/email`).set(auth(w.eli.token)).expect(404);
  });
});
