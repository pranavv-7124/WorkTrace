# Running WorkTrace on Windows

Everything installs inside the project folder: a portable PostgreSQL, the database files, npm and pip caches, temporary files and uploads. Nothing is installed as a Windows service, and no system settings are changed. Put the project on a drive with space; these steps use `E:\Project\WorkTrace`.

## 1. What you need first

| Tool | Version | Check in a terminal |
|---|---|---|
| Node.js | 22 or newer | `node -v` |
| Python | 3.11 or newer (3.13 works) | `python --version` or `py -3 --version` |
| Ollama (for AI extraction) | any recent version | `ollama list` |

You also need about **2 GB free** on the drive, plus a 300 MB download the first time.

If Python is installed but not on PATH, setup also looks in `E:\pythoncc`. If yours is somewhere else, set its path for the window before running setup:

```powershell
$env:WT_PYTHON = "D:\Python313\python.exe"
```

For AI extraction, download the model once (about 2 GB, stored by Ollama itself):

```powershell
ollama pull qwen2.5:3b
```

Without Ollama the app still works. The AI service falls back to a rule-based extractor and says so in the sidebar.

## 2. Unzip

Extract `WorkTrace.zip` into `E:\Project`, so the files end up in `E:\Project\WorkTrace` (that folder holds `Setup.cmd`, `README.md`, `backend`, `frontend`...).

Windows marks downloaded files as untrusted. If double-clicking a `.cmd` file shows "Windows protected your PC", choose **More info → Run anyway**. Alternatively, before extracting, right-click the zip, choose **Properties**, tick **Unblock** and click **OK**.

## 3. One-time setup

Double-click **`Setup.cmd`**. It runs three steps and skips any that are already done:

1. Downloads PostgreSQL 17 binaries into `.tools\pgsql`.
2. Creates the database in `data\postgres` (on port 5432, or the next free port if another PostgreSQL already uses it; the port is saved in `.env`), with the `worktrace` and `worktrace_test` databases and separate roles for the API and the AI worker. It writes a `.env` file with freshly generated passwords and secrets. Keep `.env` private; it is never part of the zip or git.
3. Installs the web app and API packages (`npm ci`), builds the API, and creates the Python virtual environment for the AI service.

This takes 5 to 10 minutes the first time. When it finishes you'll see "Setup complete".

## 4. Start it

Double-click **`Start.cmd`**. It starts PostgreSQL, then opens three windows: **WorkTrace API**, **WorkTrace AI service** and **WorkTrace web**. About 15 seconds later your browser opens <http://localhost:5173>.

- Choose **Register your company** on the welcome page. You become the company's admin and land on the Admin dashboard.
- Invite people from **People → Invite people**. Without email set up, you get a one-time link to send them; they open it, choose a password, and from then on sign in through the **Manager** or **Employee** portal.
- To try every portal on one computer, open each invitation link in a private browser window.
- **Explore a demo workspace** (from the organization switcher) builds a filled-in sample company you can look around as admin.
- The sidebar's status box shows whether the API, database and AI service are reachable, and which AI provider is active.

To check that everything works together, run `scripts\verify-local.ps1` while it's running. It signs up a throwaway company, uploads a short meeting transcript, processes it with your AI provider and writes what it found to `logs\verify-local.txt`, ending with PASS or FAIL.

If another program already uses one of WorkTrace's ports (8080 for the API, 8000 for the AI service, 5173 for the web app), `Start.cmd` moves WorkTrace to the next free port, saves it in `.env` and opens the right address.

To stop, double-click **`Stop.cmd`**. It closes the three WorkTrace windows (only programs running from this folder) and shuts down the database.

## 5. Working in VS Code

Open the `E:\Project\WorkTrace` folder in VS Code. For a terminal that uses the project's tools, open a PowerShell terminal and run:

```powershell
. .\scripts\dev-env.ps1
```

This affects only that terminal. Useful commands from there:

| What | Where | Command |
|---|---|---|
| API in watch mode | `backend` | `npm run start:dev` |
| Web app | `frontend` | `npm run dev` |
| AI service | `ai-service` | `.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000` |
| API tests | `backend` | `npm test` and `npm run test:e2e` (needs the database running) |
| Web app tests | `frontend` | `npx vitest run` |
| AI service tests | `ai-service` | `.\.venv\Scripts\python.exe -m pytest -q` |
| Database on or off | project folder | `.\scripts\db.ps1 start`, `stop` or `status` |

If PowerShell says running scripts is disabled, use the `.cmd` files, or run a script once with `powershell -ExecutionPolicy Bypass -File .\scripts\<name>.ps1`. This doesn't change any Windows setting.

## 6. Choosing the AI provider

Edit `.env` in the project folder, then restart the AI service window.

| Setting | Meaning |
|---|---|
| `LLM_PROVIDER=ollama` | Default. Uses `OLLAMA_MODEL` (qwen2.5:3b) at `OLLAMA_BASE_URL`. `qwen2.5:7b` is the most accurate (it handles Hinglish and Hindi best) and `gemma3:4b` also labels owners and types better; both are slower. See `model-eval/COMPARISON.md`. |
| `LLM_PROVIDER=gemini` | Uses Google Gemini. Set `GEMINI_API_KEY` and `GEMINI_MODEL` (a current Flash model id). Meeting text is sent to Google. |
| `LLM_PROVIDER=none` | Rule-based extraction only. |

Whatever the provider, every item is checked against the transcript and waits for a person in the Review center.

### The AI assistant

The assistant works without any model: it answers from your data directly. With Ollama running, it also understands unusually worded questions (`ASSISTANT_ROUTE=on`) and searches transcripts by meaning (`ASSISTANT_SEMANTIC=on`, using `nomic-embed-text`; run `ollama pull nomic-embed-text` once). Rewording answers with the model (`ASSISTANT_COMPOSE=on`) is off by default because qwen2.5:3b dropped details in testing. It can also search what was said in meetings, and make changes (mark done, start, block, move a deadline, comment) after you press **Confirm** on the card it shows. To always show the plain verified answers, set `ASSISTANT_COMPOSE=off` in `.env`. Chat history is deleted after `ASSISTANT_RETENTION_DAYS` days without activity (90 by default).

## 7. Sending email (optional)

Add your mail server to `.env` and restart the API window. Invitations and password-reset links are then emailed instead of shown on screen.

```
SMTP_HOST=smtp.yourprovider.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-user
SMTP_PASSWORD=your-password
SMTP_FROM=WorkTrace <no-reply@yourcompany.com>
```

**Using a Gmail account.** Gmail needs an *App Password*, not your normal password. Turn on 2-Step Verification for the Google account, create an App Password (Google Account → Security → App passwords), and put the 16-character password in `.env` yourself. Never paste it into a chat or commit it.

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=you@gmail.com
SMTP_PASSWORD=the-16-character-app-password
SMTP_FROM=WorkTrace <you@gmail.com>
```

### Reminders and daily summaries

The API checks deadlines for everyone every 15 minutes, raises notifications (also for people who haven't opened the app), and emails them as each person chose on the **Notifications** page: a daily summary (the default), each update as it happens, or nothing. Without SMTP, notifications still appear in the app.

| Setting | Meaning |
|---|---|
| `REMINDERS=on` | `off` stops the background job. |
| `REMINDER_INTERVAL_MINUTES=15` | How often it runs. |
| `DIGEST_HOUR=8`, `APP_TIMEZONE=Asia/Kolkata` | When daily summaries go out. |
| `NOTIFICATION_RETENTION_DAYS=180` | Read notifications older than this are deleted. |

## 7a. The platform page (optional)

Put your own email in `.env` to get the **Platform** page: the health of this installation and its organizations (counts and names only), with suspend and restore. Several emails can be separated by commas. Sign out and in again afterwards.

```
PLATFORM_ADMIN_EMAILS=you@example.com
```

## 7b. Installing WorkTrace as an app

`Start.cmd` runs the development server, which can't be installed. To try the installable version on this PC:

```
cd frontend
npm run build
npm run preview
```

Open http://localhost:4173 in Chrome or Edge and choose **Install** in the address bar. On a phone, installing needs WorkTrace served over HTTPS, which comes with putting it online.

## 8. If something goes wrong

| Problem | What to do |
|---|---|
| "Port 5432 is already in use" | Another PostgreSQL is running. Stop it, or change `port` in `data\postgres\postgresql.conf` and `DB_PORT` in `.env` to the same new number. |
| Database won't start | Read `logs\postgres.log`. Usually the computer shut down while it was running; running `Start.cmd` again normally recovers. |
| "This account doesn't have … access" when signing in | You used another portal. The message links to the right one. |
| The web app says the server is unavailable | Look at the **WorkTrace API** window for an error. Check that `.env` exists and the database is running (`.\scripts\db.ps1 status`). |
| Sidebar says "Ollama isn't reachable" | Start Ollama, and check that `ollama list` shows `qwen2.5:3b`. Manual entry and the rule-based extractor still work meanwhile. |
| Notifications don't update live | A company proxy may buffer streaming responses. Everything still refreshes every minute; reload to see changes at once. |
| "This organization is suspended" | The platform owner suspended it. Nothing is deleted; ask them to restore it. |
| Setup stopped part-way | Fix the reported problem and run `Setup.cmd` again; finished steps are skipped. |
| Start completely fresh (deletes all data) | Run `Stop.cmd`, then delete `data\postgres` and `.env`, then run `Setup.cmd`. |

## What lives where

```
WorkTrace\
├─ Setup.cmd, Start.cmd, Stop.cmd
├─ .env                  generated by setup; secrets, never shared
├─ .tools\               portable PostgreSQL, npm/pip caches, temp files
├─ data\postgres\        database files
├─ data\uploads\         uploaded transcripts
├─ logs\                 PostgreSQL log
├─ backend\              NestJS API
├─ frontend\             React web app
├─ ai-service\           FastAPI extraction service and worker
├─ scripts\              setup and run scripts
└─ docs\                 technical plan, this guide, screenshots
```
