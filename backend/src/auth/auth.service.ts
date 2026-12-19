import { ConflictException, ForbiddenException, Inject, Injectable, Logger, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { and, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { isPlatformAdmin } from '../platform/platform-admins.js';
import { randomUUID } from 'node:crypto';
import { DB, type Database } from '../database/database.module.js';
import { organizationMembers, organizations, passwordResetTokens, refreshTokens, users } from '../database/schema/index.js';
import { dummyHash, hashPassword, newOpaqueToken, sha256, verifyPassword } from '../common/security/crypto.js';
import { JwtService } from '../common/security/jwt.service.js';
import { AuditService } from '../audit/audit.service.js';
import { env } from '../config/env.js';
import type { Portal, RegisterDto } from './dto/auth.dto.js';
import { OrganizationsService } from '../organizations/organizations.service.js';
import { Mailer, layout } from '../mail/mailer.js';
import type { OrgRole } from '../common/security/roles.js';

/** Which organization roles each sign-in portal is for. */
export const PORTAL_ROLES: Record<Portal, OrgRole[]> = { admin: ['ORG_ADMIN'], manager: ['MANAGER', 'TEAM_LEAD'], employee: ['EMPLOYEE', 'VIEWER'] };
const PORTAL_NAME: Record<Portal, string> = { admin: 'Admin', manager: 'Manager', employee: 'Employee' };
const portalOf = (role: OrgRole) => (Object.keys(PORTAL_ROLES) as Portal[]).find((p) => PORTAL_ROLES[p].includes(role))!;

export interface Session { accessToken: string; expiresIn: number; refreshToken: string; refreshExpiresAt: Date; organizationId?: string | null }
interface Ctx { ip?: string; userAgent?: string }

const DAY = 86_400_000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger('Auth');
  constructor(@Inject(DB) private readonly db: Database, private readonly jwt: JwtService, private readonly audit: AuditService,
    private readonly orgs: OrganizationsService, private readonly mailer: Mailer) {}

  /**
   * Public registration is for founders: it creates the account and the company workspace together,
   * with the founder as organization admin. Everyone else joins by invitation.
   */
  async register(dto: RegisterDto, ctx: Ctx): Promise<Session> {
    const existing = await this.db.select({ id: users.id }).from(users).where(eq(users.email, dto.email)).limit(1);
    if (existing.length) throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'An account with this email already exists. Sign in instead.', fieldErrors: [{ field: 'email', message: 'Already registered. Sign in instead.' }] });
    const passwordHash = await hashPassword(dto.password);
    const { user, org } = await this.db.transaction(async (tx) => {
      const [user] = await tx.insert(users).values({ email: dto.email, passwordHash, displayName: dto.displayName }).returning();
      await this.audit.record({ actorId: user.id, action: 'user.registered', entityType: 'user', entityId: user.id, ip: ctx.ip }, tx);
      const org = await this.orgs.create(user.id, { name: dto.companyName, industry: dto.industry, sizeBand: dto.sizeBand }, { tx });
      return { user, org };
    });
    return { ...(await this.issue(user, randomUUID(), ctx)), organizationId: org.id };
  }

  /**
   * Each portal admits the roles it's for. The check runs only after the password is verified,
   * so it reveals nothing to someone who doesn't know it. Returns the organization to open.
   */
  async login(email: string, password: string, ctx: Ctx, portal?: Portal): Promise<Session> {
    const [user] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    // Same work and same message whether or not the account exists.
    const ok = user ? await verifyPassword(user.passwordHash, password) : (await verifyPassword(await dummyHash(), password), false);
    if (!user || !ok) throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' });
    if (user.status !== 'ACTIVE') throw new ForbiddenException({ code: 'ACCOUNT_DISABLED', message: 'This account has been disabled.' });
    let organizationId: string | null = null;
    if (portal) {
      const memberships = await this.db.select({ organizationId: organizationMembers.organizationId, role: organizationMembers.role, status: organizationMembers.status })
        .from(organizationMembers).innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
        .where(eq(organizationMembers.userId, user.id)).orderBy(organizations.isDemo, organizations.name);
      const active = memberships.filter((m) => m.status === 'ACTIVE');
      const match = active.find((m) => PORTAL_ROLES[portal].includes(m.role));
      if (match) organizationId = match.organizationId;
      else if (portal === 'admin' && memberships.length === 0) organizationId = null; // a founder without a workspace yet
      else if (memberships.length && !active.length) {
        throw new ForbiddenException({ code: 'MEMBERSHIP_DEACTIVATED', message: 'Your access has been deactivated. Contact your company administrator.' });
      } else {
        const others = [...new Set(active.map((m) => PORTAL_NAME[portalOf(m.role)]))];
        await this.audit.record({ actorId: user.id, action: 'auth.portal_denied', entityType: 'user', entityId: user.id, ip: ctx.ip, metadata: { portal } });
        throw new ForbiddenException({
          code: 'PORTAL_MISMATCH', portals: others.map((o) => o.toLowerCase()),
          message: others.length ? `This account doesn't have ${PORTAL_NAME[portal].toLowerCase()} access. Use the ${others.join(' or ')} login.` : `This account doesn't have ${PORTAL_NAME[portal].toLowerCase()} access.`,
        });
      }
    }
    await this.db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    return { ...(await this.issue(user, randomUUID(), ctx)), organizationId };
  }

  /** First sign-in from an invitation: the person sets their own password, then they're signed in. */
  async activate(token: string, password: string, displayName: string | undefined, ctx: Ctx): Promise<Session> {
    const { user, organizationId } = await this.orgs.activateInvitation(token, password, displayName);
    await this.db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    return { ...(await this.issue(user, randomUUID(), ctx)), organizationId };
  }

  /** Ends every other session; the current one stays signed in. */
  async changePassword(userId: string, current: string, next: string, presentedRefresh: string | undefined, ctx: Ctx) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || !(await verifyPassword(user.passwordHash, current))) {
      throw new BadRequestException({ code: 'WRONG_PASSWORD', message: 'Your current password is incorrect.', fieldErrors: [{ field: 'currentPassword', message: 'Incorrect password.' }] });
    }
    if (current === next) throw new BadRequestException({ code: 'SAME_PASSWORD', message: 'Choose a password different from your current one.', fieldErrors: [{ field: 'newPassword', message: 'Must differ from the current password.' }] });
    const [mine] = presentedRefresh ? await this.db.select({ familyId: refreshTokens.familyId }).from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(presentedRefresh))).limit(1) : [];
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, userId));
      await tx.update(refreshTokens).set({ revokedAt: new Date() })
        .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt), ...(mine ? [ne(refreshTokens.familyId, mine.familyId)] : [])));
      await this.audit.record({ actorId: userId, action: 'user.password_changed', entityType: 'user', entityId: userId, ip: ctx.ip }, tx);
    });
  }

  /** Rotates the refresh token. Reusing an already-rotated token revokes the whole login family. */
  async refresh(presented: string | undefined, ctx: Ctx): Promise<Session> {
    const invalid = new UnauthorizedException({ code: 'SESSION_EXPIRED', message: 'Your session has ended. Sign in again.' });
    if (!presented) throw invalid;
    const [row] = await this.db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(presented))).limit(1);
    if (!row) throw invalid;
    if (row.revokedAt) {
      await this.db.update(refreshTokens).set({ revokedAt: new Date() })
        .where(and(eq(refreshTokens.familyId, row.familyId), isNull(refreshTokens.revokedAt)));
      this.logger.warn(`Refresh token reuse detected for user ${row.userId}; session family revoked`);
      await this.audit.record({ actorId: row.userId, action: 'auth.refresh_reuse_detected', entityType: 'user', entityId: row.userId, ip: ctx.ip });
      throw invalid;
    }
    if (row.expiresAt < new Date()) throw invalid;
    const [user] = await this.db.select().from(users).where(eq(users.id, row.userId)).limit(1);
    if (!user || user.status !== 'ACTIVE') throw invalid;
    await this.db.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.id, row.id));
    return this.issue(user, row.familyId, ctx);
  }

  async logout(presented: string | undefined) {
    if (!presented) return;
    const [row] = await this.db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(presented))).limit(1);
    if (row) await this.db.update(refreshTokens).set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.familyId, row.familyId), isNull(refreshTokens.revokedAt)));
  }

  async me(userId: string) {
    const [user] = await this.db.select({
      id: users.id, email: users.email, displayName: users.displayName, isSuperAdmin: users.isSuperAdmin, createdAt: users.createdAt,
    }).from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new UnauthorizedException({ code: 'SESSION_EXPIRED', message: 'Your session has ended. Sign in again.' });
    const memberships = await this.db.select({
      organizationId: organizations.id, name: organizations.name, slug: organizations.slug,
      isDemo: organizations.isDemo, suspended: sql<boolean>`${organizations.suspendedAt} is not null`, role: organizationMembers.role, status: organizationMembers.status, permissions: organizationMembers.permissions,
    }).from(organizationMembers)
      .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
      .where(eq(organizationMembers.userId, userId))
      .orderBy(organizations.name);
    return { ...user, isSuperAdmin: isPlatformAdmin(user.email, user.isSuperAdmin), memberships };
  }

  /** Always succeeds from the caller's point of view, so it can't be used to discover accounts. */
  async forgotPassword(email: string): Promise<{ devResetUrl?: string }> {
    const [user] = await this.db.select({ id: users.id, name: users.displayName, status: users.status }).from(users).where(eq(users.email, email)).limit(1);
    if (!user || user.status !== 'ACTIVE') return {};
    const token = newOpaqueToken();
    await this.db.insert(passwordResetTokens).values({ userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 30 * 60_000) });
    const url = `${env.APP_BASE_URL}/reset-password?token=${token}`;
    const sent = await this.mailer.send({
      to: email, subject: 'Reset your WorkTrace password',
      ...layout('Reset your password', [`Hi ${user.name},`, 'Someone asked to reset the password for your WorkTrace account. The link works once and expires in 30 minutes.'],
        { label: 'Choose a new password', url }, "If you didn't ask for this, you can ignore this email; your password stays the same."),
    });
    if (sent || env.NODE_ENV === 'production') return {};
    // Development without email: show the link so the flow can be tested end to end.
    this.logger.log(`Password reset link (development only): ${url}`);
    return { devResetUrl: url };
  }

  async resetPassword(token: string, password: string, ctx: Ctx) {
    const [row] = await this.db.select().from(passwordResetTokens)
      .where(and(eq(passwordResetTokens.tokenHash, sha256(token)), isNull(passwordResetTokens.usedAt), gt(passwordResetTokens.expiresAt, new Date())))
      .limit(1);
    if (!row) throw new BadRequestException({ code: 'RESET_LINK_INVALID', message: 'This reset link has expired or was already used. Request a new one.' });
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, row.userId));
      await tx.update(passwordResetTokens).set({ usedAt: new Date() }).where(eq(passwordResetTokens.id, row.id));
      await tx.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, row.userId), isNull(refreshTokens.revokedAt)));
      await this.audit.record({ actorId: row.userId, action: 'user.password_reset', entityType: 'user', entityId: row.userId, ip: ctx.ip }, tx);
    });
  }

  /** Public demo only: a session for one of the demo's fictional people (see PublicDemoService). */
  async demoSession(user: typeof users.$inferSelect, organizationId: string, ctx: Ctx): Promise<Session> {
    await this.audit.record({ organizationId, actorId: user.id, action: 'auth.demo_session', entityType: 'user', entityId: user.id, ip: ctx.ip });
    return { ...(await this.issue(user, randomUUID(), ctx)), organizationId };
  }

  private async issue(user: typeof users.$inferSelect, familyId: string, ctx: Ctx): Promise<Session> {
    const { token, expiresIn } = await this.jwt.signAccess({ sub: user.id, email: user.email, sa: isPlatformAdmin(user.email, user.isSuperAdmin) });
    const refreshToken = newOpaqueToken();
    const refreshExpiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * DAY);
    await this.db.insert(refreshTokens).values({
      userId: user.id, familyId, tokenHash: sha256(refreshToken), expiresAt: refreshExpiresAt,
      userAgent: ctx.userAgent?.slice(0, 255),
    });
    return { accessToken: token, expiresIn, refreshToken, refreshExpiresAt };
  }
}
