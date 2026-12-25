# Free demo on Vercel

WorkTrace can run as a free public demo on Vercel with a Neon PostgreSQL database. The laptop setup is unchanged: everything below only switches on when the code runs on Vercel.

## How it runs there

| Part | On the laptop | On Vercel |
|---|---|---|
| Web app | Vite dev server | Static files from `frontend/dist` |
| API | `node dist/main.js` | One function, `api/index.mjs` |
| AI service | Uvicorn with a background worker | One Python function, `api/ai.py`, at `/ai` |
| Meeting processing | Worker checks the queue every 2 seconds | The API calls `/ai/worker/run` as soon as a meeting is queued |
| Database | Local PostgreSQL | Neon (free tier, Singapore), connected through Vercel |
| Reminders | Timer inside the API | Vercel Cron, daily at 03:00 IST (`/api/v1/internal/cron`) |
| Live updates | Server-sent events | Off; pages refresh every minute |
| Uploaded files | Kept on disk | Only the extracted text is kept |
| Extraction | Ollama (local model) | Free rule-based extractor; Gemini if `GEMINI_API_KEY` is set |

The welcome page shows **Try the demo** (`DEMO_PUBLIC`, on by default on Vercel): visitors open a shared sample company as the admin, a manager or an employee, without an account. The same daily job rebuilds it from scratch.

Both the functions (`regions` in `vercel.json`) and the database run in Singapore, the closest region to India that both offer.

## Moving to a new database

Connect the old database to the project with the connection name `LEGACY` and the new one without a name, then redeploy. The build copies everything across if the new database is empty (`backend/src/copy-legacy.ts`); the old one is only read. Disconnect `LEGACY` afterwards.

## Secrets

- `DATABASE_URL` and `DATABASE_URL_UNPOOLED` come from the Neon integration.
- The sign-in key and the AI worker's database password are derived from the database password, so they don't have to be copied anywhere. Setting `JWT_SECRET` yourself overrides the derived key.
- `CRON_SECRET` is the only value to add by hand. Vercel Cron sends it to the daily job; without it the job is switched off.

The build runs `npm run db:migrate`. It creates the restricted `worktrace_ai` role and applies the migrations.

## Steps

1. Import `pranavv-7124/WorkTrace` into Vercel. Leave the framework preset as "Other"; `vercel.json` sets the build.
2. Under Storage, add a Neon Postgres database to the project.
3. Under Settings → Environment Variables, add `CRON_SECRET`: a long random string, at least 16 characters.
4. Deploy. Open the site and use **Try the demo**.

Optional: add `GEMINI_API_KEY` (from Google AI Studio, free tier) to use Gemini for extraction instead of the rules.
