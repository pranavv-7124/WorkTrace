import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { aiServiceUrl } from '../config/ai-service-url.js';
import { env } from '../config/env.js';
import { internalToken } from '../assistant/compose.js';

/**
 * Lets work continue after the response on serverless hosting (Vercel's waitUntil); elsewhere the promise
 * simply runs on in the long-lived process.
 */
export async function keepAlive(p: Promise<unknown>) {
  try {
    const { waitUntil } = await import('@vercel/functions');
    waitUntil(p);
  } catch { /* not on Vercel */ }
}

/**
 * Where no worker runs all the time (serverless hosting), asks the AI service to process waiting meetings
 * straight away. With AI_TRIGGER=off (the laptop setup) the always-running worker picks jobs up by itself.
 */
@Injectable()
export class WorkerTrigger {
  private readonly logger = new Logger('WorkerTrigger');
  private readonly base = aiServiceUrl();

  kick() {
    if (env.AI_TRIGGER !== 'on') return;
    const call = fetch(`${this.base}/worker/run`, { method: 'POST', headers: { 'X-Internal-Token': internalToken() }, signal: AbortSignal.timeout(60_000) })
      .then((r) => { if (!r.ok) this.logger.warn(`AI service answered ${r.status}`); })
      .catch((e) => this.logger.warn(`Could not reach the AI service: ${(e as Error).message}`));
    void keepAlive(call);
  }
}

@Global()
@Module({ providers: [WorkerTrigger], exports: [WorkerTrigger] })
export class WorkerTriggerModule {}
