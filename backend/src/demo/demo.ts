import { BadRequestException, Controller, Delete, HttpCode, Inject, Injectable, Logger, Module, NotFoundException, Param, Post, ServiceUnavailableException } from '@nestjs/common';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { DB, type Database } from '../database/database.module.js';
import {
  aiProcessingJobs, decisions, departments, documents, extractedItems, meetingParticipants, meetings,
  departmentManagers, organizationMembers, organizations, projects, teamMembers, teams, users,
} from '../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, RequireOrgRole, type AuthUser } from '../common/security/decorators.js';
import { hashPassword } from '../common/security/crypto.js';
import { findSpeakers, normalize } from '../documents/extract.js';
import { OrganizationsModule } from '../organizations/organizations.module.js';
import { OrganizationsService } from '../organizations/organizations.service.js';
import { ReviewModule, ReviewService } from '../review/review.js';
import { CommitmentsModule, CommitmentsService } from '../commitments/commitments.js';
import { DependenciesModule, DependenciesService } from '../graph/dependencies.js';
import { DEMO_MEETINGS, DEMO_PEOPLE, type PersonKey } from './content.js';
import { WorkerTrigger } from '../hosting/worker-trigger.js';

const DEMO_EMAIL_DOMAIN = 'demo.invalid'; // reserved TLD: these addresses can never receive mail or sign in
const day = (n: number) => new Date(Date.now() - n * 86_400_000);

@Injectable()
export class DemoService {
  private readonly logger = new Logger('Demo');
  constructor(
    @Inject(DB) private readonly db: Database, private readonly audit: AuditService, private readonly orgs: OrganizationsService,
    private readonly review: ReviewService, private readonly commitmentsSvc: CommitmentsService, private readonly deps: DependenciesService,
    private readonly trigger: WorkerTrigger,
  ) {}

  /**
   * Builds a labelled demo organization. Sample transcripts go through the real pipeline
   * (worker → verification → review → commitments); the last meeting is left for the visitor to review.
   */
  async create(user: AuthUser) {
    const org = await this.orgs.create(user.id, {
      name: 'Northwind Labs (demo)', industry: 'Software & IT', sizeBand: '201-1000',
      description: 'Sample organization with fictional people and meetings, for exploring WorkTrace. Safe to delete.',
    }, { isDemo: true });
    const orgId = org.id;
    const tag = orgId.slice(0, 8);

    // Demo people: disabled accounts on a reserved domain, so nobody can sign in as them.
    const unusable = await hashPassword(randomBytes(32).toString('hex'));
    const member: Record<PersonKey, string> = {} as Record<PersonKey, string>;
    const userOf: Record<PersonKey, string> = {} as Record<PersonKey, string>;
    for (const p of DEMO_PEOPLE) {
      const [u] = await this.db.insert(users).values({
        email: `${p.key}.${tag}@${DEMO_EMAIL_DOMAIN}`, passwordHash: unusable, displayName: p.name, status: 'DISABLED',
      }).returning({ id: users.id });
      const [m] = await this.db.insert(organizationMembers).values({ organizationId: orgId, userId: u.id, role: p.role, jobTitle: p.title }).returning({ id: organizationMembers.id });
      member[p.key] = m.id; userOf[p.key] = u.id;
    }

    const [eng] = await this.db.insert(departments).values({ organizationId: orgId, name: 'Engineering', description: 'Product engineering' }).returning();
    const [res] = await this.db.insert(departments).values({ organizationId: orgId, name: 'Research', description: 'University research partnership' }).returning();
    const [platform] = await this.db.insert(teams).values({ organizationId: orgId, departmentId: eng.id, name: 'Platform team' }).returning();
    const [lab] = await this.db.insert(teams).values({ organizationId: orgId, departmentId: res.id, name: 'Materials lab' }).returning();
    await this.db.insert(teamMembers).values([
      ...(['neha', 'arjun', 'priya', 'vikram'] as PersonKey[]).map((k) => ({ teamId: platform.id, memberId: member[k] })),
      ...(['meera', 'rohan', 'ananya'] as PersonKey[]).map((k) => ({ teamId: lab.id, memberId: member[k] })),
    ]);
    // Each manager runs one department, so the Manager portal shows a real, limited scope.
    await this.db.insert(departmentManagers).values([{ departmentId: eng.id, memberId: member.neha }, { departmentId: res.id, memberId: member.meera }]);
    const [portal] = await this.db.insert(projects).values({
      organizationId: orgId, departmentId: eng.id, teamId: platform.id, ownerMemberId: member.neha, name: 'Customer Portal 2.0', createdBy: user.id,
      description: 'Self-service portal with single sign-on and a redesigned dashboard.', startDate: day(30).toISOString().slice(0, 10), targetDate: day(-45).toISOString().slice(0, 10),
    }).returning();
    const [battery] = await this.db.insert(projects).values({
      organizationId: orgId, departmentId: res.id, teamId: lab.id, ownerMemberId: member.meera, name: 'Battery Materials Study', createdBy: user.id,
      description: 'Electrode coating experiments with the university materials lab.', startDate: day(60).toISOString().slice(0, 10), targetDate: day(-120).toISOString().slice(0, 10),
    }).returning();
    const projectId = { portal: portal.id, battery: battery.id };

    // Meetings + transcripts, queued for the rule-based extractor so the demo works without an AI model.
    const jobs: { jobId: string; meetingId: string; key: string; review: string }[] = [];
    for (const m of DEMO_MEETINGS) {
      const when = day(m.daysAgo); when.setUTCHours(m.hour - 5, 30, 0, 0); // local morning/afternoon in IST
      const [mt] = await this.db.insert(meetings).values({
        organizationId: orgId, projectId: projectId[m.project], title: m.title, meetingDate: when, timezone: 'Asia/Kolkata', status: 'PROCESSING', createdBy: user.id,
      }).returning({ id: meetings.id });
      await this.db.insert(meetingParticipants).values(m.participants.map(([name, key]) => ({ meetingId: mt.id, memberId: member[key], displayName: name })));
      const text = normalize(m.transcript);
      await this.db.insert(documents).values({
        organizationId: orgId, meetingId: mt.id, kind: 'TRANSCRIPT_FILE', originalFilename: `${m.key}-transcript.txt`, mimeType: 'text/plain',
        sizeBytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex'), storagePath: null,
        textContent: text, charCount: text.length, lineCount: text.split('\n').length, speakers: findSpeakers(text), uploadedBy: user.id,
      });
      const [job] = await this.db.insert(aiProcessingJobs).values({ organizationId: orgId, meetingId: mt.id, requestedBy: user.id, requestedProvider: 'rules' }).returning({ id: aiProcessingJobs.id });
      jobs.push({ jobId: job.id, meetingId: mt.id, key: m.key, review: m.review });
    }

    this.trigger.kick(); // hosting without an always-running worker processes the sample meetings now
    await this.waitForJobs(jobs.map((j) => j.jobId), orgId);

    // Earlier meetings were reviewed by the demo team leads; those reviews are attributed to them.
    const reviewerFor = (key: string): PersonKey => (key === 'lab' ? 'meera' : 'neha');
    const created: Record<string, string> = {};
    for (const j of jobs.filter((x) => x.review === 'reviewed')) {
      const reviewer: AuthUser = { id: userOf[reviewerFor(j.key)], email: '', isSuperAdmin: false };
      const items = await this.db.select().from(extractedItems).where(and(eq(extractedItems.jobId, j.jobId), eq(extractedItems.reviewStatus, 'PENDING')));
      for (const it of items) {
        if (it.type === 'POTENTIAL_COMMITMENT') { await this.review.ambiguous(orgId, reviewer, it.id, 'Stretch goal; nobody owns it yet.'); continue; }
        if (it.type.endsWith('COMMITMENT') && !it.ownerMemberId) continue; // left in the queue: needs a person to pick an owner
        const r = await this.review.confirm(orgId, reviewer, it.id, {
          title: it.description, ownerMemberId: it.ownerMemberId, deadline: it.deadlineResolved ?? undefined,
          priority: /authentication|migration|ethics/i.test(it.description) ? 'HIGH' : 'MEDIUM', condition: it.condition ?? undefined,
        } as never);
        if (r.id) created[it.description] = r.id;
      }
    }

    // Progress on the reviewed work, so status, risk and dependencies have something to show.
    const lead = (k: PersonKey) => ({ user: { id: userOf[k], email: '', isSuperAdmin: false } as AuthUser, org: { organizationId: orgId, role: 'MANAGER' as const, memberId: member[k] } });
    const move = async (title: string, to: 'IN_PROGRESS' | 'COMPLETED' | 'BLOCKED', who: PersonKey, reason?: string) => {
      const id = created[title]; if (!id) return;
      const l = lead(who);
      await this.commitmentsSvc.changeStatus(orgId, l.user, l.org, id, { to, reason } as never);
    };
    const note = async (title: string, who: PersonKey, body: string) => { const id = created[title]; if (id) await this.commitmentsSvc.comment(orgId, lead(who).user, id, body); };
    await move('Finish the database migration', 'IN_PROGRESS', 'vikram'); await move('Finish the database migration', 'COMPLETED', 'vikram');
    await move('Chase the client for the credentials', 'COMPLETED', 'neha');
    await move('Complete the backend authentication API', 'IN_PROGRESS', 'arjun');
    await note('Complete the backend authentication API', 'arjun', 'Login and logout endpoints are done. Token refresh still in progress.');
    await move('Send the calibration dataset', 'IN_PROGRESS', 'rohan');
    await move('Book the spectrometer slots', 'COMPLETED', 'ananya');
    await move('Follow up with the ethics committee', 'IN_PROGRESS', 'meera');
    await note('Follow up with the ethics committee', 'meera', 'Committee meets on the 20th; our application is on the agenda.');

    // Dependencies: accept what the meetings implied, plus one stated explicitly.
    const neha = lead('neha').user;
    const graph = await this.deps.graph(orgId, { show: 'all' });
    for (const s of graph.suggestions) await this.deps.create(orgId, neha, { fromCommitmentId: s.fromId, toCommitmentId: s.toId, note: s.reason } as never).catch(() => undefined);
    if (created['Complete the backend authentication API'] && created['Finish the database migration']) {
      await this.deps.create(orgId, neha, { fromCommitmentId: created['Complete the backend authentication API'], toCommitmentId: created['Finish the database migration'], note: '“The database migration has to land first.”' } as never).catch(() => undefined);
    }
    // Decisions linked to the work that carries them out.
    const decs = await this.db.select({ id: decisions.id, title: decisions.title }).from(decisions).where(eq(decisions.organizationId, orgId));
    for (const d of decs) {
      const target = /PostgreSQL/.test(d.title) ? created['Finish the database migration'] : /spectrometer/.test(d.title) ? created['Book the spectrometer slots'] : undefined;
      if (target) await this.deps.linkDecision(orgId, neha, d.id, target);
    }

    await this.backdate(orgId);
    await this.audit.record({ organizationId: orgId, actorId: user.id, action: 'demo.created', entityType: 'organization', entityId: orgId });
    this.logger.log(`Demo workspace ${orgId} created for user ${user.id}`);
    return { organizationId: orgId, name: org.name };
  }

  /**
   * The sample story happened over the last ten days, so its records carry those times:
   * items when the meeting ended, confirmations soon after, progress and completions on plausible days.
   * Only demo rows are touched; this is what makes the demo's analytics read like a real fortnight.
   */
  private async backdate(orgId: string) {
    const q = (s: ReturnType<typeof sql>) => this.db.execute(s);
    await q(sql`update ai_processing_jobs j set created_at = m.meeting_date + interval '70 minutes', started_at = m.meeting_date + interval '70 minutes', finished_at = m.meeting_date + interval '71 minutes'
      from meetings m where m.id = j.meeting_id and j.organization_id = ${orgId}`);
    await q(sql`update extracted_items i set created_at = m.meeting_date + interval '71 minutes' from meetings m where m.id = i.meeting_id and i.organization_id = ${orgId}`);
    await q(sql`update review_actions r set created_at = m.meeting_date + interval '3 hours' from extracted_items i join meetings m on m.id = i.meeting_id where r.item_id = i.id and i.organization_id = ${orgId}`);
    await q(sql`update commitments c set created_at = m.meeting_date + interval '3 hours', confirmed_at = m.meeting_date + interval '3 hours'
      from meetings m where m.id = c.meeting_id and c.organization_id = ${orgId}`);
    await q(sql`update commitments c set completed_at = greatest(c.confirmed_at + interval '4 hours', least(now() - interval '5 hours', c.deadline::timestamptz - interval '9 hours'))
      where c.organization_id = ${orgId} and c.status = 'COMPLETED'`);
    await q(sql`update commitment_status_history h set created_at = case when h.to_status = 'COMPLETED' then c.completed_at
        when h.to_status = 'IN_PROGRESS' then c.confirmed_at + interval '1 day' else c.confirmed_at end
      from commitments c where c.id = h.commitment_id and c.organization_id = ${orgId}`);
    await q(sql`update commitments c set last_progress_at = (select max(created_at) from commitment_status_history where commitment_id = c.id) where c.organization_id = ${orgId}`);
    await q(sql`update commitment_comments cm set created_at = least(now() - interval '1 day', c.confirmed_at + interval '2 days') from commitments c where c.id = cm.commitment_id and c.organization_id = ${orgId}`);
    await q(sql`update commitment_dependencies set created_at = now() - interval '4 days' where organization_id = ${orgId}`);
  }

  private async waitForJobs(ids: string[], orgId: string) {
    const deadline = Date.now() + Number(process.env.DEMO_WAIT_MS ?? 45_000);
    while (Date.now() < deadline) {
      const rows = await this.db.select({ status: aiProcessingJobs.status }).from(aiProcessingJobs).where(inArray(aiProcessingJobs.id, ids));
      if (rows.every((r) => r.status === 'SUCCEEDED')) return;
      if (rows.some((r) => r.status === 'FAILED')) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    await this.removeOrg(orgId);
    throw new ServiceUnavailableException({ code: 'WORKER_UNAVAILABLE', message: "The AI service didn't process the sample meetings. Make sure it is running (it handles the demo without an AI model), then try again." });
  }

  private async removeOrg(orgId: string) {
    const tag = orgId.slice(0, 8);
    await this.db.delete(organizations).where(eq(organizations.id, orgId));
    await this.db.delete(users).where(and(like(users.email, `%.${tag}@${DEMO_EMAIL_DOMAIN}`), eq(users.status, 'DISABLED')));
  }

  /** Deletes a demo organization and every demo person in it, whether or not they could sign in. */
  async removeDemo(orgId: string) {
    const tag = orgId.slice(0, 8);
    await this.db.delete(organizations).where(and(eq(organizations.id, orgId), eq(organizations.isDemo, true)));
    await this.db.delete(users).where(like(users.email, `%.${tag}@${DEMO_EMAIL_DOMAIN}`));
  }

  /** Deletes a demo organization and its demo people. Real organizations can't be deleted this way. */
  async remove(orgId: string, actorId: string) {
    const [o] = await this.db.select({ isDemo: organizations.isDemo, slug: organizations.slug }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!o) throw new NotFoundException({ code: 'ORG_NOT_FOUND', message: 'Organization not found.' });
    if (o.slug === 'public-demo') throw new BadRequestException({ code: 'SHARED_DEMO', message: 'The shared demo is reset every night and can’t be deleted.' });
    if (!o.isDemo) throw new BadRequestException({ code: 'NOT_A_DEMO', message: 'Only demo workspaces can be deleted here.' });
    await this.removeOrg(orgId);
    this.logger.log(`Demo workspace ${orgId} deleted by ${actorId}`);
  }
}

@Controller('organizations')
export class DemoController {
  constructor(private readonly s: DemoService) {}

  @Post('demo')
  async create(@CurrentUser() u: AuthUser) { return { data: await this.s.create(u) }; }

  @Delete(':orgId/demo') @RequireOrgRole('ORG_ADMIN') @HttpCode(204)
  async remove(@Param('orgId') orgId: string, @CurrentUser() u: AuthUser) { await this.s.remove(orgId, u.id); }
}

@Module({ imports: [OrganizationsModule, ReviewModule, CommitmentsModule, DependenciesModule], controllers: [DemoController], providers: [DemoService], exports: [DemoService] })
export class DemoModule {}

