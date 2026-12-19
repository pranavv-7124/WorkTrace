import { NestFactory } from '@nestjs/core';
import { ExpressAdapter, type NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AppModule } from './app.module.js';
import { configureApp } from './main.js';

/**
 * Entry point for serverless hosting (Vercel): the same app as main.ts, built once per instance and
 * handed each request. Migrations run in the build step (migrate.ts), not here.
 */
let ready: Promise<express.Express> | undefined;

async function build() {
  const server = express();
  server.set('trust proxy', 1); // the platform's proxy sets X-Forwarded-For; rate limits need the visitor's address
  const app = await NestFactory.create<NestExpressApplication>(AppModule, new ExpressAdapter(server), { logger: ['error', 'warn', 'log'] });
  configureApp(app);
  await app.init();
  return server;
}

/**
 * A platform rewrite can add the matched path as a `path` query parameter. The API rejects unknown
 * parameters, so remove it when it only repeats the request's own path.
 */
export function withoutRewriteParam(url: string) {
  const u = new URL(url, 'http://local');
  const p = u.searchParams.get('path');
  if (p !== null && u.pathname.endsWith(`/${p.replace(/^\/+/, '')}`)) {
    u.searchParams.delete('path');
    return u.pathname + (u.searchParams.size ? `?${u.searchParams}` : '');
  }
  return url;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.url) req.url = withoutRewriteParam(req.url);
  ready ??= build().catch((e) => { ready = undefined; throw e; });
  const server = await ready;
  server(req as express.Request, res as express.Response);
}
