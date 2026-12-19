import {
  type CallHandler, Controller, type ExecutionContext, Get, Global, Inject, Injectable, Logger, Module, type NestInterceptor,
  type OnApplicationShutdown, type OnModuleInit, Req, Res,
} from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { EventEmitter } from 'node:events';
import { Client, type Pool } from 'pg';
import { tap, type Observable } from 'rxjs';
import { connectionConfig, PG_POOL } from '../database/database.module.js';
import { env } from '../config/env.js';
import { CurrentOrg, RequireOrgRole, type OrgContext } from '../common/security/decorators.js';

export const CHANNEL = 'worktrace_events';

/**
 * A change signal. It names the organization and the area that changed, never any record content:
 * browsers react by refetching through the normal, scoped endpoints, so an event can't reveal anything
 * the person isn't allowed to see. `memberIds` narrows an event to particular people (their own notifications).
 */
export interface LiveEvent { orgId: string; kind: string; memberIds?: string[] }

const KINDS = new Set(['commitments', 'meetings', 'review', 'notifications', 'projects', 'decisions', 'dependencies', 'structure', 'members', 'organization']);

/**
 * Fans change signals out to every API process through PostgreSQL LISTEN/NOTIFY (no extra infrastructure),
 * then to the open browser streams in this process.
 */
@Injectable()
export class EventsService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('LiveEvents');
  private readonly bus = new EventEmitter().setMaxListeners(0);
  private listener: Client | null = null;
  private closing = false;

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onModuleInit() { if (env.LIVE_UPDATES === 'on') await this.listen(); }

  async onApplicationShutdown() {
    this.closing = true;
    await this.listener?.end().catch(() => undefined);
  }

  private async listen(attempt = 0): Promise<void> {
    if (this.closing) return;
    const client = new Client(connectionConfig(true));
    client.on('notification', (m) => {
      if (m.channel !== CHANNEL || !m.payload) return;
      try { this.bus.emit('event', JSON.parse(m.payload) as LiveEvent); } catch { /* ignore malformed payloads */ }
    });
    client.on('error', () => undefined);
    client.on('end', () => {
      if (this.closing) return;
      this.listener = null;
      setTimeout(() => void this.listen(1), 2000).unref();
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${CHANNEL}`);
      this.listener = client;
      if (attempt) this.logger.log('Reconnected to the database for live updates');
    } catch (e) {
      await client.end().catch(() => undefined);
      if (attempt === 0) this.logger.warn(`Live updates unavailable for now: ${(e as Error).message}`);
      setTimeout(() => void this.listen(attempt + 1), Math.min(30_000, 1000 * 2 ** attempt)).unref();
    }
  }

  async publish(e: LiveEvent) {
    const payload = JSON.stringify({ orgId: e.orgId, kind: e.kind, ...(e.memberIds?.length ? { memberIds: e.memberIds.slice(0, 200) } : {}) });
    await this.pool.query('SELECT pg_notify($1, $2)', [CHANNEL, payload]).catch((err) => this.logger.warn(`Could not publish: ${(err as Error).message}`));
  }

  subscribe(fn: (e: LiveEvent) => void) {
    this.bus.on('event', fn);
    return () => { this.bus.off('event', fn); };
  }
}

/** Publishes a change signal after every successful write inside an organization. */
@Injectable()
export class LiveEventsInterceptor implements NestInterceptor {
  constructor(private readonly events: EventsService) {}
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request & { org?: OrgContext }>();
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next.handle();
    return next.handle().pipe(tap({
      next: () => {
        const org = req.org;
        if (!org) return;
        const area = (req.path.split(`/organizations/${org.organizationId}/`)[1] ?? '').split('/')[0] ?? '';
        if (area === 'assistant' || area === 'events') return; // reading or chatting changes no shared data
        if (area === 'notifications') { void this.events.publish({ orgId: org.organizationId, kind: 'notifications', memberIds: [org.memberId] }); return; }
        const kind = KINDS.has(area) ? area
          : ['departments', 'teams', 'department-managers'].includes(area) ? 'structure'
          : ['invitations'].includes(area) ? 'members'
          : area === '' ? 'organization' : 'commitments';
        void this.events.publish({ orgId: org.organizationId, kind });
      },
    }));
  }
}

const MAX_STREAM_MS = Math.max(1, env.JWT_ACCESS_TTL_MINUTES) * 60_000;

@Controller('organizations/:orgId/events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  /**
   * Server-sent events for this member. The stream ends when the access token would have expired, so the
   * browser reconnects with a fresh token and a deactivated or removed member is dropped within minutes.
   */
  @Get() @SkipThrottle() @RequireOrgRole('VIEWER')
  stream(@CurrentOrg() org: OrgContext, @Req() req: Request, @Res() res: Response) {
    if (env.LIVE_UPDATES === 'off') { res.status(204).end(); return; } // the browser stops and keeps its regular refresh
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const write = (event: string, data: object) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    write('ready', { retryMs: 3000 });
    const off = this.events.subscribe((e) => {
      if (e.orgId !== org.organizationId) return;
      if (e.memberIds && !e.memberIds.includes(org.memberId)) return;
      write('change', { kind: e.kind });
    });
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    const end = setTimeout(() => { write('reconnect', {}); res.end(); }, MAX_STREAM_MS);
    const close = () => { off(); clearInterval(ping); clearTimeout(end); };
    req.on('close', close);
    res.on('close', close);
  }
}

@Global()
@Module({
  controllers: [EventsController],
  providers: [EventsService, { provide: APP_INTERCEPTOR, useClass: LiveEventsInterceptor }],
  exports: [EventsService],
})
export class EventsModule {}
