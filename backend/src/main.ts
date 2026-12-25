import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import { BadRequestException } from '@nestjs/common';
import type { ValidationError } from 'class-validator';
import { AppModule } from './app.module.js';
import { ProblemDetailsFilter } from './common/http/problem-details.filter.js';
import { env } from './config/env.js';
import { requestContext } from './common/scope.js';
import { DB, runMigrations, type Database } from './database/database.module.js';

export function configureApp(app: import('@nestjs/common').INestApplication) {
  app.setGlobalPrefix('api/v1');
  // Every request gets its own context; the org guard stores the caller's visible scope in it.
  app.use((_req: unknown, _res: unknown, next: () => void) => requestContext.run({}, next));
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: env.CORS_ALLOWED_ORIGINS.split(',').map((o) => o.trim()), credentials: true });
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true, forbidNonWhitelisted: true, transform: true,
    // Field-level messages the web app can show next to each input.
    exceptionFactory: (errors: ValidationError[]) => {
      const fieldErrors = errors.flatMap((e) => Object.values(e.constraints ?? {}).slice(0, 1).map((message) => ({ field: e.property, message })));
      return new BadRequestException({ code: 'VALIDATION_FAILED', message: fieldErrors[0]?.message ?? 'Check the highlighted fields.', fieldErrors });
    },
  }));
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();
  return app;
}

async function bootstrap() {
  const app = configureApp(await NestFactory.create(AppModule));
  await runMigrations(app.get<Database>(DB));
  await app.listen(env.SERVER_PORT, env.SERVER_HOST);
  new Logger('Bootstrap').log(`WorkTrace API listening on http://${env.SERVER_HOST}:${env.SERVER_PORT}/api/v1`);
}

// Started directly (node dist/main.js): run the server. Imported (tests, serverless entry): just export.
const entry = process.argv[1] ? resolve(process.argv[1]).replace(/\.js$/, '') : '';
const startedDirectly = entry !== '' && fileURLToPath(import.meta.url).replace(/\.js$/, '') === entry;
if (startedDirectly && process.env.NODE_ENV !== 'test') await bootstrap();
