/**
 * Where the AI service answers. Locally: its port on this machine. On Vercel it is a function of the same
 * project, reached at /ai on the production address (preview addresses sit behind Vercel's login).
 */
export function aiServiceUrl() {
  const explicit = process.env.AI_SERVICE_URL;
  if (explicit) return explicit.replace(/\/$/, '');
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}/ai`;
  return `http://127.0.0.1:${process.env.AI_SERVICE_PORT ?? 8000}`;
}
