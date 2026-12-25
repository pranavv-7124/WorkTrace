import { BadRequestException, ConflictException, ForbiddenException, GoneException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, count, desc, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import {
  departmentManagers, departments, invitations, organizationMembers, organizations, refreshTokens, teamMembers, teams, users,
  type MemberPermission,
} from '../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { hashPassword, newOpaqueToken, sha256 } from '../common/security/crypto.js';
import type { OrgRole } from '../common/security/roles.js';
import { canSee, currentOrg, hasPermission, scoped } from '../common/scope.js';
import { Mailer, layout } from '../mail/mailer.js';
import { env } from '../config/env.js';
import type { CreateInvitationDto, CreateOrganizationDto, InvitationListQuery, UpdateMemberDto, UpdateOrganizationDto } from './dto/organization.dto.js';

const INVITE_DAYS = 7;
const MANAGER_ROLES: OrgRole[] = ['MANAGER', 'TEAM_LEAD'];
const ROLE_LABEL: Record<OrgRole, string> = { ORG_ADMIN: 'Admin', MANAGER: 'Manager', TEAM_LEAD: 'Team lead', EMPLOYEE: 'Employee', VIEWER: 'Viewer' };

function slugify(name: string) {
  return name.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 60) || 'org';
}

/** Permissions only mean something for managers and team leads; admins already have everything. */
const permissionsFor = (role: OrgRole, requested: MemberPermission[] = []) => (MANAGER_ROLES.includes(role) ? [...new Set(requested)] : []);

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Invitation = typeof invitations.$inferSelect;

@Injectable()
export class OrganizationsService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService, private readonly mailer: Mailer) {}

  async create(userId: string, dto: CreateOrganizationDto, opts: { isDemo?: boolean; tx?: Tx } = {}) {
    const run = async (tx: Tx) => {
      const base = slugify(dto.name);
      let slug = base;
      for (let i = 2; (await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.slug, slug)).limit(1)).length; i++) {
        slug = `${base}-${i}`;
      }
      const [org] = await tx.insert(organizations).values({
        name: dto.name, slug, description: dto.description, industry: dto.industry, sizeBand: dto.sizeBand,
        createdBy: userId, isDemo: opts.isDemo ?? false,
      }).returning();
      await tx.insert(organizationMembers).values({ organizationId: org.id, userId, role: 'ORG_ADMIN' });
      await this.audit.record({ organizationId: org.id, actorId: userId, action: 'organization.created', entityType: 'organization', entityId: org.id }, tx);
      return org;
    };
    return opts.tx ? run(opts.tx) : this.db.transaction(run);
  }

  listForUser(userId: string) {
    return this.db.select({
      id: organizations.id, name: organizations.name, slug: organizations.slug, industry: organizations.industry,
      sizeBand: organizations.sizeBand, isDemo: organizations.isDemo, role: organizationMembers.role, status: organizationMembers.status,
    }).from(organizationMembers)
      .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
      .where(eq(organizationMembers.userId, userId))
      .orderBy(organizations.name);
  }

  async get(orgId: string) {
    const [org] = await this.db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) throw new NotFoundException({ code: 'ORG_NOT_FOUND', message: 'Organization not found.' });
    const [{ members }] = await this.db.select({ members: count() }).from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, orgId), eq(organizationMembers.status, 'ACTIVE')));
    return { ...org, memberCount: Number(members) };
  }

  async update(orgId: string, actorId: string, dto: UpdateOrganizationDto) {
    const [org] = await this.db.update(organizations).set(dto).where(eq(organizations.id, orgId)).returning();
    await this.audit.record({ organizationId: orgId, actorId, action: 'organization.updated', entityType: 'organization', entityId: orgId, metadata: { fields: Object.keys(dto) } });
    return org;
  }

  /**
   * People in the caller's scope. Admins and managers see contact details and account state;
   * employees see names, roles and teams of the people they work with, and their own email only.
   */
  async members(orgId: string) {
    const me = currentOrg();
    const seesDetails = !me || me.role === 'ORG_ADMIN' || MANAGER_ROLES.includes(me.role);
    const rows = await this.db.select({
      id: organizationMembers.id, userId: users.id, displayName: users.displayName, email: users.email,
      role: organizationMembers.role, jobTitle: organizationMembers.jobTitle, status: organizationMembers.status,
      permissions: organizationMembers.permissions, joinedAt: organizationMembers.createdAt, lastLoginAt: users.lastLoginAt,
      teams: sql<{ id: string; name: string }[]>`coalesce((select json_agg(json_build_object('id', t.id, 'name', t.name) order by t.name) from team_members tm join teams t on t.id = tm.team_id where tm.member_id = ${organizationMembers.id}), '[]'::json)`,
      managedDepartments: sql<{ id: string; name: string }[]>`coalesce((select json_agg(json_build_object('id', d.id, 'name', d.name) order by d.name) from department_managers dm join departments d on d.id = dm.department_id where dm.member_id = ${organizationMembers.id}), '[]'::json)`,
    }).from(organizationMembers)
      .innerJoin(users, eq(users.id, organizationMembers.userId))
      .where(and(eq(organizationMembers.organizationId, orgId), scoped(organizationMembers.id, 'memberIds')))
      .orderBy(users.displayName);
    if (seesDetails) return me?.role === 'ORG_ADMIN' || !me ? rows : rows.map(({ lastLoginAt: _l, ...r }) => r);
    return rows.map(({ email, lastLoginAt: _l, permissions: _p, ...r }) => ({ ...r, email: r.id === me!.memberId ? email : null }));
  }

  private async findMember(orgId: string, memberId: string) {
    const [m] = await this.db.select().from(organizationMembers)
      .where(and(eq(organizationMembers.id, memberId), eq(organizationMembers.organizationId, orgId))).limit(1);
    if (!m) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'Member not found in this organization.' });
    return m;
  }

  private async assertNotLastAdmin(orgId: string, memberId: string) {
    const [{ admins }] = await this.db.select({ admins: count() }).from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, orgId), eq(organizationMembers.role, 'ORG_ADMIN'),
        eq(organizationMembers.status, 'ACTIVE'), ne(organizationMembers.id, memberId)));
    if (Number(admins) === 0) throw new BadRequestException({ code: 'LAST_ADMIN', message: 'An organization needs at least one active admin. Make someone else an admin first.' });
  }

  /** Admin: change role, job title and manager permissions. */
  async updateMember(orgId: string, actorId: string, memberId: string, dto: UpdateMemberDto) {
    const m = await this.findMember(orgId, memberId);
    const role = dto.role ?? m.role;
    if (m.role === 'ORG_ADMIN' && role !== 'ORG_ADMIN') await this.assertNotLastAdmin(orgId, memberId);
    const permissions = permissionsFor(role, dto.permissions ?? m.permissions);
    const [updated] = await this.db.transaction(async (tx) => {
      // A department manager who stops being a manager no longer manages the department.
      if (!MANAGER_ROLES.includes(role)) await tx.delete(departmentManagers).where(eq(departmentManagers.memberId, memberId));
      return tx.update(organizationMembers).set({ role, permissions, ...(dto.jobTitle !== undefined ? { jobTitle: dto.jobTitle || null } : {}) })
        .where(eq(organizationMembers.id, memberId)).returning();
    });
    await this.audit.record({
      organizationId: orgId, actorId, action: 'member.updated', entityType: 'organization_member', entityId: memberId,
      metadata: { role: m.role === role ? undefined : { from: m.role, to: role }, permissions: { from: m.permissions, to: permissions } },
    });
    return updated;
  }

  /** Deactivation keeps the person's history and assignments but blocks access to this organization at once. */
  async setStatus(orgId: string, actorId: string, memberId: string, status: 'ACTIVE' | 'DEACTIVATED') {
    const m = await this.findMember(orgId, memberId);
    if (m.userId === actorId) throw new BadRequestException({ code: 'SELF_DEACTIVATION', message: "You can't deactivate your own account." });
    if (status === 'DEACTIVATED' && m.role === 'ORG_ADMIN') await this.assertNotLastAdmin(orgId, memberId);
    if (m.status === status) return m;
    const [updated] = await this.db.update(organizationMembers)
      .set({ status, deactivatedAt: status === 'DEACTIVATED' ? new Date() : null })
      .where(eq(organizationMembers.id, memberId)).returning();
    await this.audit.record({ organizationId: orgId, actorId, action: status === 'DEACTIVATED' ? 'member.deactivated' : 'member.reactivated', entityType: 'organization_member', entityId: memberId, metadata: { userId: m.userId } });
    if (status === 'DEACTIVATED') {
      // With no other active organization, their signed-in sessions end too.
      const [{ n }] = await this.db.select({ n: count() }).from(organizationMembers).where(and(eq(organizationMembers.userId, m.userId), eq(organizationMembers.status, 'ACTIVE')));
      if (Number(n) === 0) await this.revokeSessions(m.userId);
    }
    return updated;
  }

  async removeMember(orgId: string, actorId: string, memberId: string) {
    const m = await this.findMember(orgId, memberId);
    if (m.role === 'ORG_ADMIN') await this.assertNotLastAdmin(orgId, memberId);
    await this.db.delete(organizationMembers).where(eq(organizationMembers.id, memberId));
    await this.audit.record({ organizationId: orgId, actorId, action: 'member.removed', entityType: 'organization_member', entityId: memberId, metadata: { userId: m.userId } });
  }

  // ---------- Invitations ----------

  /**
   * Admins invite anyone. Managers an admin allowed to invite can add employees and viewers,
   * and only into a team they can see.
   */
  private async checkInviteRights(orgId: string, dto: CreateInvitationDto) {
    const me = currentOrg();
    const isAdmin = !me || me.role === 'ORG_ADMIN';
    if (dto.teamId) {
      const [t] = await this.db.select({ id: teams.id, departmentId: teams.departmentId }).from(teams).where(and(eq(teams.id, dto.teamId), eq(teams.organizationId, orgId))).limit(1);
      if (!t || !canSee(t.id, 'teamIds')) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: 'Team not found.' });
      if (dto.departmentId && t.departmentId && t.departmentId !== dto.departmentId) {
        throw new BadRequestException({ code: 'TEAM_DEPARTMENT_MISMATCH', message: "That team isn't in the chosen department." });
      }
      dto.departmentId ??= t.departmentId ?? undefined;
    }
    if (dto.departmentId) {
      const [d] = await this.db.select({ id: departments.id }).from(departments).where(and(eq(departments.id, dto.departmentId), eq(departments.organizationId, orgId))).limit(1);
      if (!d || !canSee(d.id, 'departmentIds')) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }
    if (isAdmin) return;
    if (!MANAGER_ROLES.includes(me.role) || !hasPermission('INVITE_EMPLOYEES')) {
      throw new ForbiddenException({ code: 'PERMISSION_REQUIRED', message: 'Ask an admin to invite people, or to allow you to invite employees.' });
    }
    if (dto.role !== 'EMPLOYEE' && dto.role !== 'VIEWER') {
      throw new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', message: 'Managers can invite employees and viewers. Ask an admin to invite managers.' });
    }
    if (!dto.teamId) throw new BadRequestException({ code: 'TEAM_REQUIRED', message: 'Choose which of your teams this person joins.', fieldErrors: [{ field: 'teamId', message: 'Choose a team.' }] });
    if (dto.permissions?.length) throw new ForbiddenException({ code: 'PERMISSION_REQUIRED', message: 'Only admins can grant extra permissions.' });
  }

  private inviteMail(inv: { email: string; displayName: string | null; role: OrgRole }, orgName: string, inviter: string, url: string) {
    return {
      to: inv.email, subject: `${inviter} invited you to ${orgName} on WorkTrace`,
      ...layout(`Join ${orgName} on WorkTrace`, [
        `Hi ${inv.displayName ?? 'there'},`,
        `${inviter} has invited you to join ${orgName} as ${ROLE_LABEL[inv.role].toLowerCase()}. WorkTrace keeps track of what your team agrees in meetings, who owns it and when it's due.`,
        `Open the link to set your password. It works once and expires in ${INVITE_DAYS} days.`,
      ], { label: 'Set up your account', url }, "If you weren't expecting this, you can ignore this email; no account is created until you set a password."),
    };
  }

  /** Issues a fresh single-use token, emails it if possible, and returns the link only when it couldn't be emailed. */
  private async deliver(orgId: string, inv: { id: string; email: string; displayName: string | null; role: OrgRole }, inviterId: string, token: string) {
    const url = `${env.APP_BASE_URL}/invite/${token}`;
    const [[org], [inviter]] = await Promise.all([
      this.db.select({ name: organizations.name, isDemo: organizations.isDemo }).from(organizations).where(eq(organizations.id, orgId)),
      this.db.select({ name: users.displayName }).from(users).where(eq(users.id, inviterId)),
    ]);
    // Sample companies (including the public demo anyone can open) never email: visitors could otherwise
    // make the site send mail to any address. The link is shown on screen instead.
    const emailed = org.isDemo ? false : await this.mailer.send(this.inviteMail(inv, org.name, inviter.name, url));
    if (emailed) await this.db.update(invitations).set({ emailSentAt: new Date() }).where(eq(invitations.id, inv.id));
    return { emailed, inviteUrl: emailed ? undefined : url };
  }

  async invite(orgId: string, actorId: string, dto: CreateInvitationDto) {
    await this.checkInviteRights(orgId, dto);
    const [existing] = await this.db.select({ status: organizationMembers.status }).from(organizationMembers)
      .innerJoin(users, eq(users.id, organizationMembers.userId))
      .where(and(eq(organizationMembers.organizationId, orgId), eq(users.email, dto.email))).limit(1);
    if (existing?.status === 'DEACTIVATED') throw new ConflictException({ code: 'MEMBER_DEACTIVATED', message: 'This person was deactivated. Reactivate them from the people list instead of inviting them again.' });
    if (existing) throw new ConflictException({ code: 'ALREADY_MEMBER', message: 'This person is already a member.', fieldErrors: [{ field: 'email', message: 'Already a member of this organization.' }] });
    const token = newOpaqueToken();
    const inv = await this.db.transaction(async (tx) => {
      // One open invitation per email: a new one replaces the old link.
      await tx.update(invitations).set({ revokedAt: new Date() })
        .where(and(eq(invitations.organizationId, orgId), eq(invitations.email, dto.email), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
      const [row] = await tx.insert(invitations).values({
        organizationId: orgId, email: dto.email, role: dto.role, displayName: dto.displayName, jobTitle: dto.jobTitle || null,
        departmentId: dto.departmentId ?? null, teamId: dto.teamId ?? null, permissions: permissionsFor(dto.role, dto.permissions),
        tokenHash: sha256(token), invitedBy: actorId, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
      }).returning();
      await this.audit.record({ organizationId: orgId, actorId, action: 'invitation.created', entityType: 'invitation', entityId: row.id, metadata: { email: dto.email, role: dto.role, teamId: dto.teamId, departmentId: dto.departmentId } }, tx);
      return row;
    });
    const delivery = await this.deliver(orgId, inv, actorId, token);
    return { id: inv.id, email: inv.email, role: inv.role, displayName: inv.displayName, expiresAt: inv.expiresAt, status: 'PENDING' as const, ...delivery };
  }

  private statusOf(i: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date }) {
    return i.acceptedAt ? 'ACCEPTED' : i.revokedAt ? 'REVOKED' : i.expiresAt < new Date() ? 'EXPIRED' : 'PENDING';
  }

  /** Admins see every invitation; managers see the ones they sent or that put someone in their teams. */
  async listInvitations(orgId: string, q: InvitationListQuery) {
    const me = currentOrg();
    const conds: SQL[] = [eq(invitations.organizationId, orgId)];
    if (me && me.role !== 'ORG_ADMIN') {
      const teamsVisible = me.scope.all ? sql`true` : me.scope.teamIds.length ? inArray(invitations.teamId, me.scope.teamIds) : sql`false`;
      const [self] = await this.db.select({ userId: organizationMembers.userId }).from(organizationMembers).where(eq(organizationMembers.id, me.memberId));
      conds.push(sql`(${invitations.invitedBy} = ${self.userId} or ${teamsVisible})`);
    }
    const rows = await this.db.select({
      id: invitations.id, email: invitations.email, displayName: invitations.displayName, role: invitations.role, jobTitle: invitations.jobTitle,
      departmentId: invitations.departmentId, teamId: invitations.teamId, permissions: invitations.permissions,
      departmentName: sql<string | null>`(select name from departments where id = ${invitations.departmentId})`,
      teamName: sql<string | null>`(select name from teams where id = ${invitations.teamId})`,
      expiresAt: invitations.expiresAt, acceptedAt: invitations.acceptedAt, revokedAt: invitations.revokedAt,
      emailSentAt: invitations.emailSentAt, createdAt: invitations.createdAt, invitedBy: users.displayName,
    }).from(invitations).innerJoin(users, eq(users.id, invitations.invitedBy))
      .where(and(...conds)).orderBy(desc(invitations.createdAt)).limit(500);
    const withStatus = rows.map((r) => ({ ...r, status: this.statusOf(r) }));
    // Older replaced links for the same email are noise once a newer one exists.
    const latest = withStatus.filter((r, i) => withStatus.findIndex((x) => x.email === r.email) === i || r.status === 'ACCEPTED');
    return !q.status || q.status === 'ALL' ? latest : latest.filter((r) => r.status === q.status);
  }

  private async findInvitation(orgId: string, id: string) {
    const [inv] = await this.db.select().from(invitations).where(and(eq(invitations.id, id), eq(invitations.organizationId, orgId))).limit(1);
    const me = currentOrg();
    if (!inv) throw new NotFoundException({ code: 'INVITATION_NOT_FOUND', message: 'Invitation not found.' });
    if (me && me.role !== 'ORG_ADMIN') {
      const [self] = await this.db.select({ userId: organizationMembers.userId }).from(organizationMembers).where(eq(organizationMembers.id, me.memberId));
      if (inv.invitedBy !== self.userId && !(inv.teamId && canSee(inv.teamId, 'teamIds'))) throw new NotFoundException({ code: 'INVITATION_NOT_FOUND', message: 'Invitation not found.' });
      if (!hasPermission('INVITE_EMPLOYEES')) throw new ForbiddenException({ code: 'PERMISSION_REQUIRED', message: 'Ask an admin to allow you to invite employees.' });
    }
    return inv;
  }

  /** New link, new expiry; the previous link stops working. */
  async resendInvitation(orgId: string, actorId: string, id: string) {
    const inv = await this.findInvitation(orgId, id);
    if (inv.acceptedAt) throw new ConflictException({ code: 'INVITATION_ACCEPTED', message: 'This invitation was already accepted.' });
    const token = newOpaqueToken();
    await this.db.update(invitations).set({ tokenHash: sha256(token), revokedAt: null, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000), emailSentAt: null })
      .where(eq(invitations.id, id));
    await this.audit.record({ organizationId: orgId, actorId, action: 'invitation.resent', entityType: 'invitation', entityId: id });
    const delivery = await this.deliver(orgId, inv, actorId, token);
    return { id, status: 'PENDING' as const, ...delivery };
  }

  async revokeInvitation(orgId: string, actorId: string, invitationId: string) {
    const inv = await this.findInvitation(orgId, invitationId);
    if (inv.acceptedAt) throw new NotFoundException({ code: 'INVITATION_NOT_FOUND', message: 'Invitation not found.' });
    await this.db.update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.id, invitationId));
    await this.audit.record({ organizationId: orgId, actorId, action: 'invitation.revoked', entityType: 'invitation', entityId: invitationId });
  }

  private async openInvitation(token: string) {
    const [row] = await this.db.select({
      inv: invitations, organizationName: organizations.name, invitedBy: users.displayName,
      teamName: sql<string | null>`(select name from teams where id = ${invitations.teamId})`,
      departmentName: sql<string | null>`(select name from departments where id = ${invitations.departmentId})`,
    }).from(invitations)
      .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
      .innerJoin(users, eq(users.id, invitations.invitedBy))
      .where(eq(invitations.tokenHash, sha256(token))).limit(1);
    if (!row) throw new NotFoundException({ code: 'INVITATION_NOT_FOUND', message: 'This invitation link is not valid.' });
    const { inv } = row;
    if (inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) {
      throw new GoneException({ code: 'INVITATION_CLOSED', message: 'This invitation has expired or is no longer active. Ask whoever invited you for a new link.' });
    }
    return row;
  }

  async previewInvitation(token: string) {
    const r = await this.openInvitation(token);
    const [account] = await this.db.select({ id: users.id }).from(users).where(eq(users.email, r.inv.email)).limit(1);
    return {
      organizationName: r.organizationName, email: r.inv.email, displayName: r.inv.displayName, role: r.inv.role, jobTitle: r.inv.jobTitle,
      teamName: r.teamName, departmentName: r.departmentName, invitedBy: r.invitedBy, expiresAt: r.inv.expiresAt, accountExists: !!account,
    };
  }

  /** Membership plus the team, department and permissions chosen on the invitation. */
  private async join(tx: Tx, inv: Invitation, userId: string) {
    const [m] = await tx.insert(organizationMembers).values({
      organizationId: inv.organizationId, userId, role: inv.role, jobTitle: inv.jobTitle, permissions: permissionsFor(inv.role, inv.permissions),
    }).onConflictDoNothing().returning({ id: organizationMembers.id });
    if (!m) throw new ConflictException({ code: 'ALREADY_MEMBER', message: 'You are already a member of this organization.' });
    if (inv.teamId) await tx.insert(teamMembers).values({ teamId: inv.teamId, memberId: m.id }).onConflictDoNothing();
    if (inv.departmentId && MANAGER_ROLES.includes(inv.role) && !inv.teamId) {
      await tx.insert(departmentManagers).values({ departmentId: inv.departmentId, memberId: m.id }).onConflictDoNothing();
    }
    await tx.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, inv.id));
    await this.audit.record({ organizationId: inv.organizationId, actorId: userId, action: 'invitation.accepted', entityType: 'invitation', entityId: inv.id }, tx);
    return m.id;
  }

  /**
   * First-time activation from the invite link: the invited person chooses their own password.
   * Returns the new user id; the controller signs them in.
   */
  async activateInvitation(token: string, password: string, displayName?: string) {
    const { inv } = await this.openInvitation(token);
    const [account] = await this.db.select({ id: users.id }).from(users).where(eq(users.email, inv.email)).limit(1);
    if (account) throw new ConflictException({ code: 'ACCOUNT_EXISTS', message: 'You already have a WorkTrace account. Sign in, then open this link again to join.' });
    const passwordHash = await hashPassword(password);
    return this.db.transaction(async (tx) => {
      const [u] = await tx.insert(users).values({ email: inv.email, passwordHash, displayName: displayName ?? inv.displayName ?? inv.email.split('@')[0]! }).returning();
      await this.join(tx, inv, u.id);
      await this.audit.record({ organizationId: inv.organizationId, actorId: u.id, action: 'user.activated', entityType: 'user', entityId: u.id }, tx);
      return { user: u, organizationId: inv.organizationId, role: inv.role };
    });
  }

  /** Someone who already has an account (e.g. at another company) joins with their existing sign-in. */
  async acceptInvitation(token: string, user: { id: string; email: string }) {
    const { inv } = await this.openInvitation(token);
    if (inv.email.toLowerCase() !== user.email.toLowerCase()) {
      throw new ForbiddenException({ code: 'INVITATION_EMAIL_MISMATCH', message: `This invitation is for ${inv.email}. Sign in with that email to accept it.` });
    }
    await this.db.transaction((tx) => this.join(tx, inv, user.id));
    return { organizationId: inv.organizationId, role: inv.role };
  }

  /** Used when a member is deactivated everywhere: end their sessions. */
  async revokeSessions(userId: string) {
    await this.db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
  }
}
