import { Module } from '@nestjs/common';
import { DatabaseModule } from './database/database.module.js';
import { SecurityModule } from './common/security/security.module.js';
import { AuditModule } from './audit/audit.service.js';
import { HealthController } from './health/health.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { OrganizationsModule } from './organizations/organizations.module.js';
import { StructureModule } from './structure/structure.js';
import { ProjectsModule } from './projects/projects.js';
import { MeetingsModule } from './meetings/meetings.js';
import { ExtractionModule } from './extraction/extraction.js';
import { ReviewModule } from './review/review.js';
import { CommitmentsModule } from './commitments/commitments.js';
import { DecisionsModule } from './decisions/decisions.js';
import { DependenciesModule } from './graph/dependencies.js';
import { DemoModule } from './demo/demo.js';
import { NotificationsModule } from './notifications/notifications.js';
import { AnalyticsModule } from './analytics/analytics.js';
import { ReportsModule } from './reports/reports.js';
import { MailModule } from './mail/mailer.js';
import { DashboardModule } from './dashboard/dashboard.js';
import { AssistantModule } from './assistant/assistant.js';
import { RemindersModule } from './reminders/reminders.js';
import { EventsModule } from './events/events.js';
import { PlatformModule } from './platform/platform.js';
import { HostingModule } from './hosting/hosting.js';
import { WorkerTriggerModule } from './hosting/worker-trigger.js';

@Module({
  imports: [DatabaseModule, WorkerTriggerModule, EventsModule, SecurityModule, AuditModule, AuthModule, OrganizationsModule, StructureModule, ProjectsModule, MeetingsModule, ExtractionModule, ReviewModule, CommitmentsModule, DecisionsModule, DependenciesModule, DemoModule, NotificationsModule, AnalyticsModule, ReportsModule, MailModule, DashboardModule, AssistantModule, RemindersModule, PlatformModule, HostingModule],
  controllers: [HealthController],
})
export class AppModule {}
