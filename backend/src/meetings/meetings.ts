import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Injectable, Module,
  NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsOptional, IsString, IsUUID, Length, MaxLength, ValidateNested, Matches } from 'class-validator';
import { and, asc, desc, eq, ilike, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { DB, type Database } from '../database/database.module.js';
import { documents, meetingParticipants, meetings, organizationMembers, projects, users, transcriptLines } from '../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, RequireOrgRole, type AuthUser } from '../common/security/decorators.js';
import { assertInOrg } from '../common/tenancy.js';
import { env } from '../config/env.js';
import { MAX_UPLOAD_BYTES, extract, findSpeakers, normalize } from '../documents/extract.js';
import { convertTranscript } from '../documents/transcripts.js';
import { assertVisible, scoped } from '../common/scope.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class ParticipantDto {
  @IsOptional() @IsUUID() memberId?: string | null;
  @Transform(trim) @IsString() @Length(1, 120) displayName!: string;
}
class CreateMeetingDto {
  @Transform(trim) @IsString() @Length(2, 200, { message: 'Title must be 2 to 200 characters.' }) title!: string;
  @IsUUID('all', { message: 'Choose a project.' }) projectId!: string;
  @IsDateString({}, { message: 'Enter the meeting date and time.' }) meetingDate!: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/) @MaxLength(64) timezone?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(5000) notes?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ParticipantDto) participants?: ParticipantDto[];
}
class UpdateMeetingDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 200, { message: 'Title must be 2 to 200 characters.' }) title?: string;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsDateString() meetingDate?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(5000) notes?: string;
}
class ParticipantsDto {
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ParticipantDto) participants!: ParticipantDto[];
}
class TypedNotesDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) title?: string;
  @IsString() @Length(20, 200_000, { message: 'Notes must be at least 20 characters.' }) content!: string;
}
class ListMeetingsQuery {
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

@Injectable()
export class MeetingsService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService) {}

  list(orgId: string, q: ListMeetingsQuery) {
    const conds: SQL[] = [eq(meetings.organizationId, orgId), isNull(meetings.deletedAt)];
    if (q.projectId) conds.push(eq(meetings.projectId, q.projectId));
    const vis = scoped(meetings.projectId); if (vis) conds.push(vis);
    if (q.q) conds.push(ilike(meetings.title, `%${q.q}%`));
    return this.db.select({
      id: meetings.id, title: meetings.title, meetingDate: meetings.meetingDate, timezone: meetings.timezone, status: meetings.status,
      projectId: meetings.projectId, projectName: projects.name, createdAt: meetings.createdAt,
      documentCount: sql<number>`(select count(*)::int from ${documents} where ${documents.meetingId} = ${meetings.id})`,
      participantCount: sql<number>`(select count(*)::int from ${meetingParticipants} where ${meetingParticipants.meetingId} = ${meetings.id})`,
    }).from(meetings).innerJoin(projects, eq(projects.id, meetings.projectId))
      .where(and(...conds)).orderBy(desc(meetings.meetingDate)).limit(200);
  }

  private async findMeeting(orgId: string, id: string) {
    const [m] = await this.db.select().from(meetings).where(and(eq(meetings.id, id), eq(meetings.organizationId, orgId), isNull(meetings.deletedAt))).limit(1);
    if (!m) throw new NotFoundException({ code: 'MEETING_NOT_FOUND', message: 'Meeting not found.' });
    assertVisible(m.projectId, 'Meeting');
    return m;
  }

  async get(orgId: string, id: string) {
    const m = await this.findMeeting(orgId, id);
    const [project] = await this.db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, m.projectId));
    const [creator] = await this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, m.createdBy));
    const participants = await this.db.select({ id: meetingParticipants.id, memberId: meetingParticipants.memberId, displayName: meetingParticipants.displayName })
      .from(meetingParticipants).where(eq(meetingParticipants.meetingId, id)).orderBy(asc(meetingParticipants.displayName));
    const docs = await this.db.select({
      id: documents.id, kind: documents.kind, originalFilename: documents.originalFilename, mimeType: documents.mimeType,
      sizeBytes: documents.sizeBytes, charCount: documents.charCount, lineCount: documents.lineCount, speakers: documents.speakers, sourceFormat: documents.sourceFormat,
      createdAt: documents.createdAt, uploadedBy: users.displayName,
    }).from(documents).innerJoin(users, eq(users.id, documents.uploadedBy))
      .where(eq(documents.meetingId, id)).orderBy(asc(documents.createdAt));
    const known = new Set(participants.map((p) => p.displayName.toLowerCase()));
    const suggestedParticipants = [...new Set(docs.flatMap((d) => d.speakers))].filter((s) => !known.has(s.toLowerCase()));
    return { ...m, project, createdByName: creator?.displayName, participants, documents: docs, suggestedParticipants };
  }

  private async validParticipants(orgId: string, list: ParticipantDto[]) {
    const ids = [...new Set(list.map((p) => p.memberId).filter(Boolean) as string[])];
    if (ids.length) {
      const found = await this.db.select({ id: organizationMembers.id }).from(organizationMembers)
        .where(and(eq(organizationMembers.organizationId, orgId), inArray(organizationMembers.id, ids)));
      if (found.length !== ids.length) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'One or more participants are not members of this organization.' });
    }
    const seen = new Set<string>();
    return list.filter((p) => { const k = p.displayName.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  }

  async create(orgId: string, actorId: string, dto: CreateMeetingDto) {
    await assertInOrg(this.db, projects, dto.projectId, orgId, 'project');
    assertVisible(dto.projectId, 'Project');
    const participants = await this.validParticipants(orgId, dto.participants ?? []);
    const id = await this.db.transaction(async (tx) => {
      const [m] = await tx.insert(meetings).values({
        organizationId: orgId, projectId: dto.projectId, title: dto.title, meetingDate: new Date(dto.meetingDate),
        timezone: dto.timezone ?? 'UTC', notes: dto.notes, createdBy: actorId,
      }).returning({ id: meetings.id });
      if (participants.length) await tx.insert(meetingParticipants).values(participants.map((p) => ({ meetingId: m.id, memberId: p.memberId ?? null, displayName: p.displayName })));
      await this.audit.record({ organizationId: orgId, actorId, action: 'meeting.created', entityType: 'meeting', entityId: m.id }, tx);
      return m.id;
    });
    return this.get(orgId, id);
  }

  async update(orgId: string, actorId: string, id: string, dto: UpdateMeetingDto) {
    await this.findMeeting(orgId, id);
    await assertInOrg(this.db, projects, dto.projectId, orgId, 'project');
    if (dto.projectId) assertVisible(dto.projectId, 'Project');
    await this.db.update(meetings).set({ ...dto, meetingDate: dto.meetingDate ? new Date(dto.meetingDate) : undefined }).where(eq(meetings.id, id));
    await this.audit.record({ organizationId: orgId, actorId, action: 'meeting.updated', entityType: 'meeting', entityId: id, metadata: { fields: Object.keys(dto) } });
    return this.get(orgId, id);
  }

  async setParticipants(orgId: string, id: string, list: ParticipantDto[]) {
    await this.findMeeting(orgId, id);
    const participants = await this.validParticipants(orgId, list);
    await this.db.transaction(async (tx) => {
      await tx.delete(meetingParticipants).where(eq(meetingParticipants.meetingId, id));
      if (participants.length) await tx.insert(meetingParticipants).values(participants.map((p) => ({ meetingId: id, memberId: p.memberId ?? null, displayName: p.displayName })));
    });
    return this.get(orgId, id);
  }

  async remove(orgId: string, actorId: string, id: string) {
    await this.findMeeting(orgId, id);
    await this.db.update(meetings).set({ deletedAt: new Date() }).where(eq(meetings.id, id));
    await this.audit.record({ organizationId: orgId, actorId, action: 'meeting.deleted', entityType: 'meeting', entityId: id });
  }

  private async saveDocument(orgId: string, actorId: string, meetingId: string, input: {
    kind: 'TRANSCRIPT_FILE' | 'TYPED_NOTES'; filename: string; mimeType: string; raw: Buffer; text: string; lineCount: number; speakers: string[]; store: boolean; sourceFormat?: string | null;
  }) {
    const sha256 = createHash('sha256').update(input.raw).digest('hex');
    const dup = await this.db.select({ id: documents.id }).from(documents).where(and(eq(documents.meetingId, meetingId), eq(documents.sha256, sha256))).limit(1);
    if (dup.length) throw new ConflictException({ code: 'DUPLICATE_DOCUMENT', message: 'This exact file is already attached to the meeting.' });

    let storagePath: string | null = null;
    if (input.store) {
      // Random name, outside any served folder; the original name is kept only as data.
      const dir = resolve(process.cwd(), '..', env.UPLOAD_DIR, orgId);
      await mkdir(dir, { recursive: true });
      storagePath = join(orgId, `${randomUUID()}.bin`);
      await writeFile(resolve(process.cwd(), '..', env.UPLOAD_DIR, storagePath), input.raw, { mode: 0o600 });
    }
    try {
      const [d] = await this.db.insert(documents).values({
        organizationId: orgId, meetingId, kind: input.kind, originalFilename: input.filename.slice(0, 255), mimeType: input.mimeType,
        sizeBytes: input.raw.length, sha256, storagePath, textContent: input.text, charCount: input.text.length,
        lineCount: input.lineCount, speakers: input.speakers, sourceFormat: input.sourceFormat ?? null, uploadedBy: actorId,
      }).returning({ id: documents.id });
      // Index each line for transcript search.
      const lines = input.text.split('\n').map((text, i) => ({ documentId: d.id, lineNumber: i + 1, organizationId: orgId, meetingId, text })).filter((l) => l.text.trim());
      for (let i = 0; i < lines.length; i += 1000) await this.db.insert(transcriptLines).values(lines.slice(i, i + 1000));
      await this.db.update(meetings).set({ status: 'UPLOADED' }).where(and(eq(meetings.id, meetingId), eq(meetings.status, 'DRAFT')));
      await this.audit.record({ organizationId: orgId, actorId, action: 'document.added', entityType: 'document', entityId: d.id, metadata: { meetingId, kind: input.kind, sizeBytes: input.raw.length } });
      return d.id;
    } catch (e) {
      if (storagePath) await unlink(resolve(process.cwd(), '..', env.UPLOAD_DIR, storagePath)).catch(() => undefined);
      throw e;
    }
  }

  async upload(orgId: string, actorId: string, meetingId: string, file: Express.Multer.File | undefined) {
    await this.findMeeting(orgId, meetingId);
    if (!file) throw new BadRequestException({ code: 'NO_FILE', message: 'Choose a file to upload.' });
    const filename = Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[\\/\0]/g, '_');
    const ex = await extract(file.buffer, filename);
    await this.saveDocument(orgId, actorId, meetingId, { kind: 'TRANSCRIPT_FILE', filename, mimeType: ex.mimeType, raw: file.buffer, text: ex.text, lineCount: ex.lineCount, speakers: ex.speakers, sourceFormat: ex.sourceFormat, store: env.UPLOAD_STORE === 'disk' });
    return this.get(orgId, meetingId);
  }

  async addNotes(orgId: string, actorId: string, meetingId: string, dto: TypedNotesDto) {
    await this.findMeeting(orgId, meetingId);
    // Pasted transcripts (e.g. copied from Teams or Meet) are converted the same way as uploaded ones.
    const converted = convertTranscript(normalize(dto.content));
    const text = normalize(converted.text);
    await this.saveDocument(orgId, actorId, meetingId, {
      kind: 'TYPED_NOTES', filename: dto.title || 'Typed notes', mimeType: 'text/plain', raw: Buffer.from(dto.content, 'utf8'),
      text, lineCount: text.split('\n').length, speakers: findSpeakers(text), sourceFormat: converted.format, store: false,
    });
    return this.get(orgId, meetingId);
  }

  async getDocument(orgId: string, docId: string) {
    const [d] = await this.db.select({
      id: documents.id, meetingId: documents.meetingId, kind: documents.kind, originalFilename: documents.originalFilename,
      mimeType: documents.mimeType, sizeBytes: documents.sizeBytes, textContent: documents.textContent, charCount: documents.charCount,
      lineCount: documents.lineCount, speakers: documents.speakers, sourceFormat: documents.sourceFormat, createdAt: documents.createdAt, projectId: meetings.projectId,
    }).from(documents).innerJoin(meetings, eq(meetings.id, documents.meetingId))
      .where(and(eq(documents.id, docId), eq(documents.organizationId, orgId), isNull(meetings.deletedAt))).limit(1);
    if (!d) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Document not found.' });
    assertVisible(d.projectId, 'Document');
    const { projectId: _p, ...doc } = d;
    return doc;
  }

  async removeDocument(orgId: string, actorId: string, docId: string) {
    await this.getDocument(orgId, docId);
    const [d] = await this.db.delete(documents).where(and(eq(documents.id, docId), eq(documents.organizationId, orgId)))
      .returning({ id: documents.id, storagePath: documents.storagePath, meetingId: documents.meetingId });
    if (!d) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Document not found.' });
    if (d.storagePath) await unlink(resolve(process.cwd(), '..', env.UPLOAD_DIR, d.storagePath)).catch(() => undefined);
    const [{ n }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(documents).where(eq(documents.meetingId, d.meetingId));
    if (n === 0) await this.db.update(meetings).set({ status: 'DRAFT' }).where(and(eq(meetings.id, d.meetingId), eq(meetings.status, 'UPLOADED')));
    await this.audit.record({ organizationId: orgId, actorId, action: 'document.deleted', entityType: 'document', entityId: docId });
  }
}

@Controller('organizations/:orgId')
export class MeetingsController {
  constructor(private readonly s: MeetingsService) {}

  @Get('meetings') @RequireOrgRole('VIEWER')
  async list(@Param('orgId') orgId: string, @Query() q: ListMeetingsQuery) { return { data: await this.s.list(orgId, q) }; }

  @Post('meetings') @RequireOrgRole('TEAM_LEAD')
  async create(@Param('orgId') orgId: string, @CurrentUser() u: AuthUser, @Body() dto: CreateMeetingDto) { return { data: await this.s.create(orgId, u.id, dto) }; }

  @Get('meetings/:id') @RequireOrgRole('VIEWER')
  async get(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.s.get(orgId, id) }; }

  @Patch('meetings/:id') @RequireOrgRole('TEAM_LEAD')
  async update(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: UpdateMeetingDto) { return { data: await this.s.update(orgId, u.id, id, dto) }; }

  @Delete('meetings/:id') @RequireOrgRole('TEAM_LEAD') @HttpCode(204)
  async remove(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { await this.s.remove(orgId, u.id, id); }

  @Put('meetings/:id/participants') @RequireOrgRole('TEAM_LEAD')
  async participants(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ParticipantsDto) { return { data: await this.s.setParticipants(orgId, id, dto.participants) }; }

  @Post('meetings/:id/documents') @RequireOrgRole('TEAM_LEAD')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 } }))
  async upload(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File) {
    return { data: await this.s.upload(orgId, u.id, id, file) };
  }

  @Post('meetings/:id/notes') @RequireOrgRole('TEAM_LEAD')
  async notes(@Param('orgId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @Body() dto: TypedNotesDto) { return { data: await this.s.addNotes(orgId, u.id, id, dto) }; }

  @Get('documents/:docId') @RequireOrgRole('VIEWER')
  async document(@Param('orgId') orgId: string, @Param('docId', ParseUUIDPipe) docId: string) { return { data: await this.s.getDocument(orgId, docId) }; }

  @Delete('documents/:docId') @RequireOrgRole('TEAM_LEAD') @HttpCode(204)
  async removeDocument(@Param('orgId') orgId: string, @Param('docId', ParseUUIDPipe) docId: string, @CurrentUser() u: AuthUser) { await this.s.removeDocument(orgId, u.id, docId); }
}

@Module({ controllers: [MeetingsController], providers: [MeetingsService] })
export class MeetingsModule {}
