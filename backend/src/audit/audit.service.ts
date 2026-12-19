import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { DB, type Database } from '../database/database.module.js';
import { auditLogs } from '../database/schema/index.js';

export interface AuditEntry {
  organizationId?: string | null;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
}

@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async record(e: AuditEntry, tx: Pick<Database, 'insert'> = this.db) {
    await tx.insert(auditLogs).values({
      organizationId: e.organizationId ?? null,
      actorId: e.actorId ?? null,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId ?? null,
      metadata: e.metadata ?? {},
      ip: e.ip && e.ip !== '::1' ? e.ip.replace(/^::ffff:/, '') : null,
    });
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
