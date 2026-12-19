import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { and, eq, isNull, isNotNull, sql } from 'drizzle-orm';
import { DB, type Database } from '../database/database.module.js';
import { commitmentDependencies, commitments, decisionCommitments, decisions, extractedItems, organizationMembers, projects, users } from '../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, RequireOrgRole, type AuthUser } from '../common/security/decorators.js';
import { findCycle, layers, reach, type Edge } from './graph.js';
import { assessRisks, type Risk } from './risk.js';
import { suggestDependencies } from './suggest.js';
import { canSee, isRestricted, scoped } from '../common/scope.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class GraphQuery { @IsOptional() @IsUUID() projectId?: string; @IsOptional() @IsIn(['open', 'all']) show?: 'open' | 'all' }
class RiskQuery { @IsOptional() @IsUUID() projectId?: string }
class CreateEdgeDto {
  @IsUUID() fromCommitmentId!: string;
  @IsUUID() toCommitmentId!: string;
  @IsOptional() @IsIn(['DEPENDS_ON', 'RELATED_TO']) type?: 'DEPENDS_ON' | 'RELATED_TO';
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}
class LinkDto { @IsUUID() commitmentId!: string }

type Row = { id: string; title: string; status: string; deadline: string | null; priority: string; ownerMemberId: string | null; ownerName: string | null;
  projectId: string; projectName: string; deadlineChanges: number; confirmedAt: Date | null; lastProgressAt: Date | null };

@Injectable()
export class DependenciesService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService) {}

  /** All live commitments and edges for the org: the inputs to every graph and risk calculation. */
  private async load(orgId: string) {
    const allRows: Row[] = await this.db.select({
      id: commitments.id, title: commitments.title, status: commitments.status, deadline: commitments.deadline, priority: commitments.priority,
      ownerMemberId: commitments.ownerMemberId, ownerName: users.displayName, projectId: commitments.projectId, projectName: projects.name,
      deadlineChanges: commitments.deadlineChanges, confirmedAt: commitments.confirmedAt, lastProgressAt: commitments.lastProgressAt,
    }).from(commitments)
      .innerJoin(projects, eq(projects.id, commitments.projectId))
      .leftJoin(organizationMembers, eq(organizationMembers.id, commitments.ownerMemberId))
      .leftJoin(users, eq(users.id, organizationMembers.userId))
      .where(and(eq(commitments.organizationId, orgId), isNull(commitments.deletedAt)));
    const allEdges = await this.db.select().from(commitmentDependencies).where(eq(commitmentDependencies.organizationId, orgId));
    const allDependsOn: Edge[] = allEdges.filter((e) => e.type === 'DEPENDS_ON').map((e) => ({ from: e.fromCommitmentId, to: e.toCommitmentId }));
    // Risk is judged on the whole organization's graph (a team can be held up by another team's work),
    // but a restricted viewer only gets their own commitments back, and never the titles of work outside their scope.
    const risks = assessRisks(allRows, allDependsOn);
    const rows = allRows.filter((r) => canSee(r.projectId));
    const visibleIds = new Set(rows.map((r) => r.id));
    if (isRestricted()) {
      const hidden = allRows.filter((r) => !visibleIds.has(r.id));
      for (const id of visibleIds) {
        const risk = risks.get(id);
        if (!risk) continue;
        for (const ind of risk.indicators) {
          if (ind.relatedIds.every((x) => visibleIds.has(x))) continue;
          for (const h of hidden) if (ind.relatedIds.includes(h.id)) ind.reason = ind.reason.replaceAll(`“${h.title}”`, 'work in another team');
          ind.reason = ind.reason.replace(/^work in another team/, 'Work in another team');
          ind.relatedIds = ind.relatedIds.filter((x) => visibleIds.has(x));
        }
      }
    }
    const edgeRows = allEdges.filter((e) => visibleIds.has(e.fromCommitmentId) && visibleIds.has(e.toCommitmentId));
    const dependsOn = allDependsOn.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to));
    return { rows, byId: new Map(rows.map((r) => [r.id, r])), allById: new Map(allRows.map((r) => [r.id, r])), edgeRows, allEdges, dependsOn, allDependsOn, risks, visibleIds };
  }

  private async suggestions(orgId: string, rows: Row[], edgeRows: { fromCommitmentId: string; toCommitmentId: string }[]) {
    const sources = await this.db.select({
      commitmentId: commitments.id, title: commitments.title, projectId: commitments.projectId,
      dependsOnText: extractedItems.dependsOnText, condition: commitments.condition, evidence: extractedItems.evidenceText,
    }).from(commitments).innerJoin(extractedItems, eq(extractedItems.id, commitments.sourceItemId))
      .where(and(eq(commitments.organizationId, orgId), isNull(commitments.deletedAt), isNotNull(commitments.sourceItemId), scoped(commitments.projectId)));
    const existing = new Set(edgeRows.flatMap((e) => [`${e.fromCommitmentId}>${e.toCommitmentId}`, `${e.toCommitmentId}>${e.fromCommitmentId}`]));
    return suggestDependencies(sources, rows.map((r) => ({ id: r.id, title: r.title, projectId: r.projectId })), existing);
  }

  async graph(orgId: string, q: GraphQuery) {
    const { rows, edgeRows, dependsOn, risks } = await this.load(orgId);
    const inProject = rows.filter((r) => !q.projectId || r.projectId === q.projectId);
    const linked = new Set(edgeRows.flatMap((e) => [e.fromCommitmentId, e.toCommitmentId]));
    const visible = inProject.filter((r) => q.show === 'all' || ['CONFIRMED', 'IN_PROGRESS', 'BLOCKED'].includes(r.status) || linked.has(r.id));
    const ids = new Set(visible.map((r) => r.id));
    const lay = layers([...ids], dependsOn);
    const suggestions = (await this.suggestions(orgId, rows, edgeRows)).filter((s) => ids.has(s.fromId) && ids.has(s.toId));
    return {
      nodes: visible.map((r) => ({ ...r, layer: lay.get(r.id) ?? 0, risk: risks.get(r.id) as Risk })),
      edges: edgeRows.filter((e) => ids.has(e.fromCommitmentId) && ids.has(e.toCommitmentId))
        .map((e) => ({ id: e.id, from: e.fromCommitmentId, to: e.toCommitmentId, type: e.type, note: e.note })),
      suggestions,
    };
  }

  async create(orgId: string, actor: AuthUser, dto: CreateEdgeDto) {
    const { byId, allById, allEdges: edgeRows, allDependsOn: dependsOn, visibleIds } = await this.load(orgId);
    const from = byId.get(dto.fromCommitmentId); const to = byId.get(dto.toCommitmentId);
    if (!from || !to) throw new NotFoundException({ code: 'COMMITMENT_NOT_FOUND', message: "One of those commitments doesn't exist in this organization." });
    if (from.id === to.id) throw new BadRequestException({ code: 'SELF_DEPENDENCY', message: "A commitment can't depend on itself." });
    const type = dto.type ?? 'DEPENDS_ON';
    if (edgeRows.some((e) => e.type === type && ((e.fromCommitmentId === from.id && e.toCommitmentId === to.id) || (type === 'RELATED_TO' && e.fromCommitmentId === to.id && e.toCommitmentId === from.id)))) {
      throw new ConflictException({ code: 'DUPLICATE_DEPENDENCY', message: 'These commitments are already linked.' });
    }
    if (type === 'DEPENDS_ON') {
      const loop = findCycle(dependsOn, from.id, to.id);
      if (loop) {
        const names = loop.map((id) => (visibleIds.has(id) ? `“${allById.get(id)!.title}”` : 'work in another team'));
        throw new ConflictException({ code: 'CYCLE', message: `That would create a loop: ${names.join(' → ')}. Each item would be waiting on itself.`, path: loop });
      }
    }
    const [e] = await this.db.insert(commitmentDependencies).values({
      organizationId: orgId, fromCommitmentId: from.id, toCommitmentId: to.id, type, note: dto.note ?? null, createdBy: actor.id,
    }).returning();
    await this.audit.record({ organizationId: orgId, actorId: actor.id, action: 'dependency.created', entityType: 'commitment_dependency', entityId: e.id, metadata: { from: from.id, to: to.id, type } });
    return e;
  }

  async remove(orgId: string, actor: AuthUser, id: string) {
    const { edgeRows } = await this.load(orgId);
    const [e] = edgeRows.some((x) => x.id === id)
      ? await this.db.delete(commitmentDependencies).where(and(eq(commitmentDependencies.id, id), eq(commitmentDependencies.organizationId, orgId))).returning({ id: commitmentDependencies.id })
      : [];
    if (!e) throw new NotFoundException({ code: 'DEPENDENCY_NOT_FOUND', message: 'Dependency not found.' });
    await this.audit.record({ organizationId: orgId, actorId: actor.id, action: 'dependency.deleted', entityType: 'commitment_dependency', entityId: id });
  }

  /** Upstream (what it waits for), downstream impact (what waits for it), risk and linked decisions. */
  async links(orgId: string, id: string) {
    const { byId, edgeRows, dependsOn, risks, rows } = await this.load(orgId);
    if (!byId.has(id)) throw new NotFoundException({ code: 'COMMITMENT_NOT_FOUND', message: 'Commitment not found.' });
    const pick = (cid: string) => { const r = byId.get(cid)!; return { id: r.id, title: r.title, status: r.status, deadline: r.deadline, ownerName: r.ownerName, risk: risks.get(r.id)!.level }; };
    const edgeId = (from: string, to: string) => edgeRows.find((e) => e.fromCommitmentId === from && e.toCommitmentId === to && e.type === 'DEPENDS_ON')?.id;
    const upstream = reach(dependsOn, id, 'up').map((r) => ({ ...pick(r.id), depth: r.depth, edgeId: r.depth === 1 ? edgeId(id, r.id) : undefined, via: r.via.map((v) => byId.get(v)!.title) }));
    const downstream = reach(dependsOn, id, 'down').map((r) => ({ ...pick(r.id), depth: r.depth, edgeId: r.depth === 1 ? edgeId(r.id, id) : undefined, via: r.via.map((v) => byId.get(v)!.title) }));
    const related = edgeRows.filter((e) => e.type === 'RELATED_TO' && (e.fromCommitmentId === id || e.toCommitmentId === id))
      .map((e) => ({ ...pick(e.fromCommitmentId === id ? e.toCommitmentId : e.fromCommitmentId), edgeId: e.id }));
    const linkedDecisions = await this.db.select({ id: decisions.id, title: decisions.title, implementationStatus: decisions.implementationStatus, linkId: decisionCommitments.id })
      .from(decisionCommitments).innerJoin(decisions, eq(decisions.id, decisionCommitments.decisionId)).where(and(eq(decisionCommitments.commitmentId, id), scoped(decisions.projectId)));
    const suggestions = (await this.suggestions(orgId, rows, edgeRows)).filter((s) => s.fromId === id || s.toId === id)
      .map((s) => ({ ...s, fromTitle: byId.get(s.fromId)!.title, toTitle: byId.get(s.toId)!.title }));
    return { risk: risks.get(id), upstream, downstream, related, decisions: linkedDecisions, suggestions };
  }

  async risks(orgId: string, q: RiskQuery) {
    const { rows, risks } = await this.load(orgId);
    const rank = { HIGH: 0, MEDIUM: 1, UNKNOWN: 2, LOW: 3 };
    return rows.filter((r) => !q.projectId || r.projectId === q.projectId)
      .map((r) => ({ ...r, risk: risks.get(r.id)! }))
      .filter((r) => r.risk.level === 'HIGH' || r.risk.level === 'MEDIUM')
      .sort((a, b) => rank[a.risk.level] - rank[b.risk.level] || (a.deadline ?? '9').localeCompare(b.deadline ?? '9'));
  }

  // Decision ↔ commitment links (decision-to-execution tracking)
  async decisionCommitments(orgId: string, decisionId: string) {
    const [d] = await this.db.select({ id: decisions.id }).from(decisions).where(and(eq(decisions.id, decisionId), eq(decisions.organizationId, orgId), scoped(decisions.projectId))).limit(1);
    if (!d) throw new NotFoundException({ code: 'DECISION_NOT_FOUND', message: 'Decision not found.' });
    return this.db.select({ linkId: decisionCommitments.id, id: commitments.id, title: commitments.title, status: commitments.status, deadline: commitments.deadline, ownerName: users.displayName })
      .from(decisionCommitments).innerJoin(commitments, eq(commitments.id, decisionCommitments.commitmentId))
      .leftJoin(organizationMembers, eq(organizationMembers.id, commitments.ownerMemberId)).leftJoin(users, eq(users.id, organizationMembers.userId))
      .where(and(eq(decisionCommitments.decisionId, decisionId), isNull(commitments.deletedAt), scoped(commitments.projectId)));
  }

  async linkDecision(orgId: string, actor: AuthUser, decisionId: string, commitmentId: string) {
    await this.decisionCommitments(orgId, decisionId);
    const [c] = await this.db.select({ id: commitments.id }).from(commitments).where(and(eq(commitments.id, commitmentId), eq(commitments.organizationId, orgId), isNull(commitments.deletedAt), scoped(commitments.projectId))).limit(1);
    if (!c) throw new NotFoundException({ code: 'COMMITMENT_NOT_FOUND', message: 'Commitment not found.' });
    await this.db.insert(decisionCommitments).values({ decisionId, commitmentId, createdBy: actor.id }).onConflictDoNothing();
    await this.audit.record({ organizationId: orgId, actorId: actor.id, action: 'decision.commitment_linked', entityType: 'decision', entityId: decisionId, metadata: { commitmentId } });
    return this.decisionCommitments(orgId, decisionId);
  }

  async unlinkDecision(orgId: string, decisionId: string, linkId: string) {
    await this.decisionCommitments(orgId, decisionId);
    await this.db.delete(decisionCommitments).where(and(eq(decisionCommitments.id, linkId), eq(decisionCommitments.decisionId, decisionId)));
  }

  /** Per-decision execution counts for the decisions list. */
  async decisionProgress(orgId: string) {
    const rows = await this.db.select({
      decisionId: decisionCommitments.decisionId,
      total: sql<number>`count(*)::int`,
      completed: sql<number>`count(*) filter (where ${commitments.status} = 'COMPLETED')::int`,
    }).from(decisionCommitments).innerJoin(commitments, eq(commitments.id, decisionCommitments.commitmentId))
      .innerJoin(decisions, eq(decisions.id, decisionCommitments.decisionId))
      .where(and(eq(decisions.organizationId, orgId), isNull(commitments.deletedAt), scoped(decisions.projectId), scoped(commitments.projectId))).groupBy(decisionCommitments.decisionId);
    return Object.fromEntries(rows.map((r) => [r.decisionId, { total: r.total, completed: r.completed }]));
  }
}

@Controller('organizations/:orgId')
export class DependenciesController {
  constructor(private readonly s: DependenciesService) {}

  @Get('graph') @RequireOrgRole('TEAM_LEAD')
  async graph(@Param('orgId') orgId: string, @Query() q: GraphQuery) { return { data: await this.s.graph(orgId, q) }; }

  @Get('risks') @RequireOrgRole('TEAM_LEAD')
  async risks(@Param('orgId') orgId: string, @Query() q: RiskQuery) { return { data: await this.s.risks(orgId, q) }; }

  @Post('dependencies') @RequireOrgRole('TEAM_LEAD')
  async create(@Param('orgId') orgId: string, @CurrentUser() u: AuthUser, @Body() dto: CreateEdgeDto) { return { data: await this.s.create(orgId, u, dto) }; }

  @Delete('dependencies/:id') @RequireOrgRole('TEAM_LEAD') @HttpCode(204)
  async remove(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { await this.s.remove(orgId, u, id); }

  @Get('commitments/:id/links') @RequireOrgRole('VIEWER')
  async links(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.links(orgId, id) }; }

  @Get('decisions-progress') @RequireOrgRole('VIEWER')
  async progress(@Param('orgId') orgId: string) { return { data: await this.s.decisionProgress(orgId) }; }

  @Get('decisions/:id/commitments') @RequireOrgRole('VIEWER')
  async decisionLinks(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.decisionCommitments(orgId, id) }; }

  @Post('decisions/:id/commitments') @RequireOrgRole('TEAM_LEAD')
  async link(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: LinkDto) { return { data: await this.s.linkDecision(orgId, u, id, dto.commitmentId) }; }

  @Delete('decisions/:id/commitments/:linkId') @RequireOrgRole('TEAM_LEAD') @HttpCode(204)
  async unlink(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @Param('linkId', ParseUUIDPipe) linkId: string) { await this.s.unlinkDecision(orgId, id, linkId); }
}

@Module({ controllers: [DependenciesController], providers: [DependenciesService], exports: [DependenciesService] })
export class DependenciesModule {}

