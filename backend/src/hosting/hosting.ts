import { Controller, ForbiddenException, Get, Headers, Module, NotFoundException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { Public } from '../common/security/decorators.js';
import { RemindersModule, RemindersService } from '../reminders/reminders.js';
import { PublicDemoModule, PublicDemoService } from '../demo/public-demo.js';

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The daily job for hosting without a long-running process: reminders, then (if public) a fresh demo. */
@Controller('internal')
export class CronController {
  constructor(private readonly reminders: RemindersService, private readonly demo: PublicDemoService) {}

  @Get('cron') @Public() @SkipThrottle()
  async run(@Headers('authorization') auth?: string) {
    if (!env.CRON_SECRET) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found.' });
    if (!auth || !same(auth, `Bearer ${env.CRON_SECRET}`)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Not allowed.' });
    const reminders = await this.reminders.tick();
    const demo = env.DEMO_PUBLIC === 'on' ? await this.demo.reset() : null;
    return { data: { reminders, demo } };
  }
}

@Module({ imports: [RemindersModule, PublicDemoModule], controllers: [CronController] })
export class HostingModule {}
