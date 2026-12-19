import { Controller, Get, HttpCode, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { Pool } from 'pg';
import { PG_POOL } from '../database/database.module.js';
import { Public } from '../common/security/decorators.js';
import { SkipThrottle } from '@nestjs/throttler';

type Status = 'UP' | 'DOWN';

/** Liveness + database readiness. Used by the frontend status panel and, later, by deployment probes. */
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  @HttpCode(200)
  async check(@Res({ passthrough: true }) res: Response) {
    let database: { status: Status; detail?: string };
    try {
      await this.pool.query('SELECT 1');
      database = { status: 'UP' };
    } catch {
      database = { status: 'DOWN', detail: 'Cannot reach PostgreSQL' };
    }
    const status: Status = database.status === 'UP' ? 'UP' : 'DOWN';
    if (status === 'DOWN') res.status(503);
    return { data: { status, service: 'worktrace-api', components: { database } } };
  }
}
