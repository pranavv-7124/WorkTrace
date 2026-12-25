<div align="center">

# WorkTrace

[![Tests](https://github.com/pranavv-7124/WorkTrace/actions/workflows/ci.yml/badge.svg)](https://github.com/pranavv-7124/WorkTrace/actions/workflows/ci.yml)

**Turn what was said in meetings into work someone is accountable for.**

WorkTrace reads meeting transcripts and notes and finds the commitments, decisions, deadlines, blockers and dependencies in them, each tied to the exact sentence it came from. A person reviews every suggestion before it becomes a tracked commitment. Nothing is assigned, dated or reported on without that confirmation.

React · TypeScript · NestJS · PostgreSQL · FastAPI · Ollama

**[Try the live demo](https://work-trace-pied.vercel.app)**: open a sample company as an admin, a manager or an employee. No account needed.

</div>

![Admin dashboard: people, departments, high-risk work and invitations](docs/screenshots/admin-dashboard.png)

## Three portals, one secure account system

Founders register their company and invite everyone else. Admins, managers and employees each sign in through their own portal and get a dashboard built for their job. The server decides what each person can see: admins see the company, managers see the departments and teams they run, and employees see their own work and their team's.

| | |
|---|---|
| ![Choose a portal](docs/screenshots/portals.png) | ![Invitation: the person sets their own password](docs/screenshots/invite-activation.png) |
| ![Manager dashboard](docs/screenshots/manager-dashboard.png) | ![Employee dashboard](docs/screenshots/employee-dashboard.png) |

## Ask about your work in plain language

A built-in assistant answers questions like "How many commitments are overdue?", "What is blocking my team?" or "How do I add evidence?". The server checks who is asking, fetches only the records that person may see, and calculates every number itself. A local model helps only where it measurably does better: it labels questions the rules don't recognise (including Hindi and Hinglish), and it finds transcript lines that match in meaning rather than wording. Every answer links to the commitments, projects and meetings it came from, and help answers follow the person's role.

It also searches what was said ("Who mentioned the database migration?"), linking each quote to its transcript line, and makes changes on request ("mark it done", "move the deadline to Friday"). A change is shown on a card and happens only when the person presses Confirm, through the same permission checks as the app.

| | |
|---|---|
| ![Assistant answering an admin with linked sources](docs/screenshots/assistant.png) | ![Floating assistant on the employee dashboard](docs/screenshots/assistant-widget.png) |
| ![Search across meeting transcripts with links to the exact line](docs/screenshots/assistant-search.png) | ![A change proposed in chat, waiting for confirmation](docs/screenshots/assistant-action.png) |

## From a transcript to a commitment

A meeting goes in as a TXT, PDF or DOCX file, a Teams, Zoom or Google Meet transcript (WebVTT, SRT or their Word and text exports), or as typed notes. Caption files are turned into one line per speaker, with sentences split across captions joined back together. The AI service reads it line by line and proposes items. It never invents an owner or a date: if a sentence doesn't name one, the item says so. "By Friday" is resolved against the meeting's own date and shown next to the words it came from.

![Meeting page with extracted commitments, each quoting its transcript line](docs/screenshots/meeting-transcript.png)

## Nothing counts until a person confirms it

The Review center is a keyboard-driven queue (J/K to move, C to confirm, R to reject). Each suggestion sits beside its highlighted transcript line. Reviewers confirm, edit, reject, merge duplicates or mark an item as ambiguous. Every action is recorded.

![Review center with the source line highlighted next to the suggestion](docs/screenshots/review-center.png)

## Every commitment keeps its evidence

A commitment shows where it was agreed, who owns it, what it waits for, what waits on it, and every change to its deadline or status. Risk labels come from fixed, readable rules ("the deadline passed 7 days ago and it isn't completed"), not an opaque score.

![Commitment page with the source quote, explainable risk, dependencies and activity](docs/screenshots/commitment-detail.png)

## See what a delay would affect

The dependency graph links commitments that wait on each other. WorkTrace suggests links it heard in meetings ("once the API is available") and refuses cycles. Select any card to see everything downstream of it.

![Dependency graph with risk-coloured cards](docs/screenshots/dependency-graph.png)

## Analytics and reports from real records only

Charts are counted from confirmed records. Rates stay hidden until there's enough history to mean something, and every chart has a table view. Weekly, project and overdue reports quote the words each line was confirmed from, and export to PDF or Markdown.

| | |
|---|---|
| ![Analytics](docs/screenshots/analytics.png) | ![Weekly report](docs/screenshots/reports.png) |
| ![Notifications](docs/screenshots/notifications.png) | ![Dark theme](docs/screenshots/overview-dark.png) |

## What's inside

- **Evidence-first extraction**: every item cites its line. Owner names are checked against what the speaker actually said, so "the CEO" never becomes a person.
- **Local AI**: runs on Ollama (Qwen2.5 3B) on the user's own machine, with optional Gemini. A rule-based extractor keeps working when no model is available.
- **Multi-tenant, role-based and scoped**: companies are isolated on every route. Inside a company, each request is limited to what the person's role and teams allow, so changing a URL or an ID never shows more. Managers can be given extra rights (company-wide access, inviting employees, managing structure), and an audit log records administrative actions.
- **Invitation-only accounts**: single-use, expiring links, emailed when SMTP is configured. People set their own passwords. Admins can deactivate and reactivate people without losing history.
- **Secure sessions**: Argon2id passwords, short-lived access tokens kept in memory, rotating refresh tokens in HttpOnly cookies with reuse detection, and rate limiting.
- **Least-privilege AI worker**: the Python service has its own database role and can read only the columns it needs.
- **AI assistant**: available in every portal as a full page and a floating panel. Read-only, scoped to the asker, with private chat history that expires after 90 days of inactivity.
- **Reminders that reach people**: a background job raises due-soon, overdue and blocked-work notifications for everyone, and emails a daily summary, each update, or nothing, as each person chooses.
- **Live updates**: bells, dashboards and lists refresh as work changes, without reloading. Signals carry no data; the browser refetches through the scoped API.
- **Project members**: people from other teams can be added to one project and see only that project.
- **Platform console**: the people running an installation see its health and organizations (counts only) and can suspend or restore one.
- **Installable**: a web app manifest and an offline page; every page is checked at phone width.
- **Notifications**: assignments, due dates, overdue work, blocked prerequisites, comments and meetings awaiting review, each switchable per organization.
- **Demo workspace**: one click builds a labelled sample organization through the real pipeline, with one meeting left to review.
- **Themes**: light and dark, four accent colours, a collapsible sidebar and a Ctrl+K command palette.

## Architecture

```
 Browser (React, Vite)
        │  /api/v1 (JWT)              /ai/health
        ▼                                 ▼
 NestJS API ──────── PostgreSQL ──────── FastAPI AI service ──── Ollama / Gemini
 auth, RBAC, review,   jobs queue          worker claims jobs     (or rule-based)
 commitments, graph,   (SKIP LOCKED)       verifies every quote,
 analytics, reports,   LISTEN/NOTIFY ──►   rephrases assistant
 assistant, reminders  live updates (SSE)  answers
```

Uploads are parsed in the API. Extraction jobs are queued in PostgreSQL and claimed by the AI worker, which writes suggestions back for review. Decisions behind the design are recorded as ADRs in [`docs/TECHNICAL_PLAN.md`](docs/TECHNICAL_PLAN.md).

## Quality

| Suite | Tests |
|---|---|
| API end-to-end (real PostgreSQL) | 139 |
| API unit | 108 |
| AI service (pytest) | 58 |
| Web app (Vitest, Testing Library) | 67 |

Every push runs all of them on GitHub Actions against a fresh PostgreSQL.

The local models were also measured on WorkTrace's own tasks with Ollama on a Windows PC ([`model-eval`](model-eval)):

| Task | qwen2.5:3b / nomic-embed-text | Rules / keyword search |
|---|---|---|
| Items found in 5 meetings (English, Hinglish, Hindi) | 18 of 21 | 6 of 21 |
| Unusually worded questions understood | 32 of 40 | 16 of 40 |
| Search queries finding the right line in the top 3 | 15 of 15 | 4 of 15 |
| Answer rewrites keeping every item and figure | 0 of 4 | (off by default) |

## Running it

On Windows, double-click `Setup.cmd` once, then `Start.cmd`. Everything, including a portable PostgreSQL, installs inside the project folder. The full guide is in [`docs/RUN_ON_WINDOWS.md`](docs/RUN_ON_WINDOWS.md). A free public demo can run on Vercel with Neon: see [`docs/DEPLOY_VERCEL.md`](docs/DEPLOY_VERCEL.md). Progress and decisions are tracked in [`DEVELOPMENT_STATUS.md`](DEVELOPMENT_STATUS.md).

## Team

- [Pranav Kalbhor](https://github.com/pranavv-7124)
- [Om Akolkar](https://github.com/omakolkar4)
