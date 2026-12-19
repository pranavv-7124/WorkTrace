import { Inject, Injectable, Logger, Module, ServiceUnavailableException } from '@nestjs/common';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { DB, type Database } from '../database/database.module.js';
import { jobRuns, organizationMembers, organizations, users } from '../database/schema/index.js';
import { hashPassword } from '../common/security/crypto.js';
import { env } from '../config/env.js';
import { DemoModule, DemoService } from './demo.js';

export const PUBLIC_DEMO_SLUG = 'public-demo';
const OWNER_EMAIL = 'owner.public@demo.invalid'; // reserved domain: can't receive mail or reset a password
const LEASE = 'public-demo';

/** Who a visitor becomes in each portal. */
export const DEMO_PERSONAS = {
  admin: { name: 'Aditi Verma', title: 'Head of operations', key: null },
  manager: { name: 'Neha Kapoor', title: 'Engineering manager', key: 'neha' },
  employee: { name: 'Arjun Rao', title: 'Backend engineer', key: 'arjun' },
} as const;
export type DemoPortal = keyof typeof DEMO_PERSONAS;

/**
 * One shared sample company anyone can open from the welcome page, with no account (DEMO_PUBLIC=on).
 * Visitors sign in as fictional people on a reserved email domain; nobody knows their passwords.
 * It is rebuilt every night, and whenever it's missing or a persona can no longer sign in.
 */
@Injectable()
export class PublicDemoService {
  private readonly logger = new Logger('PublicDemo');
  constructor(@Inject(DB) private readonly db: Database, private readonly demo: DemoService) {}

  enabled() { return env.DEMO_PUBLIC === 'on'; }

  private async current() {
    const [o] = await this.db.select({ id: organizations.id }).from(organizations).where(eq(organizations.slug, PUBLIC_DEMO_SLUG)).limit(1);
    return o?.id ?? null;
  }

  /** The user a visitor signs in as for a portal, or null if the demo needs rebuilding. */
  private async persona(orgId: string, portal: DemoPortal) {
    const p = DEMO_PERSONAS[portal];
    const [row] = await this.db.select({ userId: users.id, status: users.status, memberStatus: organizationMembers.status })
      .from(organizationMembers).innerJoin(users, eq(users.id, organizationMembers.userId))
      .where(and(eq(organizationMembers.organizationId, orgId), p.key ? like(users.email, `${p.key}.%@demo.invalid`) : eq(users.email, OWNER_EMAIL))).limit(1);
    return row && row.status === 'ACTIVE' && row.memberStatus === 'ACTIVE' ? row.userId : null;
  }

  /** Signs a visitor into the shared demo as the portal's persona, building the demo first if needed. */
  async personaFor(portal: DemoPortal) {
    let orgId = await this.current();
    let userId = orgId ? await this.persona(orgId, portal) : null;
    if (!userId) {
      await this.reset();
      orgId = await this.current();
      userId = orgId ? await this.persona(orgId, portal) : null;
    }
    if (!orgId || !userId) throw new ServiceUnavailableException({ code: 'DEMO_UNAVAILABLE', message: 'The demo is being prepared. Try again in a minute.' });
    const [user] = await this.db.select().from(users).where(eq(users.id, userId));
    return { user: user!, organizationId: orgId };
  }

  /** Throws away the shared demo (and everything visitors changed) and builds a fresh one. */
  async reset() {
    if (!(await this.acquire())) return this.waitForOther();
    try {
      const old = await this.current();
      if (old) await this.demo.removeDemo(old);
      await this.db.delete(users).where(eq(users.email, OWNER_EMAIL));
      const [owner] = await this.db.insert(users).values({
        email: OWNER_EMAIL, displayName: DEMO_PERSONAS.admin.name, passwordHash: await hashPassword(randomBytes(32).toString('hex')),
      }).returning();
      const { organizationId } = await this.demo.create({ id: owner!.id, email: OWNER_EMAIL, isSuperAdmin: false });
      await this.db.update(organizations).set({ slug: PUBLIC_DEMO_SLUG, name: 'Northwind Labs (demo)' }).where(eq(organizations.id, organizationId));
      await this.db.update(organizationMembers).set({ jobTitle: DEMO_PERSONAS.admin.title }).where(and(eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.userId, owner!.id)));
      // Demo people are created unable to sign in; the two portal personas are opened (their passwords stay unknown).
      const tag = organizationId.slice(0, 8);
      await this.db.update(users).set({ status: 'ACTIVE' })
        .where(inArray(users.email, [`${DEMO_PERSONAS.manager.key}.${tag}@demo.invalid`, `${DEMO_PERSONAS.employee.key}.${tag}@demo.invalid`]));
      this.logger.log(`Public demo rebuilt (${organizationId})`);
      return { organizationId };
    } finally {
      await this.db.update(jobRuns).set({ leaseUntil: null, lastFinishedAt: new Date() }).where(eq(jobRuns.name, LEASE));
    }
  }

  private async acquire() {
    await this.db.insert(jobRuns).values({ name: LEASE }).onConflictDoNothing();
    const rows = await this.db.update(jobRuns).set({ leaseUntil: sql`now() + interval '3 minutes'`, lastStartedAt: sql`now()` })
      .where(and(eq(jobRuns.name, LEASE), sql`(${jobRuns.leaseUntil} is null or ${jobRuns.leaseUntil} < now())`)).returning({ name: jobRuns.name });
    return rows.length === 1;
  }

  /** Another request is building the demo: wait for it rather than build a second one. */
  private async waitForOther() {
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const [l] = await this.db.select({ until: jobRuns.leaseUntil }).from(jobRuns).where(eq(jobRuns.name, LEASE));
      if (!l?.until) return { organizationId: await this.current() };
    }
    return { organizationId: await this.current() };
  }
}

@Module({ imports: [DemoModule], providers: [PublicDemoService], exports: [PublicDemoService] })
export class PublicDemoModule {}
