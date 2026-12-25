# WorkTrace — Development Status

_Last updated: 2026-12-25 IST_

## How we work
- Everything is built and tested in the cloud workspace. Screenshots are shared for feedback.
- Om downloads one zip when it's final, unzips it to `E:\Project\WorkTrace` and runs it from VS Code.
- Nothing is changed on the laptop until then.

## Phase 11 — Live demo ✅ (2026-12-19 to 2026-12-25)

Live at https://work-trace-pied.vercel.app with a public **Try the demo** (admin, manager, employee views), rebuilt nightly by Vercel Cron.

- **Hosting:** Vercel (static web app, API and AI service as functions) with Neon PostgreSQL, both in **Singapore** since 2026-12-25 (API calls ~110–150 ms from India, down from ~1 s from Washington). The move copied every row with `backend/src/copy-legacy.ts`; the old database stays connected as `LEGACY`, read only.
- **AI on the live site:** Gemini (`GEMINI_API_KEY`), confirmed by the health check without using quota; the rule-based extractor is the fallback.
- **Email on the live site:** Gmail SMTP settings in Vercel; `SMTP_PASSWORD` (a Gmail App Password) is added by the owner. Sample companies, including the public demo, never send email, and reserved test domains are skipped.
- **Fixes found on the live site:** the API is bundled into one module for Vercel's loader; the `path` parameter Vercel's rewrite added is ignored; the risk label refreshes after a status change.

### Windows install, checked end to end on Pranav's PC (2026-12-25)
`Setup.cmd` → `Start.cmd` → `scripts\verify-local.ps1`: PASS. A throwaway company was signed up, a Teams transcript uploaded and processed by Ollama qwen2.5:3b in 48 s (4 items, each quoted from its line). Issues found and fixed on the way:
- Another PostgreSQL held port 5432 (and 5433): setup now picks the next free port and saves it in `.env`.
- Another project held port 8080 on IPv4 while the API quietly bound IPv6: the API now listens on `127.0.0.1` locally (`SERVER_HOST`), and `Start.cmd` moves any busy WorkTrace port (API, AI service, web) to a free one, saved in `.env`; the web app's proxy reads it.
- `Stop.cmd` now closes WorkTrace's own windows (only processes running from the project folder) as well as the database.
- The local database is started without tying it to the window's output; the low-disk warning only shows when space is actually low.

## Phase 10 — Product completion before going live ✅ complete

Work is pushed to https://github.com/pranavv-7124/WorkTrace, one commit per part. Every push runs all test suites on GitHub Actions.

| # | Part | Status |
|---|---|---|
| 1 | Background reminders and email (daily summary, instant or off) | ✅ |
| 2 | Live updates without refresh | ✅ |
| 3 | Teams, Zoom and Google Meet transcript imports | ✅ |
| 4 | Assistant: search across meeting transcripts | ✅ |
| 5 | Assistant: changes after explicit confirmation | ✅ |
| 6 | Project member lists | ✅ |
| 7 | Platform owner console | ✅ |
| 8 | Installable app and phone layout | ✅ |
| 9 | Local model work on Pranav's PC: real Ollama test, question understanding, Hindi/Hinglish transcripts, semantic search | ✅ |

### Delivered (2026-12-19)
**1. Reminders and email.** `src/reminders/reminders.ts`: a job every 15 minutes (lease in `job_runs`) raises notifications for every active member within their own scope, emails them as each person chose (`member_email_settings`: DAILY default, INSTANT, OFF), and deletes expired assistant conversations and old read notifications. Email setting on the Notifications page. Deactivated people and suspended organizations are skipped. Migration 0009.

**2. Live updates.** `src/events/events.ts`: `GET /organizations/:orgId/events` (SSE). An interceptor publishes `{orgId, kind}` after every successful write; PostgreSQL LISTEN/NOTIFY fans out across processes; the AI worker signals finished extractions; reminders signal affected members. Web: `features/live/useLiveUpdates.ts` refreshes visible queries with backoff and token renewal.

**3. Transcript imports.** `src/documents/transcripts.ts`: WebVTT (Teams voice tags, Zoom name prefixes), SRT, Teams Word exports, Zoom text and Google Meet transcripts become one line per speaker turn; split captions are joined; pasted transcripts too. `documents.source_format` (migration 0010), shown as "From Teams" etc.

**4. Transcript search.** `transcript_lines` with a generated `tsvector` and GIN index, backfilled (migration 0011). The assistant recognises "What was said about…", "Who mentioned…", "Where did we discuss…", "Search the meetings for…"; results are scoped, quoted verbatim and linked to `/meetings/:id?doc=…&line=N`, which opens and scrolls to the line.

**5. Assistant actions.** `src/assistant/actions.ts` (parser and date reader) and `action-service.ts`: complete, start, block (reason required), move deadline (leads only, dates like "Friday", "24 Dec", "in 3 days"), comment. Proposal card with Confirm and Cancel; single use, 10-minute expiry, version check, normal service permissions, audit `assistant.action_confirmed`. Migration 0012.

**6. Project members.** `project_members` (migration 0013); scope includes projects a person was added to and makes those people visible to the project's team. `GET/PUT /projects/:id/members`; "Also on this project" panel.

**7. Platform console.** `src/platform/*`: `PLATFORM_ADMIN_EMAILS`; overview (usage, extraction, assistant, AI service, reminders, email), organizations with counts and admin contacts, suspend with a reason and restore (migration 0014). Suspended organizations are blocked at the org guard; members see a notice.

**8. Installable and phone layout.** Manifest, icons, service worker caching only the app's files (never API data) with an offline page; `vite preview` proxies the API. Every page checked at 375 px with an automated overflow check.

**CI.** `.github/workflows/ci.yml`: API build, unit and end-to-end tests and the AI service tests against PostgreSQL 16; web tests and production build.

**9. Local model work (run on Pranav's PC: Windows 11, Ollama 0.40, qwen2.5:3b, nomic-embed-text).** `model-eval/` scores the models on WorkTrace's own tasks using the AI service's real code.
- First run found a real bug: the model copied each line's framing ("L2 | [00:00:31] Om: …", sometimes with the wrong timestamp) into its quotes, so *every* extracted item failed verification and was dropped. `clean_evidence` now removes only that framing; the words must still match exactly. Items found: 0/21 → **18/21** (rules 6/21); Hinglish and Hindi **9/11** (rules 0/11).
- Question routing: model **32/40** vs rules 16/40 on unusual phrasings. Built as a fallback for questions the rules don't recognise (`POST /assistant/route`, labels from a fixed list only; `ASSISTANT_ROUTE`).
- Meaning-based search: **15/15** vs keyword 4/15. Built: the AI worker embeds transcript lines in the background (column-level grants, migration 0015); the assistant adds "close in meaning" lines within the same scope (`ASSISTANT_SEMANTIC`, floor 0.5).
- Rewording: the test showed HTML output, dropped items, and an injected "50" passing because numbers in the question counted as facts. Validation now rejects HTML, dropped links or highlighted figures, and ignores the question as a source; under these rules qwen2.5:3b passed **0/4**, so `ASSISTANT_COMPOSE` is now off by default.

### Tests (2026-12-19)
| Suite | Result |
|---|---|
| API end-to-end (real PostgreSQL) | 139/139 |
| API unit | 108/108 |
| AI service | 58/58 |
| Web | 67/67 |
| Browser checks | Live bell update across two sessions; Teams VTT import; transcript search and line link; confirming a change in chat; platform console; offline page; 17 pages at phone width |

### Known limitations
- Email was tested with a captured test mailbox, not a real SMTP server. Gmail needs an App Password in `.env`.
- Daily summaries use one time zone per installation (`APP_TIMEZONE`).
- Transcript formats were tested with representative samples of each format; real exports from each tool should be tried, especially Teams and Meet Word files, whose layout varies.
- Search is keyword search with English stemming, not semantic; Hindi isn't stemmed.
- Restricted managers can add only people they can already see to a project; admins add anyone.
- Removing someone from `PLATFORM_ADMIN_EMAILS` takes effect at their next token refresh (up to 15 minutes).
- Installing needs the production build (`npm run build`, `npm run preview`); on phones it needs HTTPS, which comes with going live. There is no offline data, by design.

**Model comparison** (`model-eval/COMPARISON.md`): gemma3:4b and qwen2.5-coder:7b find the same 18/21 items as qwen2.5:3b but label them better (owners 13 and 10 vs 9; types 15 and 17 vs 10) at 3–4× the time. Rewording stays off: passing rewrites were near-copies, and a real rewrite changed "promised" into "completed". Added 2026-12-25: `qwen2.5:7b` is the most accurate (11/11 Hinglish/Hindi, owners 15/21) but was much the slowest on this PC; default stays `qwen2.5:3b`.

### Remaining work
- Going live: hosting, HTTPS, Gemini online, demo login, nightly reset.

## Phase 9 — Role-aware AI assistant ✅ complete

### Delivered (2026-12-11)
**How an answer is made**
1. `POST /organizations/:orgId/assistant/ask` (server-sent events). The org guard checks membership and active status, and computes role, portal, permissions and scope from the database. The request body carries only the message and an optional conversation id; nothing in it or in the question can change role or organization.
2. The conversation must belong to the asker (same member, same organization), otherwise it is treated as missing.
3. A rule-based parser picks the intent: counts, lists, overdue, due (today, tomorrow, this week, upcoming), blockers, needs-attention, a named project, person or commitment, projects behind schedule, decisions, latest meeting, departments, teams, team progress, notifications, app help, greeting. Short follow-ups ("and tomorrow?") reuse the previous question's intent.
4. Read-only tools query PostgreSQL through the same scope helpers as the rest of the API. Counts and percentages are computed in SQL/TypeScript. Names that don't match anything the person can see get one reply, whether the thing doesn't exist or is out of scope, so the assistant can't be used to probe other teams. Several matches produce a clarifying question.
5. Role checks: department and team comparisons are management views; employees are told so and offered their own work instead. Help answers follow role and permissions (e.g. a manager without *Invite employees* is told to ask an admin).
6. For data answers with records, the verified answer and the same records go to the AI service (`/assistant/compose`, internal token). The model may only rephrase. A rewrite with a new number, an unknown in-app link, any outside link or over 4,000 characters is rejected and the verified answer is shown with a note. If the model is off or unreachable, the verified answer is shown with a note. The app never depends on the model.
7. The answer streams to the browser, is stored with its references, intent and writer, and an audit entry (`assistant.query`) records intent, record count, writer and portal, never the question text or the data.

**Chat history:** per member and organization, with list, open, delete one and clear all. Conversations with no activity for `ASSISTANT_RETENTION_DAYS` (90) are deleted when the list is next loaded. 30 questions per minute per user.

**Interface:** *AI Assistant* in the navigation of all three portals; a full page with history (a drawer on phones), new conversation and clear all; a floating panel on every other page with a link to the full page. Role-based welcome text (as specified) and suggested questions that only include what the role may ask. Message bubbles, live stage indicator ("Checking your access", "Finding matching records"…), streaming text, a small safe markdown renderer (bold, lists, in-app links only; no HTML), source chips, copy, error with *Try again*, Enter to send and Shift+Enter for a new line.

**Changed / new files**
- API: `src/assistant/{assistant,intents,tools,knowledge,compose}.ts`, `src/assistant/assistant.spec.ts`, `src/database/schema/assistant.ts` (+ `index.ts`), `drizzle/0008_assistant.sql`, `src/app.module.ts`, `test/assistant.e2e-spec.ts`, `test/helpers.ts`.
- AI service: `app/api/assistant.py`, `app/config.py` (`JWT_SECRET`), `app/main.py`, `tests/test_assistant_api.py`.
- Web: `src/features/assistant/{api.ts,useChat.ts,Chat.tsx,Markdown.tsx,AssistantPage.tsx,AssistantWidget.tsx,assistant.test.tsx}`, `src/app/{nav.ts,router.tsx,AppShell.tsx}`.
- Docs: `README.md`, `docs/TECHNICAL_PLAN.md` (ADR-016), `docs/RUN_ON_WINDOWS.md`, `.env.example` (`ASSISTANT_*`), `docs/screenshots/assistant*.png`.

**Tests (run in the cloud, 2026-12-11)**
| Suite | Result |
|---|---|
| API end-to-end | 99/99 (20 new: each role, scope by name, cross-team risk wording, help per role, clarification, five prompt-injection and cross-organization attempts, model rewrite accepted, hallucinated number and outside link rejected, model down, empty organization, unknown question, input validation, welcome and suggestions per role, 50-message conversation with follow-up, history isolation against teammates, managers and admins, delete, clear, retention, audit content) |
| API unit | 49/49 (31 new: intent parsing, rewrite validation, help topics and role wording) |
| AI service | 47/47 (5 new: token required, prompt layout, redaction, no-model 503) |
| Web | 55/55 (9 new: welcome and suggestions per role, streaming and links, follow-up keeps the conversation, Shift+Enter, error and retry, history open/delete/clear, floating panel, markdown safety) |
| Browser check | Admin, manager and employee on the seeded Acme data, full page and floating panel, plus a phone-sized screen. |

### Known limitations (assistant)
- Questions are understood by rules, in English. Unusual phrasings get a clarifying reply or suggestions instead of an answer; a model is not used to interpret questions.
- The model rewrite was tested against a stand-in AI service and the Python endpoint's own tests. Ollama isn't available in the cloud, so a real model's phrasing still needs checking on the laptop.
- Answers stream after they are checked, so text appears in quick chunks rather than word by word from the model.
- Meeting questions use confirmed items and meeting details, not a search of full transcript text or uploaded documents.
- Read-only: no actions yet. The response has an empty `proposedActions` list reserved for future actions that will need explicit confirmation and the normal permission-checked endpoints.
- Old conversations are removed when the history is loaded, not by a scheduled job.

### Exact next action
- Replace the project files on the laptop with the new zip (keep `.env` and `data\`), run `Setup.cmd`, then `Start.cmd`. The API applies migration 0008 on start.
- Open *AI Assistant* in each portal and ask the suggested questions. With Ollama running, answers will show "Written by the AI model from verified records".

## Phase 8 — Role-based portals, dashboards and scoped access ✅ complete

### Delivered (2026-12-11)
**Sign-in and accounts**
- Welcome page with three portals (Admin, Manager, Employee). Each has its own login page with email, show/hide password, forgot password, validation and server errors.
- The server checks that the account fits the portal after verifying the password. A mismatch names the right portal, with a link to it.
- Public registration is now **Register your company**: it creates the founder and the workspace in one transaction, with the founder as organization admin. There is no public sign-up for managers or employees.
- **Invitations** carry name, email, role, job title, department, team and (admin only) manager permissions.
  - The link is single-use, hashed and expires in 7 days.
  - It's emailed when SMTP is configured. Otherwise the inviter sees it once to share.
  - Status is tracked: pending, accepted, expired, revoked. A new link can be issued, and pending ones revoked. Duplicates and deactivated members are refused with a clear message.
- **Activation:** the invited person sets their own password on the invite page and is signed in, already placed in their team or department. People who already have an account (e.g. at another company) sign in and accept.
- **Password change:** needs the current password, keeps this session and ends the others. Password reset is emailed when SMTP is configured.
- **Deactivation and reactivation** per company: access is blocked on the next request. Sessions end if the person has no other active company, and history is kept. The last active admin is protected, and self-deactivation is refused.
- The platform super admin stays a separate user flag with no organization access by itself.

**Roles, permissions and scope** (ADR-014, ADR-015)
- Roles: ORG_ADMIN, MANAGER, TEAM_LEAD, EMPLOYEE, VIEWER.
- Admin-grantable manager permissions:
  - Company-wide access (co-founders).
  - Invite employees: only employees and viewers, only into the manager's own teams.
  - Manage departments and teams.
- Department managers (new `department_managers` table, assigned by admins) and project → team links (`projects.team_id`).
- Every list, detail, dashboard, chart, report, notification and graph is filtered by the caller's scope on the server. Out-of-scope records answer 404.
- Analytics, reports, the dependency graph and the review center now require team lead or above. Employees can read team work but only change their own. Employees don't see other people's emails.
- Migration `0007_roles_and_scope` keeps existing managers' view unchanged by granting them company-wide access. Existing employees now see their teams' work only.

**Dashboards** (`GET /organizations/:id/dashboard`, one payload per role, all from records)
- **Admin:** people by role, pending invitations, open, overdue and completed work, high-risk work with reasons, next 7 days, departments with managers and their workload, company throughput, decisions, pending invitations, recent admin activity.
- **Manager:** team members, team commitments, overdue, blocked, items to review, overdue and upcoming lists, a per-person progress table, blockers and dependency risk, team progress updates, team throughput.
- **Employee:** my open, not started, overdue, blocked (including waiting on others), completed in 30 days, my work list, overdue, blockers, next 14 days, recent notifications, my projects and teams.

**Frontend**
- Navigation per portal, with a portal label in the sidebar.
- People page: members with roles, teams, permissions and last sign-in; invitations; invite, edit, deactivate and remove dialogs.
- Department managers dialog. Team field on projects. Account tab with password change. Clear "not part of your portal" page for role-restricted addresses.
- Commitment page shows status and evidence actions only to the owner and leads.

**Fixed along the way**
- Department team and project counts in Settings were always 0: an unqualified `"id"` in a subquery resolved to the inner table.
- "My work" on the employee dashboard left out blocked commitments.

**Tests** (all passing, 2026-12-11)

| Suite | Result | What's new |
|---|---|---|
| Backend e2e | **79/79** | 15 in `portals.e2e-spec.ts`, see below |
| Backend unit | 18/18 | |
| AI service | 42/42 | |
| Frontend | **46/46** | portals, invitation activation, role navigation, three dashboards, People invite flows |
| Frontend build | passes | |

The new backend tests cover:
- each portal admitting only its roles;
- no public employee sign-up;
- the super admin flag granting no organization access;
- the admin dashboard;
- manager scope across departments, teams, people, projects, commitments, analytics and reports;
- cross-team risk without leaking titles;
- manager assignment and project placement limits;
- manager invites only with permission and only into their teams;
- co-founder access;
- the employee dashboard;
- employee updates (status, blocker, comment, evidence);
- employees unable to change teammates' work or reach other teams, private details or manager tools;
- no widening scope through query parameters;
- cross-company 404s.

Invitation lifecycle, email delivery (JSON transport), deactivation, password change and audit entries are covered in the auth and organizations specs.

**Browser check (cloud):**
- Seeded a company through the public API: register → departments and teams → invitations → activations → a meeting processed by the AI worker → reviewed by the manager.
- Then signed in through each portal: admin dashboard, people, invitations, invite dialog, structure; a wrong-portal sign-in redirected to the right one; employee dashboard and commitment page; the "not part of your portal" page; manager dashboard, team and graph; invite activation; mobile layout; account settings.

### Known limitations
- Email needs an SMTP server in `.env`. It was tested here with a JSON transport, not a real mail server.
- Scope is per request; there is no per-project membership list beyond teams and departments yet.
- The platform super admin has no admin console of its own yet.
- A person belongs to one set of teams per company. Someone who is a manager in one company and an employee in another switches company in the organization switcher; the navigation follows the role in the open company.

### Phase 7 delivered (2026-12-11)
**Notifications (in-app)**
- Six kinds: assigned to you, due within two days, overdue, a prerequisite you wait on is blocked (with the reason), comments from others, meetings waiting for review (team lead and above).
- Derived from records that already exist (assignments, deadlines, status history, comments, finished extractions) with a per-member de-duplication key. Nothing is missed, and nothing fires twice. People are never notified about their own actions. See ADR-012.
- Header bell with unread count and the latest six; a Notifications page grouped by day with All/Unread; mark one or all as read; opening one goes to the commitment or meeting.
- Per-organization switches for each kind. Turning one off stops new ones; past ones stay.
- Migration `0006_notifications`. Every route sits behind the org guard. A route audit found no org-scoped endpoint without it.

**Analytics** (`/analytics`)
- Range 30/90/180 days and a project filter. Stat tiles: open (and without a deadline), overdue now (and blocked), completed in range, finished by the deadline, average days to complete.
- Charts: confirmed vs completed by week, open work by status, and what reviewers did with AI suggestions. Each chart has a Chart/Table switch carrying the same numbers. Hover tooltips.
- Workload by owner and project tables, labelled as counts for balancing work, not scores.
- No invented numbers: rates are hidden below 3 samples, with the sample size shown. An empty organization says there's nothing to measure yet.
- Charts are hand-built SVG to the data-viz spec (2px gaps, 4px rounded data ends, ≤24px columns, one axis). The series palette is validated for colour-vision deficiency against both theme surfaces. See ADR-013.

**Reports** (`/reports`)
- Weekly summary (custom date range), project report and overdue (grouped by owner, with how many commitments wait on each).
- Assembled from records, not written by a model. Every line links to its commitment, and carries the exact confirmed quote with speaker, meeting, file and line. Hand-added work is labelled as such.
- Print / save as PDF (print stylesheet shows only the report), Markdown download and copy.

**Demo improvements**: the demo's records are dated across its ten-day story, so analytics and reports read like a real fortnight.

**Tests**: backend e2e 61/61 (adds notifications ×6, analytics ×2, reports ×3), backend unit 18/18, AI service 42/42, frontend 32/32 (adds notifications ×3, analytics ×4, reports ×2), frontend build passes.

### Demo workspace delivered (2026-12-11)
- "Explore a demo workspace" on onboarding and in the organization switcher builds **Northwind Labs (demo)** in about 2 seconds: one corporate product team and one university lab, two projects, and three meeting transcripts.
- The transcripts go through the real pipeline: AI worker (rule-based provider, so no model is needed), verification against quotes, then review. The two earlier meetings are reviewed as the fictional team leads. The latest check-in is left in the Review center for the visitor (6 items).
- Statuses, comments, accepted dependency suggestions, an explicit dependency and decision links are added, so Overview, risk and the graph show real, explainable results (3 overdue → high risk, 2 downstream → medium risk).
- The demo people are `DISABLED` accounts on the reserved `demo.invalid` domain and can never sign in. A banner marks the workspace; admins can delete it (and its demo people) after confirming. Real organizations can't be deleted through this endpoint.
- If the AI service isn't running, the build is rolled back and the visitor sees why.
- Rule extractor fix found while building it: dropping "next week" from "book the slots for next week" no longer leaves a dangling "for".
- Tests: backend e2e 50/50 (worker-down rollback, non-demo delete refused, demo accounts can't sign in), frontend 23/23 (build from onboarding → banner, error reason, delete confirmation), AI service 42/42.

### Phase 6 delivered (2026-12-11)
**Backend** (migration `0005`): `commitment_dependencies` (DEPENDS_ON / RELATED_TO, no self-links, unique) and `decision_commitments`.
- Graph logic in `backend/src/graph/graph.ts`, kept free of database code:
  - Cycle detection returns the loop so it can be explained ("A → B → C → A").
  - Upstream/downstream reach includes the distance and the path.
  - A layered layout puts prerequisites on the left.
- **Risk rules** (`graph/risk.ts`), deterministic, with each indicator carrying a reason, related ids and a next step:
  - Overdue (high) and blocked (high).
  - No owner (medium) and deadline moved 2+ times (medium).
  - Waiting on delayed work, direct or transitive (medium, worded as "may be affected; it isn't necessarily late").
  - Conflicting deadlines with a prerequisite (medium) and due within 3 days with no update for 3+ days (medium).
  - Unknown when there's no deadline. Completed or cancelled work is low.
- **Suggestions** (`graph/suggest.ts`): a conditional commitment's "once the API is available" is matched by word overlap to a commitment in the same project ("…authentication API"). They're shown with the phrase and stored only when a person accepts.
- **Endpoints**:
  - `GET /graph` (nodes with layer + risk, edges, suggestions)
  - `POST/DELETE /dependencies` (loops refused with the loop named; duplicates refused)
  - `GET /commitments/:id/links` (risk, upstream, downstream impact, related, decisions, suggestions)
  - `GET /risks`
  - decision ↔ commitment links and `GET /decisions-progress`

**Frontend**
- **Dependencies page**: interactive React Flow graph (cards with risk colour bar, owner, deadline, status; arrows from prerequisite to dependent). Clicking a card highlights its downstream impact in amber and its prerequisites in blue, and the side panel lists both with the risk reasons.
  - Suggestion strip with Add / Dismiss, add-dependency dialog (loops explained in the error), project and open/all filters, legend.
- **Commitment page**: Risk card (reasons, next step, disclaimer) and Dependencies card (waits for / needed by with distance, remove, suggestions, linked decisions).
- **Decisions page**: linked commitments, a progress bar ("1 of 2 linked commitments done") and "No commitments carry out this decision yet".
- **Overview**: "Needs attention" list from the risk rules.

## Phase 5 — Review center & commitment management ✅

### Phase 5 delivered (2026-12-11)
**Backend** (migration `0004`): `commitments`, `commitment_status_history`, `commitment_changes`, `commitment_comments`, `commitment_evidence`, `decisions`, `review_actions`; `extracted_items` gains review fields.
- **Review** (team lead and above): queue with counts per status; item detail showing the evidence with ±3 lines of context plus review history.
  - **Confirm** (with edits): commitment types → commitment (an owner is required) with history, source quote and the reviewer's changes recorded; DECISION → decision record; BLOCKER/DEPENDENCY → acknowledged.
  - **Reject** (optional reason), **Ambiguous** (note required), **Merge duplicates** (same meeting only), **Reopen** (not for confirmed items).
  - Row-locking (`SELECT … FOR UPDATE`) prevents double confirmation.
- **Commitments**
  - List (mine/all, status, due overdue/this week, project, search), summary counts, manual create (employees can only create commitments they own), detail.
  - Edit with optimistic version check. Owner and deadline changes are team-lead only, logged in `commitment_changes`, and deadline moves are counted (input for the risk rules).
  - Status state machine: blocking/cancelling needs a reason, reopening needs a reason; owner or team lead only.
  - Comments; evidence links (http/https only) and notes.
- **Decisions**: list, detail, implementation status (manager and above).

**Frontend**
- **Review center**: two-pane queue grouped by meeting, evidence-in-context panel with the quote highlighted, prefilled form (owner matched by exact name, deadline from the computed date with the original phrase shown), and keyboard review (J/K, C, R, A, M, E) that auto-advances to the next item. Status tabs, type/project filters, per-meeting view, and a pending badge in the sidebar.
- **My commitments**: Mine/Everyone, count tiles that act as filters, table with urgency-coloured deadlines, new-commitment dialog.
- **Commitment page**: where it was agreed (quote + meeting + line), activity timeline (status moves, field changes, comments), status actions, team-lead details panel, supporting evidence.
- **Decisions page** with evidence quotes and implementation status.
- **Overview** shows your next deadlines and org counts from real data once commitments exist; the meeting page has a "Review these" button.

## Phase 4 — AI processing ✅

### Phase 4 delivered (2026-12-11)
**Pipeline**: Process button → API queues a job in `ai_processing_jobs` → Python worker claims it (`FOR UPDATE SKIP LOCKED`, crash recovery after 10 min, 2 attempts) → transcript split into speaker lines and ~5,000-character chunks (a turn is never split) → extractor → **verification in code** → `extracted_items` (status PENDING) → meeting marked Processed.

- **Extractors**
  - Ollama (`qwen2.5:3b`, JSON-schema-constrained output, temperature 0) as the default on the laptop.
  - Gemini, optional and off by default: only text chunks are sent, with emails and phone numbers redacted, and the health check never spends API quota.
  - Rule-based extractor: used when no model is reachable, when "no AI" is chosen, and in tests. A fallback is always reported in the UI.
- **Types found**: commitment, conditional commitment, possible commitment, decision, blocker, dependency.
- **Verification (`ai-service/app/extraction/verify.py`)**
  - The quote must exist in the transcript or the item is dropped; the count is shown to the user.
  - An owner is kept only if the speaker said "I…", the name appears in the quote, or it matches a participant. Titles like "The CEO" are not names.
  - Ambiguous first names are not linked to members.
  - A deadline phrase must be in the quote, and the date is computed in code (`dates.py`) with a confidence level.
  - Duplicates are merged within and across documents.
- **Prompt safety**: the transcript is wrapped in tags and treated as data. The model has no tools, and its output is validated against a Pydantic schema with one repair retry.
- **Least privilege**: the worker connects as `worktrace_ai`. It can read meetings, documents and participants, plus only id/name columns of users and members (never emails or password hashes), and it writes only jobs and extracted items.
- **UI**
  - Process / Process again / "no AI" option, with live progress (polling) and a result summary including the provider used and any fallback note.
  - "What WorkTrace found" cards with type, confidence, owner (linked or name-only, or "No owner stated"), the deadline phrase → computed date (flagged if uncertain), condition, waiting on, and the evidence quote.
  - Clicking a quote jumps to and highlights its line in the transcript. Items can be filtered by type.

**Bugs found by tests and fixed**: an invented owner "The CEO" passed because "the" was in the quote (owners now need real name words); duplicate items from a TXT and its PDF export (now merged across documents); results were ordered by internal id instead of transcript order.

**Not yet verified**: the Ollama path against the real qwen2.5:3b model. It needs the laptop, because the cloud has no Ollama. It is covered by tests with a fake model (valid output, schema repair, fabricated evidence dropped, unsupported owner cleared). No accuracy numbers are claimed until the Phase 9 evaluation.

## Phase 3 — Structure, projects, meetings & uploads ✅

### Phase 3 delivered (2026-12-11)
**Backend**
- Migration `0002`: departments, teams, team_members, projects (soft delete), meetings (soft delete), meeting_participants, documents.
- Endpoints under `/organizations/:orgId/`: departments, teams (+ member list), projects (search and filters by status/department), meetings (filter by project, search), participants, document upload (multipart, 10 MB), typed notes, document text, delete.
- Text extraction for TXT (UTF-8/UTF-16/Windows-1252), PDF (`unpdf`) and DOCX (`mammoth`). Type is detected from file content, so a renamed .exe is refused. Duplicate files are refused per meeting. Files are stored under random names; the original name is kept only as data.
- Speaker detection ("Om: …", "[00:12:03] Saniya: …") suggests participants that aren't listed yet.
- Every id in a request is checked against the caller's organization (`assertInOrg`). Role rules: viewers read; team leads create meetings and upload; managers manage projects, departments and teams.

**Frontend**
- Projects: filterable cards, create/edit dialog, project page with its meetings, soft delete.
- Meetings: list grouped by month, new-meeting dialog with a participant picker (links names to members), meeting page with drag-and-drop upload and progress bar, typed notes, document tabs, and a line-numbered transcript viewer (speakers bold, spoken words in the evidence serif).
- Settings → Departments & teams.
- Overview getting-started steps now track projects and transcripts.

**Fixed during browser testing**
- `/auth/me` was under the 10-per-minute login rate limit, so a few quick reloads signed people out. It's now exempt. The web app also no longer signs out on 429/5xx; it shows a "can't reach WorkTrace" screen with a retry button.

## Phase 2 — Authentication & organizations ✅

### Phase 2 delivered (2026-12-11)
**Backend (NestJS)**
- Tables (migration `0001`): users, organizations, organization_members, invitations, refresh_tokens, password_reset_tokens, audit_logs.
- Auth: register, login, refresh, logout, me, forgot/reset password. Argon2id hashing. 15-minute JWT access token kept in memory. 14-day refresh token in an HttpOnly, SameSite=Strict cookie, rotated on every use, with reuse detection that revokes the whole session family. Login timing and messages are the same for unknown emails.
- Organizations: create (creator becomes admin, unique slug), list mine, view, update; members list, change role, remove; the last admin is protected.
- Invitations: one-time link (stored as a hash), 7-day expiry, must be accepted by the invited email, revocable. Email delivery is a later phase, so the admin copies the link.
- Roles enforced on the server (`ORG_ADMIN > MANAGER > TEAM_LEAD > EMPLOYEE > VIEWER`) by a global guard. Non-members get 404 so they can't discover other organizations.
- Rate limiting on auth routes. Audit log for registration, password reset, org changes, role changes, removals and invitations.

**Frontend**
- Sign in, create account (live password checklist), forgot/reset password, invitation landing page.
- Session restored from the cookie on reload; protected routes redirect to sign-in and return you afterwards.
- Onboarding to create an organization; switch or create organizations from the top bar; account menu with sign-out.
- Settings: Organization (admins edit), Members (invite, copy link, change role, remove, revoke invites), Your profile, Appearance.
- Overview greets the user and ticks off completed getting-started steps.

## Phase 1 — Foundation ✅

### Stack (as built)
| Part | Technology | Folder |
|---|---|---|
| Web app | React 19, TypeScript, Vite 8, Tailwind 4, React Router, TanStack Query | `frontend/` |
| API | NestJS 12 (TypeScript), Drizzle ORM, PostgreSQL, Zod config validation, Helmet | `backend/` |
| AI service | Python 3.13, FastAPI, Pydantic, httpx (Ollama / Gemini / none) | `ai-service/` |
| Database | PostgreSQL (16 in cloud tests, 17.12 portable on the laptop) | `data/postgres` (local) |

### Implemented in Phase 1
- App shell: sidebar with all 10 sections, top bar, mobile menu, empty states that say what each page will do and which phase delivers it.
- Overview page: worked example of a sentence traced to a commitment (clearly labelled "Example"), plus a getting-started sequence.
- Live service status panel: real health checks for API, database and AI service, polled every 15 s.
- API: `/api/v1` prefix, `GET /api/v1/health` (checks the database), RFC 7807 error responses with trace ids, security headers, strict request validation, CORS from `.env`.
- Config: one shared `.env` at the project root, validated at startup with readable errors.
- Database migrations: Drizzle SQL migrations applied automatically at startup (`backend/drizzle/0000_baseline.sql`).
- AI service: `GET /health` reports whether the language model is usable; it never spends paid API quota on health checks.
- Windows scripts: `install.ps1`, `start-dev.ps1`, `setup-tools.ps1` (portable PostgreSQL), `db-init.ps1`, `db.ps1`, `dev-env.ps1`.

### Phase 1.1 — interactive UI and themes (Om's request, 2026-12-11)
- Themes: Light, Dark, Match system, with 4 accent colours (Signal blue, Teal, Violet, Graphite). Applied before first paint, so there's no flash, and saved in the browser.
- Appearance section in Settings with live theme previews, plus a quick theme menu in the top bar.
- Command menu (Ctrl+K / Cmd+K): jump to any page, switch theme or accent, collapse the sidebar. Keyboard driven.
- Collapsible sidebar (icon-only mode with tooltips), remembered between visits.
- Interactive example on Overview: hovering or focusing a field highlights the exact words it came from, and the other way round. A one-time guided walkthrough plays on first view and is skipped for reduced motion.

### Tests (all run in the cloud on 2026-12-11)
| Suite | Command | Result |
|---|---|---|
| Frontend unit | `cd frontend; npm test` | 20 / 20 passed (adds Review center: evidence in context, owner required, keyboard reject/confirm payload) |
| Frontend build | `cd frontend; npm run build` | passed |
| Backend unit | `cd backend; npm test` | 18 / 18 passed (adds cycle detection, impact paths, layering, every risk rule, suggestions) |
| Backend e2e (real PostgreSQL) | `cd backend; npm run test:e2e` | 47 / 47 passed (adds loop refusal with named loop, impact paths, graph layers, risk list clearing when upstream completes, suggestion → accept, decision progress, roles, isolation) |
| AI service | `cd ai-service; .venv\Scripts\python -m pytest` | 41 / 41 passed (dates, rules on brief cases, verification, LLM schema/repair, prompt-injection wording, redaction, worker end-to-end against PostgreSQL, worker role cannot read secrets) |
| Manual (browser) | … → Process → Review these → keyboard-confirm, merge a duplicate, assign an owner the AI couldn't, confirm a decision, acknowledge a blocker, mark one ambiguous → commitment: start work, comment, attach PR link, block with reason → Overview deadlines → teammate sees her commitment | passed |

### Decisions
- ADR-008 approved: portable PostgreSQL inside the project (no Windows service).
- ADR-009 approved: NestJS replaces Spring Boot (Maven Central unreachable from the cloud).
- ADR-002 approved (2026-12-11): no Docker for local development.
- ADR-004 approved (2026-12-11): Redis deferred; jobs are queued in PostgreSQL.

### Known issues / notes
- `backend/.npmrc` sets `legacy-peer-deps=true` (a peer-dependency conflict in the Nest 12 scaffold breaks plain `npm install`).
- The laptop's C: drive has only 2.9 GB free. The project goes on E:, and the scripts redirect npm and pip caches and TEMP into the project folder, so installing doesn't use C:.
- The Ollama extraction path has unit tests (schema, repair, verification) but has not yet run against a real Ollama model; the cloud has none. First run on the laptop is its live test.

## Packaging ✅ (2026-12-11)
- Showcase README with screenshots (`docs/screenshots`), Windows guide `docs/RUN_ON_WINDOWS.md`.
- `Setup.cmd` (portable PostgreSQL → database and `.env` with generated secrets → `npm ci`, API build, Python venv), `Start.cmd`, `Stop.cmd`. Re-running setup skips finished steps.
- Windows hardening: every local address pinned to 127.0.0.1 (Node 22 tries IPv6 first for "localhost"); Python found via `WT_PYTHON`, the `py` launcher, PATH or `E:\pythoncc`; TEMP and caches inside the project; warning when under 2 GB free.
- The release zip excludes `node_modules`, `.venv`, build output, `.env`, `data`, `logs`, `.tools` and the laptop environment report. Verified by unzipping into an empty folder, then `npm ci`, building and running the test suites there.

### Exact next action
- On the laptop: replace the project files with the new zip (keep your `.env` and `data\\` folder), run `Setup.cmd`, then `Start.cmd`. The API applies migration 0007 on start.
- Sign in through the Admin portal, invite a manager and an employee, and open their links in a private window.
- Process a meeting with Ollama running to confirm the live model path.
- Optional: add SMTP settings to `.env` so invitations are emailed.
