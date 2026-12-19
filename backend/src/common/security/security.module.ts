import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthGuard } from './auth.guard.js';
import { JwtService } from './jwt.service.js';
import { OrgRoleGuard } from './org-role.guard.js';

/** Order matters: rate limit, then authenticate, then check organization role. */
@Global()
@Module({
  imports: [ThrottlerModule.forRoot({
    throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
    // Automated tests make many sign-ups per minute; limits are verified separately.
    skipIf: () => process.env.WT_DISABLE_RATE_LIMIT === '1',
  })],
  providers: [
    JwtService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: OrgRoleGuard },
  ],
  exports: [JwtService],
})
export class SecurityModule {}
