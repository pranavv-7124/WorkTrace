import { Global, Injectable, Logger, Module } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env.js';

export interface Mail { to: string; subject: string; text: string; html: string }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Plain, readable email layout with one call to action. */
export function layout(heading: string, paragraphs: string[], action: { label: string; url: string }, footer: string) {
  const text = [heading, '', ...paragraphs, '', `${action.label}: ${action.url}`, '', footer].join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f6f7f9;font-family:Segoe UI,Arial,sans-serif;color:#1c2333">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="520" cellpadding="0" cellspacing="0" style="background:#fff;border:1px solid #e4e7ec;border-radius:10px">
<tr><td style="padding:28px 32px">
<p style="margin:0 0 20px;font-weight:600;font-size:15px">WorkTrace</p>
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3">${esc(heading)}</h1>
${paragraphs.map((p) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.55;color:#3b4456">${esc(p)}</p>`).join('')}
<p style="margin:24px 0"><a href="${esc(action.url)}" style="background:#2563eb;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-size:14px;font-weight:600;display:inline-block">${esc(action.label)}</a></p>
<p style="margin:0;font-size:12px;color:#6b7385">${esc(footer)}</p>
</td></tr></table></td></tr></table></body></html>`;
  return { text, html };
}

/**
 * Sends email when SMTP is configured. Without it, `send` reports `false` so callers can fall back
 * to showing a one-time link to the person who triggered it (development and small self-hosted setups).
 */
@Injectable()
export class Mailer {
  private readonly logger = new Logger('Mail');
  private transport: Transporter | null = env.SMTP_HOST
    ? nodemailer.createTransport({ host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_SECURE, auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined })
    : null;

  get configured() { return !!this.transport; }

  /** For tests: route mail somewhere else (e.g. a JSON transport) and inspect it. */
  useTransport(t: Transporter | null) { this.transport = t; }

  async send(mail: Mail): Promise<boolean> {
    if (!this.transport) return false;
    // Reserved test domains (the demo's fictional people) can never receive mail; don't try.
    if (/\.(invalid|test|example|localhost)$/i.test(mail.to.trim())) return false;
    try {
      await this.transport.sendMail({ from: env.SMTP_FROM, ...mail });
      return true;
    } catch (e) {
      this.logger.error(`Could not send "${mail.subject}" to ${mail.to}: ${(e as Error).message}`);
      return false;
    }
  }
}

@Global()
@Module({ providers: [Mailer], exports: [Mailer] })
export class MailModule {}
