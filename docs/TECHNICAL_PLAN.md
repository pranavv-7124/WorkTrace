# WorkTrace — Initial Technical Plan

> Status: **Phase 1 implemented** (see DEVELOPMENT_STATUS.md).
>
> **Stack change, 2026-12-11 (ADR-009):** the main backend is **NestJS (TypeScript) + Drizzle ORM** instead of Spring Boot. The cloud build environment cannot reach Maven Central, so a Java backend could not be built or tested there. NestJS keeps the same architecture: modules, dependency injection, guards for RBAC, validation pipes, versioned REST under `/api/v1`, and SQL migrations applied at startup (the Flyway equivalent). Every mention of Spring/Java/Maven/Flyway below should be read as NestJS/TypeScript/npm/Drizzle migrations.
> Target machine: Om's HP Victus (Windows 11, i7-12650H, 16 GB RAM, RTX 3050 4 GB) · Project root: `E:\Project\WorkTrace`

---

## A. Environment inspection

### What has been verified
| Item | Finding | Source |
|---|---|---|
| Project folder | `E:\Project\WorkTrace` exists and was empty | Direct listing |
| JDKs on E: | `E:\jdk-24_windows-x64_bin`, `E:\java 17` folders present | Directory listing of E:\ |
| Maven | `E:\maven-mvnd-1.0.2-windows-amd64` (Maven Daemon) present; plain `mvn` not yet confirmed | Directory listing |
| Node | `E:\NodeJS` folder and a `node-v22.15.0-x64.msi` installer present | Directory listing |
| Python | `E:\pythoncc` present (version not yet confirmed) | Directory listing |
| Git | `E:\Git` present | Directory listing |
| Local DB tools | `E:\Xampp` (MySQL), `E:\My sqp` present; **no PostgreSQL folder seen on E:** | Directory listing |
| Ollama | `~\.ollama` present | Home folder listing |
| **Disk space** | A tool that needs ~17 GB of free space failed to start on this laptop: **free space is low on at least one drive** | Tool error |

### What still needs verifying
`scripts\run-check-env.cmd` (double-click it) runs a read-only PowerShell check and writes `docs\env-report.txt`, covering:
Java/JAVA_HOME, javac, mvn/mvnd, node/npm, python + `E:\pythoncc`, git, Docker/WSL, PostgreSQL service, Redis/Memurai, Ollama version + models + API on 11434, VS Code, free RAM, free disk per drive, GPU driver, and which ports (5173, 8080, 8000, 5432, 6379, 11434) are already in use.

**Phase 1 will not start until this report has been reviewed.**

### Expected gaps (to confirm)
1. **Java 21** — Only 17 and 24 are visible. Java 24 is a non-LTS release that is already out of support. Recommendation: install **Eclipse Temurin 21 (LTS)** and point `JAVA_HOME` at it for this project only.
2. **PostgreSQL** — likely not installed. Recommendation: native Windows installer (EDB) for **PostgreSQL 17**, running as a Windows service. ~300 MB RAM when idle, which is much lighter than Docker Desktop.
3. **Redis** — has no official native Windows build. Recommendation: **defer Redis** (see decision ADR-004).
4. **Docker Desktop** — not needed for Phases 1–9. It costs 2–4 GB of RAM on a 16 GB machine that also runs Ollama, the JVM and Vite. Docker is introduced in Phase 10 for deployment images only.
5. **Disk space** — clear at least 20–25 GB before installing anything (JDK, PostgreSQL, Maven/npm caches and Python wheels together need several GB).

---

## B. Technical feasibility

| Area | Feasible on this machine? | Notes |
|---|---|---|
| React + Vite dev server | Yes | ~300–500 MB RAM |
| Spring Boot (JVM) | Yes | Cap heap: `-Xmx768m` in dev |
| PostgreSQL native | Yes | ~200–400 MB |
| FastAPI service | Yes | ~150 MB without models loaded |
| Ollama Qwen2.5:3B | Yes, tight | Q4 ≈ 2 GB VRAM. Fits the 4 GB RTX 3050, so it runs mostly on the GPU. Expect roughly 20–40 tokens/s. That is fine for transcripts processed one chunk at a time. |
| nomic-embed-text | Yes | Small (~270 MB) |
| Running Llama 3.2:3B **and** Qwen at the same time | Avoid | They would compete for 4 GB of VRAM. Set `OLLAMA_MAX_LOADED_MODELS=1`. |
| Gemini Flash (optional) | Yes | Needs Om's API key. Off by default. |
| Whole stack at once | Yes, ~6–8 GB total | Leaves headroom on 16 GB if Docker isn't running |

**Realistic quality note:** a 3B local model will extract obvious commitments acceptably. It will be noticeably weaker on conditional or implicit commitments and relative dates. This is acceptable because every extraction goes through human review. Gemini is the optional higher-quality provider. No accuracy figures will be claimed until the Phase 9 evaluation set has been run.

---

## C. Repository / folder structure

```
E:\Project\WorkTrace
├── README.md                  # Showcase page (screenshots added as features land)
├── DEVELOPMENT_STATUS.md      # Living status log, updated every phase
├── .gitignore
├── .env.example               # Template only; real .env files are git-ignored
├── docs/
│   ├── TECHNICAL_PLAN.md      # This file
│   ├── adr/                   # Architecture Decision Records (one file per decision)
│   ├── api/                   # Exported OpenAPI specs
│   ├── diagrams/              # Architecture + ER diagrams (Mermaid source + PNG)
│   └── env-report.txt         # Output of scripts/check-env.ps1 (git-ignored)
├── scripts/                   # PowerShell helpers (env check, db create, run-all)
├── frontend/                  # React + TypeScript + Vite
│   └── src/
│       ├── app/               # Router, providers, layout shell
│       ├── features/          # One folder per domain: auth, orgs, meetings,
│       │                      #   review, commitments, decisions, dependencies,
│       │                      #   analytics, notifications, settings
│       ├── components/ui/     # shadcn/ui primitives
│       ├── components/common/ # Shared composites (DataTable, EmptyState, ...)
│       ├── lib/               # api client, auth token store, utils
│       └── types/             # Generated API types
├── backend/                   # Spring Boot (Maven)
│   └── src/main/java/com/worktrace/
│       ├── common/            # ApiResponse, errors, pagination, tenant context
│       ├── security/          # JWT, filters, RBAC, permission evaluator
│       ├── auth/  user/  organization/  department/  team/  project/
│       ├── meeting/  document/  extraction/  commitment/  decision/
│       ├── dependency/  risk/  notification/  analytics/  audit/
│       └── WorktraceApplication.java
│   └── src/main/resources/db/migration/   # Flyway V1__*.sql ...
├── ai-service/                # Python FastAPI + worker
│   ├── app/
│   │   ├── api/               # Health, internal endpoints
│   │   ├── worker/            # Job claiming loop
│   │   ├── parsing/           # TXT / PDF / DOCX → text
│   │   ├── chunking/          # Speaker-aware segmentation
│   │   ├── llm/               # Provider abstraction: ollama, gemini, none
│   │   ├── extraction/        # Prompts, Pydantic schemas, validators
│   │   ├── dates/             # Relative-date resolution
│   │   ├── graph/             # NetworkX impact / cycle analysis
│   │   └── db/                # Restricted-role DB access
│   ├── tests/
│   └── requirements.txt
└── datasets/
    └── samples/               # Synthetic transcripts + gold labels for evaluation
```

---

## D. System architecture

```mermaid
flowchart LR
  U[Browser<br/>React + Vite] -- REST /api/v1 + JWT --> B[Spring Boot API<br/>auth · RBAC · tenants · business logic]
  U -- WebSocket (Phase 7) --> B
  B -- JPA / Flyway --> DB[(PostgreSQL 17<br/>source of truth)]
  B -- uploads --> FS[[Local file store<br/>E:\Project\WorkTrace\data\uploads]]
  W[Python AI worker<br/>FastAPI + job loop] -- claims jobs<br/>SKIP LOCKED --> DB
  W -- reads raw file --> FS
  W -- writes extracted_items<br/>restricted DB role --> DB
  W -- localhost:11434 --> O[Ollama<br/>qwen2.5:3b · nomic-embed-text]
  W -. optional, redacted chunks .-> G[Gemini Flash API]
```

**Key boundaries**
- **The Java backend owns the schema** (Flyway) and every business rule: confirmation, status transitions, permissions, notifications.
- **The Python service never creates commitments.** It can only write to `ai_processing_jobs`, `document_chunks` and `extracted_items`. This is enforced by a separate PostgreSQL role with limited grants, not just by convention.
- **Hand-off goes through the database job table**, not an HTTP call that must stay open. If either service restarts, the job is retried. No Redis is needed for the MVP.
- If the AI is unavailable, the meeting stays `PROCESSING_FAILED` with a clear reason, and users can still add commitments manually. The core product keeps working.

---

## E. Database ER model (MVP scope)

All primary keys are `UUID`. All tenant-owned tables carry `organization_id NOT NULL`. Every table has `created_at`/`updated_at` (`timestamptz`).

```mermaid
erDiagram
  users ||--o{ organization_members : "belongs to"
  organizations ||--o{ organization_members : has
  organizations ||--o{ departments : has
  departments ||--o{ teams : has
  teams ||--o{ team_members : has
  users ||--o{ team_members : is
  organizations ||--o{ projects : has
  projects ||--o{ meetings : has
  meetings ||--o{ meeting_participants : has
  meetings ||--o{ documents : has
  documents ||--o{ document_chunks : "split into"
  meetings ||--o{ ai_processing_jobs : triggers
  ai_processing_jobs ||--o{ extracted_items : produces
  document_chunks ||--o{ extracted_items : "evidence for"
  extracted_items ||--o| commitments : "confirmed into"
  extracted_items ||--o| decisions : "confirmed into"
  commitments ||--o{ commitment_dependencies : "from / to"
  decisions ||--o{ decision_commitments : links
  commitments ||--o{ decision_commitments : links
  commitments ||--o{ commitment_status_history : logs
  commitments ||--o{ commitment_comments : has
  commitments ||--o{ commitment_evidence : has
  users ||--o{ notifications : receives
  organizations ||--o{ audit_logs : records
```

### Core tables (key columns only)
| Table | Key columns / constraints |
|---|---|
| `users` | email (unique, citext), password_hash (bcrypt/argon2), display_name, status, last_login_at |
| `organizations` | name, slug (unique), industry, size_band, created_by |
| `organization_members` | org_id, user_id, role (`ORG_ADMIN`…`VIEWER`), **unique(org_id, user_id)**. `SUPER_ADMIN` is a platform flag on users, not an org role. |
| `invitations` | org_id, email, role, token_hash, expires_at, accepted_at |
| `refresh_tokens` / `password_reset_tokens` | user_id, token_hash (only the hash is stored), expires_at, revoked_at |
| `departments`, `teams`, `team_members` | org_id, unique(org_id, name) per parent |
| `projects` | org_id, department_id (nullable), name, status |
| `meetings` | org_id, project_id, title, meeting_date (timestamptz + timezone), status (`DRAFT/UPLOADED/PROCESSING/PROCESSED/PROCESSING_FAILED`) |
| `meeting_participants` | meeting_id, user_id (nullable), display_name. Lets transcript names like "Om" map to real users later. |
| `documents` | meeting_id, original_filename, mime_type, size_bytes, sha256, storage_path, text_extracted |
| `document_chunks` | document_id, seq, speaker, start_offset, end_offset, ts_start, text, embedding (pgvector, Phase 8) |
| `ai_processing_jobs` | meeting_id, status (`QUEUED/RUNNING/SUCCEEDED/FAILED`), attempts, provider, model, error, locked_at |
| `extracted_items` | job_id, type (`COMMITMENT/CONDITIONAL/POTENTIAL/DECISION/BLOCKER/DEPENDENCY`), description, owner_text, owner_user_id (nullable), deadline_expression, deadline_resolved, deadline_confidence, confidence, evidence_text, chunk_id, char_start, char_end, review_status (`PENDING/CONFIRMED/REJECTED/AMBIGUOUS/MERGED`), raw_json |
| `commitments` | org_id, project_id, title, description, owner_user_id, created_by, deadline, priority, status, verification_state, source_item_id (nullable for manual ones), version (optimistic lock) |
| `commitment_status_history` | commitment_id, from_status, to_status, changed_by, reason |
| `commitment_dependencies` | from_id, to_id, type (`DEPENDS_ON/BLOCKS/RELATED_TO`), origin (`CONFIRMED/INFERRED`), **check from_id ≠ to_id**, unique(from, to, type) |
| `decisions`, `decision_commitments` | decision owner, date, source_item_id, implementation_status |
| `commitment_comments`, `commitment_evidence` | author, body / file or link reference |
| `notifications` | user_id, org_id, type, payload jsonb, read_at |
| `audit_logs` | org_id, actor_id, action, entity_type, entity_id, before/after jsonb, ip. Append-only. |

**Design decisions**
- `extracted_items` and `commitments` are **separate tables**. An AI output only becomes a commitment through an explicit confirm action, which records who confirmed it and when.
- **Soft delete** is used only on `commitments`, `decisions`, `meetings` and `projects` (`deleted_at`), so history and audits stay intact. Org-level hard deletion is supported for data-retention requests.
- **Indexes:** `(organization_id, status)`, `(organization_id, owner_user_id, deadline)` on commitments; `(job_id, review_status)` on extracted_items; `(user_id, read_at)` on notifications.
- **Tenant isolation, layer 1:** every repository query is scoped by `organization_id` from the authenticated request context (Hibernate filter plus service-level checks).
- **Tenant isolation, layer 2 (Phase 9 hardening):** PostgreSQL Row-Level Security on tenant tables as defence in depth.

---

## F. Initial REST API contracts (`/api/v1`)

**Conventions**
- Envelope: `{ "data": ..., "meta": { page, size, total } }`. Errors follow RFC 7807 `application/problem+json` with `code`, `message`, `fieldErrors[]`, `traceId`.
- Pagination: `?page=0&size=20&sort=deadline,asc`. Filters as query params.
- Tenant: the `X-Org-Id` header selects the active organization. The server verifies membership on every request and never trusts the header alone.
- DTOs only. JPA entities are never serialized. OpenAPI is served at `/v3/api-docs` with Swagger UI in dev.

| Method & path | Purpose | Min. role |
|---|---|---|
| `POST /auth/register` | `{email, password, displayName}` → 201 | public |
| `POST /auth/login` | → `{accessToken}` + HttpOnly refresh cookie | public |
| `POST /auth/refresh` · `POST /auth/logout` | Rotate / revoke refresh token | cookie |
| `GET /auth/me` | Profile + memberships | any |
| `POST /auth/forgot-password` · `/auth/reset-password` | Token-based reset (email in a later phase; the dev link is logged) | public |
| `POST /organizations` · `GET /organizations` | Create (creator → ORG_ADMIN) / list mine | any |
| `GET/PATCH /organizations/{id}` | View / update | member / ORG_ADMIN |
| `GET/POST /organizations/{id}/members` · `POST .../invitations` | Members & invites | ORG_ADMIN |
| `GET/POST /organizations/{id}/departments`, `/teams` | Structure | MANAGER+ to write |
| `GET/POST /projects`, `GET/PATCH /projects/{id}` | Projects | MANAGER+ to write |
| `POST /meetings` · `GET /meetings` · `GET /meetings/{id}` | Meetings | TEAM_LEAD+ to create |
| `POST /meetings/{id}/documents` (multipart) | Upload TXT/PDF/DOCX, ≤10 MB | TEAM_LEAD+ |
| `POST /meetings/{id}/process` | Queue AI job → 202 `{jobId}` | TEAM_LEAD+ |
| `GET /meetings/{id}/processing-status` | Job state | member |
| `GET /extracted-items?meetingId=&status=` | Review queue | TEAM_LEAD+ |
| `POST /extracted-items/{id}/confirm` | Body: final title/owner/deadline/project → creates commitment or decision | TEAM_LEAD+ |
| `POST /extracted-items/{id}/reject` · `/ambiguous` · `/merge` | Review actions (all audited) | TEAM_LEAD+ |
| `GET/POST /commitments`, `GET/PATCH /commitments/{id}` | CRUD (manual creation allowed) | role-scoped |
| `POST /commitments/{id}/status` | `{to, reason}`, checked against the state machine | owner / TEAM_LEAD+ |
| `GET/POST /commitments/{id}/comments`, `/evidence` | Collaboration | member |
| `GET/POST/DELETE /commitments/{id}/dependencies` | Graph edges (cycle check on create) | TEAM_LEAD+ |
| `GET /commitments/{id}/impact` | Upstream / downstream with explanation | member |
| `GET/POST /decisions`, `GET/PATCH /decisions/{id}` | Decisions | MANAGER+ to write |
| `GET /analytics/overview`, `/commitments`, `/risks` | Real-data aggregates only | role-scoped |
| `GET /reports/weekly?projectId=` | Evidence-linked report | MANAGER+ |
| `GET /notifications` · `POST /notifications/{id}/read` | In-app notifications | self |

**Commitment state machine**
`DRAFT → PENDING_CONFIRMATION → CONFIRMED → IN_PROGRESS ⇄ BLOCKED → COMPLETED`. `CANCELLED` is allowed from any non-terminal state. `REJECTED` is allowed only from `PENDING_CONFIRMATION`. `COMPLETED`, `CANCELLED` and `REJECTED` are terminal, and reopening one creates a history entry.

---

## G. AI extraction pipeline

```
upload → validate (type by magic bytes, size, sha256 dedupe)
       → extract text (TXT: utf-8 detect · PDF: pypdf · DOCX: python-docx)
       → normalise + detect speakers ("Name:" / "[00:12:03] Name:")
       → chunk (~1,500 tokens, 1-turn overlap, never split a speaker turn)
       → per chunk: LLM call in JSON mode against a Pydantic schema
       → validate → repair-retry once → otherwise mark the chunk failed (not the whole job)
       → post-process:
           • evidence check: the quoted evidence must appear verbatim in the chunk, or the item is dropped
           • owner check: owner_text must appear in the chunk or match a participant, or it is set to null
           • date resolution: Python `dateparser` relative to meeting_date + timezone,
             storing expression, resolved date and confidence. Never resolved by the LLM.
           • duplicate detection: normalised text + same owner (embeddings in Phase 8)
       → write extracted_items (review_status = PENDING)
       → job SUCCEEDED → Review Center
```

**Schema (Pydantic, abridged)**
```python
class ExtractedItem(BaseModel):
    type: Literal["COMMITMENT","CONDITIONAL_COMMITMENT","POTENTIAL_COMMITMENT",
                  "DECISION","BLOCKER","DEPENDENCY"]
    description: str = Field(max_length=500)
    owner: str | None            # None if not explicitly stated — never guessed
    deadline_expression: str | None
    condition: str | None        # for conditional commitments
    depends_on_description: str | None
    evidence: str                # verbatim sentence(s) from the chunk
    explicit_fields: list[str]   # which fields were stated vs inferred
    confidence: float = Field(ge=0, le=1)
```

**Safeguards**
- **Prompt injection:** transcript text is wrapped in delimiters and labelled as untrusted data. The model has **no tools**, and its output can only be schema-shaped data written to a review queue. The worst case is a bad suggestion that a human rejects.
- **Confidence:** the model's self-reported confidence is treated as a hint only. The UI also shows deterministic signals: evidence matched, owner matched to a participant, date resolved.
- **Providers:** `LLM_PROVIDER=ollama|gemini|none`. With `none`, the meeting is stored and users create commitments manually.
- **Gemini privacy:** only chunk text is sent, after regex redaction of emails, phone numbers and IDs. Gemini is off unless the org admin enables it.
- **Limits:** timeout 90 s per chunk (local), 2 attempts, max 60 chunks per meeting. Everything is logged to `ai_processing_jobs`.

---

## H. Security risks & mitigations

| Risk | Mitigation |
|---|---|
| Cross-tenant data leak (highest impact) | Org scoping in every query, membership check per request, dedicated tenant-isolation test suite, RLS in Phase 9 |
| Broken access control (UI-only checks) | `@PreAuthorize` + permission service on every endpoint; tests per role |
| Token theft | Short-lived access JWT (15 min) in memory; refresh token in an HttpOnly + SameSite=Strict cookie, rotated with reuse detection; only token hashes stored |
| Weak passwords / brute force | Argon2id or bcrypt(12), length ≥ 10, rate limiting on `/auth/*` (Bucket4j in-memory), generic login errors |
| Malicious uploads | Allow-list by magic bytes, 10 MB cap, random storage names outside any served path, parsing in the Python service only, never executed; PDF parsing with page limits |
| Prompt injection via transcripts | See section G; AI output only reaches a human review queue |
| Data sent to third parties | Gemini opt-in per org, redaction, `LLM_PROVIDER=ollama` by default |
| Secrets in Git | `.env` git-ignored, `.env.example` only, gitleaks check in CI (Phase 10) |
| SQL injection / XSS | JPA parameter binding only; React escaping; no `dangerouslySetInnerHTML` for transcript text |
| Misuse as surveillance | No individual productivity scores; risk labels attach to commitments, not people; explicit consent text on upload ("I am authorised to upload this conversation") |
| Audit gaps | Append-only `audit_logs` for confirm, reject, ownership change, deadline change, role change and deletion |

---

## I. Phase-by-phase implementation plan

Estimates assume a few focused sessions per week. Each phase ends with tests and an update to `DEVELOPMENT_STATUS.md`.

| Phase | Deliverable you can demo | Est. |
|---|---|---|
| **0** Environment & plan | This plan, env report reviewed, JDK 21 + PostgreSQL 17 installed, `worktrace` DB and roles created, git repo initialised | 1 session |
| **1** Foundation | Vite app shell with sidebar nav (10 routes, empty states). Spring Boot runs with `/actuator/health`, Flyway V1 baseline, ApiResponse/ProblemDetail, global exception handler. FastAPI `/health`. One PowerShell script starts all three. | 2–3 sessions |
| **2** Auth & orgs | Register, login, refresh, logout, me, password reset (dev link), org create/switch, invitations, RBAC, tenant isolation tests | 3–4 |
| **3** Projects & meetings | Departments, teams, projects, meeting CRUD, secure upload, document text visible in UI | 2–3 |
| **4** AI processing | Worker, parsers, chunker, Ollama provider, schema validation, evidence/owner/date checks, job status in UI, `none` fallback | 4–5 |
| **5** Review & commitments | Review Center (evidence highlight, confirm/edit/reject/ambiguous/merge), commitment pages, state machine, comments, evidence | 3–4 |
| **6** Dependencies & decisions | Edges with cycle detection, React Flow graph, impact view, decisions linked to commitments, rule-based risk labels with reasons | 3–4 |
| **7** Notifications & analytics | In-app notifications (+WebSocket), role dashboards from real data, weekly/project/overdue reports with evidence links | 3 |
| — | **MVP milestone (brief §17)** reached at end of Phase 7 | |
| **8** Advanced AI | pgvector embeddings, semantic search, cited Q&A ("no evidence found" when there is none), integration research docs | 3–4 |
| **9** QA | Extraction eval on a labelled dataset (precision/recall), permission and tenant suites, Playwright E2E, upload fuzzing | 2–3 |
| **10** Deployment | Dockerfiles, GitHub Actions CI, deployment target chosen with you (costs approved first), monitoring, backups, showcase README | 2–3 |

---

## J. Dependencies & versions

Versions are **pinned at install time** in `pom.xml`, `package.json` and `requirements.txt`, and recorded in `DEVELOPMENT_STATUS.md`. Major lines below:

**Toolchain**
| Tool | Version | Why |
|---|---|---|
| JDK | **Eclipse Temurin 21 LTS** | As briefed; 24 is unsupported, 17 is too old for the stack |
| Maven | 3.9.x (wrapper `mvnw` committed) | Project-local, so no global dependency |
| Node.js | **22 LTS** (installer already on disk) | Vite + React tooling |
| Python | **3.13.0** (existing `E:\pythoncc`) in a venv under `ai-service\.venv` | Confirmed by env report |
| PostgreSQL | **17.12** portable binaries in `.tools\pgsql` (ADR-008) | No Windows service |
| Ollama | existing install; `qwen2.5:3b`, `nomic-embed-text` | Local-first |

**Backend:** Spring Boot **4.1.x** (see ADR-001), Spring Web, Security, Data JPA, Validation, WebSocket, Actuator, Flyway (+ flyway-database-postgresql), PostgreSQL JDBC driver, jjwt or Spring's Nimbus JOSE for JWT, springdoc-openapi (version compatible with Boot 4), Bucket4j, Testcontainers is **not** used locally (no Docker); tests use a dedicated `worktrace_test` database instead.

**Frontend:** React 19, TypeScript 5.x, Vite (current major), Tailwind CSS 4, shadcn/ui, React Router 7, TanStack Query 5, React Hook Form 7, Zod, Recharts, @xyflow/react (React Flow), lucide-react, Vitest + Testing Library, Playwright (Phase 9).

**AI service:** fastapi, uvicorn, pydantic 2, pydantic-settings, psycopg 3 (binary), httpx (Ollama/Gemini HTTP), pypdf, python-docx, charset-normalizer, dateparser, networkx, filetype (pure-Python file sniffing, works on 3.13), pytest. Sentence Transformers is **not** needed: embeddings come from Ollama's `nomic-embed-text`, which avoids a ~2 GB PyTorch install.

---

## K. Architecture Decision Records (proposed; need your approval)

- **ADR-001 (superseded by ADR-009): Spring Boot 4.1 instead of 3.x.** Spring Boot 3.5 (the last 3.x line) lost open-source support on 30 June 2026 and receives no free security patches. 4.0 loses support on 31 Dec 2026. 4.1 is supported until 31 Jul 2027 and requires Java 17+, so Java 21 is fine. Code differences for a new project are small (Jackson 3, modularised starters).
- **ADR-002: No Docker in development.** 16 GB RAM is shared with Ollama, the JVM and Vite. Native PostgreSQL is lighter. Docker returns in Phase 10 for deployment.
- **ADR-003: PostgreSQL job table instead of a message broker.** `SELECT ... FOR UPDATE SKIP LOCKED` gives a durable, retryable queue with no extra infrastructure.
- **ADR-004: Redis deferred.** Nothing in the MVP needs it: jobs use ADR-003, caching is premature and rate limits are in-memory. Revisit if WebSocket fan-out or caching requires it. Use Memurai or WSL if it's added.
- **ADR-005: The Python worker gets a restricted DB role** (insert/update only on job, chunk and extracted_item tables).
- **ADR-006: Embeddings via Ollama** instead of Sentence Transformers (avoids installing PyTorch).
- **ADR-007: Dates are resolved in code, not by the LLM**, so the output is deterministic and testable.
- **ADR-008 (approved 2026-12-11): Portable toolchain inside the project.** PostgreSQL 17.12 binaries are unzipped into `.tools\` (JDK no longer needed after ADR-009). The database cluster lives in `data\postgres` and runs via `pg_ctl` (no Windows service). Maven, npm and pip caches are redirected into `.tools\`. `scripts\dev-env.ps1` sets paths for one terminal session only, so no system PATH or JAVA_HOME changes are made.

- **ADR-009 (approved 2026-12-11): NestJS 12 + Drizzle ORM for the main backend.** Reason: Maven Central is unreachable from the cloud build environment, and Om asked for an available alternative. Java/JDK is no longer required on the laptop.

- **ADR-010 (2026-12-11): Text extraction runs in the API, not the AI service.** TXT/PDF/DOCX are parsed in NestJS (`unpdf`, `mammoth`) during upload, so users see the transcript immediately and uploads don't depend on the AI service being up. The AI service stays focused on language-model work and reads the stored text. File type is detected from content (magic bytes), files are stored under random names outside any served folder, and nothing uploaded is ever executed.
- **Routing note:** organization-scoped endpoints are nested as `/api/v1/organizations/{orgId}/…` (e.g. `/organizations/{orgId}/projects`) instead of using an `X-Org-Id` header. Tenant checks then happen in one guard, from the URL.

- **ADR-011 (2026-12-11): Rule-based extractor as a first-class fallback.** It handles the case where the LLM is unavailable (brief §16.23), keeps automated tests deterministic, and powers the cloud demo. Its output goes through the same verification and the same human review as model output, and the provider used is always shown.

**Approval status (2026-12-11):** ADR-001 approved, ADR-008 approved. ADR-002 (no Docker in dev) and ADR-004 (Redis deferred) not yet approved; still open for discussion.

---

## L. Before Phase 1: what's needed from you

1. Double-click `scripts\run-check-env.cmd` so `docs\env-report.txt` is generated.
2. Free up disk space (target: 25 GB free on the drive Windows and tools install to).
3. Approve or change ADR-001 (Spring Boot 4.1) and ADR-002/004 (no Docker, no Redis in dev).
4. Approve installing **Temurin JDK 21** and **PostgreSQL 17**. Both are free and roughly 1 GB together.
5. Choose the GitHub account and visibility for the repo (e.g. under `omakolkar4`, public or private).


### ADR-012 — Notifications derived from records (accepted, 2026-12-11)
Notifications are raised by a sweep (at most every 30 s per member, on reading the bell or page) that finds events in existing tables (commitment owner changes, deadlines, status history, comments, finished extraction jobs) and inserts them with a per-member `dedupe_key`. This avoids coupling every service to a notification hook, cannot miss an event that was recorded, and makes "due soon" and "overdue" work without a scheduler. Email delivery is out of scope for now; the same rows can feed it later.

### ADR-013 — Hand-built SVG charts instead of a chart library (accepted, 2026-12-11)
The analytics page needs four simple forms (grouped columns, a segmented bar, bar lists, tables). Drawing them directly keeps the bundle small, follows the theme tokens and dark mode exactly, and lets every chart ship with a table view. The series palette (`--viz-1…5`) is validated for colour-vision deficiency against both the light and dark surfaces.


### ADR-014 — Server-computed visibility scope (accepted, 2026-12-11)
Every request to an organization route computes the caller's scope once, in the org guard, and keeps it in request-local storage (AsyncLocalStorage):
- **Admins**, and managers granted `ORG_WIDE_ACCESS`, see the whole organization.
- **Managers and team leads** see the departments they manage (`department_managers`), the teams in them and the teams they belong to, the projects attached to those teams or departments, and the people in them.
- **Employees** see their teams, their teams' projects (plus any project where they own work), and the people they work with. Other people's emails and permissions are hidden from them.

Every list, detail, chart, report, notification rule and dashboard filters by this scope through two helpers, `scoped()` and `scopedSql()`. Single-record reads answer 404 outside scope, the same as a missing record, so IDs can't be probed. Risk is still judged on the whole organization's graph, so a team sees that it is held up, but the titles of work outside its scope are replaced with "work in another team".

### ADR-015 — Three sign-in portals over one account system (accepted, 2026-12-11)
Admin, Manager and Employee portals share one `users` table, password hashing and session system. `POST /auth/login` takes a `portal`.
- After the password is verified, the server checks that the account holds a matching role in some active membership (admin → ORG_ADMIN; manager → MANAGER/TEAM_LEAD; employee → EMPLOYEE/VIEWER).
- It returns the organization to open. On a mismatch it names the right portal.
- The portal decides where someone enters. What they can do is still decided per request by their role and scope.
- Public registration creates a company and its founder together. Managers and employees only join by invitation, setting their own password on the invite page.
- The platform super admin stays a separate user flag. It grants no organization role.

### ADR-016 — Assistant answers are computed, the model only rephrases (accepted, 2026-12-11)
- **Context:** the assistant must give evidence-based, permission-scoped answers with exact numbers, keep working when the model is down, and resist prompt injection.
- **Decision:** the NestJS API owns the whole answer. It authenticates the member, derives role and scope from the database (never from the request body or the question), parses the intent with deterministic rules, runs read-only, scope-filtered queries, and writes a verified answer with references. Only then, and only for data answers, it sends the verified answer and the records already shown to the AI service, which asks the configured model to rephrase. The API rejects any rewrite that adds a number or an in-app link not present in the verified text, or any outside link, and falls back to the verified answer. The AI service endpoint accepts calls only with an internal token derived from `JWT_SECRET`.
- **Consequences:** the model never sees data the person can't see and can't change facts; an injected instruction can at most change wording. Questions the rules don't recognise get a clarifying reply rather than a guess. Actions are not implemented: the response carries an empty `proposedActions` list, reserved for future confirmed actions that will go through the normal permission-checked endpoints.

### ADR-017 — Background jobs inside the API, coordinated by a lease row (accepted, 2026-12-19)
- **Context:** reminders must reach people who never open the app, without adding Redis or a separate scheduler (ADR-002, ADR-004).
- **Decision:** a timer in the API runs the reminders job every `REMINDER_INTERVAL_MINUTES`. A row in `job_runs` acts as a lease (`lease_until`, taken with a conditional UPDATE on the database clock), so only one API process runs it. Notifications are raised per member inside that member's own scope (`requestContext.run`), exactly as a request from them would.
- **Consequences:** no new infrastructure; a crashed run frees its lease when it lapses. Daily summaries use one installation time zone (`APP_TIMEZONE`).

### ADR-018 — Live updates as content-free signals over SSE and LISTEN/NOTIFY (accepted, 2026-12-19)
- **Decision:** every successful write inside an organization publishes `{orgId, kind}` with `pg_notify`; each API process LISTENs and forwards it to that organization's open streams. Browsers react by refetching the affected queries through the normal scoped endpoints. Signals targeted at people (their notifications) carry member ids only. Streams end when the access token would expire, so removed members drop off within minutes.
- **Consequences:** an event can never reveal data the person can't see. Works across several API processes with no broker. Polling remains as a fallback.

### ADR-019 — Meeting-tool transcripts converted at upload (accepted, 2026-12-19)
- **Decision:** WebVTT, SRT, Teams, Zoom and Google Meet exports are converted on upload into `[hh:mm:ss] Name: words` lines, the shape the extractor already reads. Consecutive cues from one speaker are joined. Only cue numbers, timings and markup are removed; words are never changed, so evidence stays verbatim. The source format is stored on the document.

### ADR-020 — Transcript search with PostgreSQL full-text search (accepted, 2026-12-19)
- **Decision:** one row per transcript line in `transcript_lines` with a generated `tsvector` (English) and a GIN index; the assistant's search tool filters it by the asker's scope before ranking. Semantic (embedding) search is deferred until it can be evaluated on a real machine.

### ADR-021 — Assistant changes only after explicit confirmation (accepted, 2026-12-19)
- **Decision:** change requests are parsed deterministically (never by the model) into a proposal stored in `assistant_actions` with the commitment's version and a 10-minute expiry. Only the same member can confirm or cancel. Confirmation claims the proposal atomically, rejects it if the commitment changed since, then runs the normal `CommitmentsService` method with the confirming request's permissions, audits it and publishes a live update.

### ADR-022 — Platform owners named in configuration (accepted, 2026-12-19)
- **Decision:** `PLATFORM_ADMIN_EMAILS` lists the people who run an installation. Their access token carries the platform claim; the console is hidden (404) from everyone else and shows counts and names only. Being a platform owner gives no access to an organization's own data; suspension blocks every member at the organization guard.


### ADR-023 — Serverless demo hosting behind a hosted profile (accepted, 2026-12-19)
The free demo runs on Vercel: static web app, the API and the AI service as one function each, Neon PostgreSQL. Every difference from the laptop setup is an environment switch (`UPLOAD_STORE`, `LIVE_UPDATES`, `AI_TRIGGER`, `DEMO_PUBLIC`, `REMINDERS`) whose hosted values apply only when `VERCEL` is set. With no always-running worker, the API asks the AI service to work through the queue right after queuing a job (`/worker/run`, internal token, time-boxed). A daily cron, authenticated with `CRON_SECRET` compared in constant time, runs reminders and rebuilds the public demo. Secondary secrets are derived with HMAC from the database password, so only `CRON_SECRET` is entered by hand. The AI worker still connects as the restricted `worktrace_ai` role, created at build time.

### ADR-024 — Public demo as shared fictional personas (accepted, 2026-12-19)
Visitors open one shared sample organization as one of three fictional people on the reserved `demo.invalid` domain, whose passwords nobody knows. Sessions are normal, so every backend check applies unchanged. The demo can't be deleted through the API, is rebuilt nightly, and rebuilds itself if missing or if a persona can no longer sign in. A database lease prevents two rebuilds running at once.
