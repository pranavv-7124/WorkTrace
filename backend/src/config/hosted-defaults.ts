/**
 * Defaults for serverless hosting on Vercel (process.env.VERCEL is set there): no lasting disk, no
 * always-running worker or listener, a daily cron instead of an in-process timer, and the public demo.
 * Anything set in the project's environment variables still wins. Has no effect anywhere else.
 */
export const HOSTED_DEFAULTS: Record<string, string> = {
  UPLOAD_STORE: 'none',
  LIVE_UPDATES: 'off',
  AI_TRIGGER: 'on',
  REMINDERS: 'off', // the daily cron runs them
  DEMO_PUBLIC: 'on',
  // Answers come from the verified data only; no model calls from the API on the free setup.
  ASSISTANT_COMPOSE: 'off',
  ASSISTANT_ROUTE: 'off',
  ASSISTANT_SEMANTIC: 'off',
};

export function applyHostedDefaults(e: NodeJS.ProcessEnv = process.env) {
  if (!e.VERCEL) return;
  for (const [k, v] of Object.entries(HOSTED_DEFAULTS)) if (e[k] === undefined || e[k] === '') e[k] = v;
  const site = e.VERCEL_PROJECT_PRODUCTION_URL;
  if (site) {
    e.APP_BASE_URL ||= `https://${site}`;
    e.CORS_ALLOWED_ORIGINS ||= `https://${site}`;
  }
}
