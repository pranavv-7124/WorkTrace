import {
  type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus, Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';

/**
 * Turns every error into an RFC 7807 "problem details" response:
 *   { type, title, status, detail, code, fieldErrors?, traceId }
 * Unexpected errors are logged with a trace id; their internals never reach the client.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const traceId = randomUUID();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let detail = 'Something went wrong on our side. Use the trace id when reporting this.';
    let fieldErrors: { field: string; message: string }[] | undefined;
    const extra: Record<string, unknown> = {};

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      code = HttpStatus[status] ?? `HTTP_${status}`;
      if (typeof body === 'string') detail = body;
      else if (body && typeof body === 'object') {
        const b = body as Record<string, unknown>;
        if (typeof b.code === 'string') code = b.code;
        if (Array.isArray(b.fieldErrors)) fieldErrors = b.fieldErrors as typeof fieldErrors;
        // Safe, client-useful extras: which portals fit this account, the loop in a refused dependency.
        for (const k of ['portals', 'path'] as const) if (Array.isArray(b[k])) extra[k] = b[k];
        detail = typeof b.message === 'string' ? b.message : Array.isArray(b.message) ? b.message.join('; ') : exception.message;
      }
    } else {
      this.logger.error(`[${traceId}] ${req.method} ${req.url}`, exception instanceof Error ? exception.stack : String(exception));
    }

    res.status(status).type('application/problem+json').json({
      type: 'about:blank',
      title: HttpStatus[status] ? HttpStatus[status].replace(/_/g, ' ').toLowerCase() : 'error',
      status,
      detail,
      code,
      ...(fieldErrors ? { fieldErrors } : {}),
      ...extra,
      instance: req.url,
      traceId,
    });
  }
}
