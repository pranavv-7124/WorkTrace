import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Database } from '../src/database/database.module.js';
import { auth, createTestApp, resetDb, signUp } from './helpers.js';

describe('Authentication (e2e)', () => {
  let app: INestApplication; let db: Database;
  beforeAll(async () => { ({ app, db } = await createTestApp()); await resetDb(db); });
  afterAll(async () => { await app.close(); });
  const http = () => request(app.getHttpServer());

  it('registers a company, returns an access token and sets an HttpOnly refresh cookie', async () => {
    const res = await http().post('/api/v1/auth/register').send({ email: 'Om@Example.com', password: 'correct-horse-9', displayName: 'Om Akolkar', companyName: 'Akolkar Labs', industry: 'Software & IT' }).expect(201);
    expect(res.body.data.accessToken).toBeTypeOf('string');
    expect(res.body.data.organizationId).toMatch(/^[0-9a-f-]{36}$/);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0];
    expect(cookie).toMatch(/wt_refresh=/); expect(cookie).toMatch(/HttpOnly/); expect(cookie).toMatch(/SameSite=Strict/);
  });

  it('stores emails case-insensitively and rejects duplicates', async () => {
    const res = await http().post('/api/v1/auth/register').send({ email: 'om@example.com', password: 'correct-horse-9', displayName: 'Again', companyName: 'Second Co' }).expect(409);
    expect(res.body.code).toBe('EMAIL_TAKEN');
  });

  it('returns field-level validation errors', async () => {
    const res = await http().post('/api/v1/auth/register').send({ email: 'not-an-email', password: 'short', displayName: '', companyName: '' }).expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.fieldErrors.map((f: { field: string }) => f.field).sort()).toEqual(['companyName', 'displayName', 'email', 'password']);
    // no half-created accounts or companies
    const { rows } = await (db as any).$client.query("select count(*)::int as n from organizations where name in ('Second Co', '')");
    expect(rows[0].n).toBe(0);
  });

  it('never stores the plain password', async () => {
    const { rows } = await (db as any).$client.query("select password_hash from users where email = 'om@example.com'");
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
  });

  it('gives the same message for a wrong password and an unknown email', async () => {
    const a = await http().post('/api/v1/auth/login').send({ email: 'om@example.com', password: 'wrong-password-1' }).expect(401);
    const b = await http().post('/api/v1/auth/login').send({ email: 'nobody@example.com', password: 'wrong-password-1' }).expect(401);
    expect(a.body.detail).toBe(b.body.detail);
  });

  it('logs in and returns the profile with memberships from /auth/me', async () => {
    const login = await http().post('/api/v1/auth/login').send({ email: 'OM@example.com', password: 'correct-horse-9' }).expect(200);
    const me = await http().get('/api/v1/auth/me').set(auth(login.body.data.accessToken)).expect(200);
    expect(me.body.data).toMatchObject({ email: 'om@example.com', displayName: 'Om Akolkar', memberships: [{ name: 'Akolkar Labs', role: 'ORG_ADMIN', status: 'ACTIVE', permissions: [] }] });
    expect(me.body.data.passwordHash).toBeUndefined();
  });

  it('rejects protected routes without a token or with a forged one', async () => {
    expect((await http().get('/api/v1/auth/me').expect(401)).body.code).toBe('AUTH_REQUIRED');
    expect((await http().get('/api/v1/auth/me').set(auth('eyJhbGciOiJIUzI1NiJ9.e30.forged')).expect(401)).body.code).toBe('TOKEN_INVALID');
  });

  it('rotates refresh tokens and revokes the whole session when an old one is reused', async () => {
    const u = await signUp(app);
    const r1 = await http().post('/api/v1/auth/refresh').set('Cookie', u.cookie).expect(200);
    const next = (r1.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    expect(next).not.toBe(u.cookie);
    await http().post('/api/v1/auth/refresh').set('Cookie', u.cookie).expect(401); // reuse of rotated token
    await http().post('/api/v1/auth/refresh').set('Cookie', next).expect(401);     // family now revoked
  });

  it('logout revokes the refresh token', async () => {
    const u = await signUp(app);
    await http().post('/api/v1/auth/logout').set('Cookie', u.cookie).expect(204);
    await http().post('/api/v1/auth/refresh').set('Cookie', u.cookie).expect(401);
  });

  it('resets a password with a one-time link and signs out other sessions', async () => {
    const u = await signUp(app);
    const f = await http().post('/api/v1/auth/forgot-password').send({ email: u.email }).expect(202);
    const token = new URL(f.body.data.devResetUrl).searchParams.get('token');
    await http().post('/api/v1/auth/reset-password').send({ token, password: 'brand-new-pass-7' }).expect(204);
    await http().post('/api/v1/auth/reset-password').send({ token, password: 'another-pass-7' }).expect(400);
    await http().post('/api/v1/auth/refresh').set('Cookie', u.cookie).expect(401);
    await http().post('/api/v1/auth/login').send({ email: u.email, password: 'brand-new-pass-7' }).expect(200);
  });

  it('does not reveal whether an email exists when asking for a reset', async () => {
    const res = await http().post('/api/v1/auth/forgot-password').send({ email: 'ghost@example.com' }).expect(202);
    expect(res.body.data.message).toMatch(/If an account exists/);
  });

  it('changes the password: needs the current one, keeps this session, ends the others', async () => {
    const u = await signUp(app, 'Changer');
    const other = await http().post('/api/v1/auth/login').send({ email: u.email, password: 'correct-horse-9' }).expect(200);
    const otherCookie = (other.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    expect((await http().post('/api/v1/auth/change-password').set(auth(u.token)).set('Cookie', u.cookie).send({ currentPassword: 'wrong-one-123', newPassword: 'new-secret-55' }).expect(400)).body.code).toBe('WRONG_PASSWORD');
    expect((await http().post('/api/v1/auth/change-password').set(auth(u.token)).set('Cookie', u.cookie).send({ currentPassword: 'correct-horse-9', newPassword: 'weak' }).expect(400)).body.code).toBe('VALIDATION_FAILED');
    await http().post('/api/v1/auth/change-password').set(auth(u.token)).set('Cookie', u.cookie).send({ currentPassword: 'correct-horse-9', newPassword: 'new-secret-55' }).expect(204);
    await http().post('/api/v1/auth/refresh').set('Cookie', u.cookie).expect(200);      // this session continues
    await http().post('/api/v1/auth/refresh').set('Cookie', otherCookie).expect(401);   // the other one ended
    await http().post('/api/v1/auth/login').send({ email: u.email, password: 'correct-horse-9' }).expect(401);
    await http().post('/api/v1/auth/login').send({ email: u.email, password: 'new-secret-55' }).expect(200);
    await http().post('/api/v1/auth/change-password').send({ currentPassword: 'x', newPassword: 'y-123456789' }).expect(401);
  });
});
