CREATE TYPE "public"."extracted_item_type" AS ENUM('COMMITMENT', 'CONDITIONAL_COMMITMENT', 'POTENTIAL_COMMITMENT', 'DECISION', 'BLOCKER', 'DEPENDENCY');--> statement-breakpoint
CREATE TYPE "public"."ai_job_status" AS ENUM('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."review_status" AS ENUM('PENDING', 'CONFIRMED', 'REJECTED', 'AMBIGUOUS', 'MERGED');--> statement-breakpoint
CREATE TABLE "ai_processing_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"status" "ai_job_status" DEFAULT 'QUEUED' NOT NULL,
	"requested_provider" varchar(20),
	"provider" varchar(20),
	"model" varchar(80),
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 2 NOT NULL,
	"chunks_total" integer DEFAULT 0 NOT NULL,
	"chunks_done" integer DEFAULT 0 NOT NULL,
	"chunks_failed" integer DEFAULT 0 NOT NULL,
	"items_found" integer DEFAULT 0 NOT NULL,
	"items_dropped" integer DEFAULT 0 NOT NULL,
	"error" text,
	"locked_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extracted_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"type" "extracted_item_type" NOT NULL,
	"description" varchar(500) NOT NULL,
	"owner_text" varchar(120),
	"owner_member_id" uuid,
	"deadline_expression" varchar(120),
	"deadline_resolved" date,
	"deadline_confidence" real,
	"condition" varchar(300),
	"depends_on_text" varchar(300),
	"evidence_text" text NOT NULL,
	"speaker" varchar(120),
	"line_number" integer,
	"char_start" integer,
	"char_end" integer,
	"confidence" real NOT NULL,
	"signals" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"explicit_fields" text[] DEFAULT '{}' NOT NULL,
	"review_status" "review_status" DEFAULT 'PENDING' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_processing_jobs" ADD CONSTRAINT "ai_processing_jobs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_processing_jobs" ADD CONSTRAINT "ai_processing_jobs_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_processing_jobs" ADD CONSTRAINT "ai_processing_jobs_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extracted_items" ADD CONSTRAINT "extracted_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extracted_items" ADD CONSTRAINT "extracted_items_job_id_ai_processing_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."ai_processing_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extracted_items" ADD CONSTRAINT "extracted_items_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extracted_items" ADD CONSTRAINT "extracted_items_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extracted_items" ADD CONSTRAINT "extracted_items_owner_member_id_organization_members_id_fk" FOREIGN KEY ("owner_member_id") REFERENCES "public"."organization_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_jobs_status_created_idx" ON "ai_processing_jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "ai_jobs_meeting_idx" ON "ai_processing_jobs" USING btree ("meeting_id");--> statement-breakpoint
CREATE INDEX "extracted_items_job_status_idx" ON "extracted_items" USING btree ("job_id","review_status");--> statement-breakpoint
CREATE INDEX "extracted_items_org_status_idx" ON "extracted_items" USING btree ("organization_id","review_status");--> statement-breakpoint
CREATE INDEX "extracted_items_meeting_idx" ON "extracted_items" USING btree ("meeting_id");--> statement-breakpoint
-- The Python worker connects as worktrace_ai with the least privilege it needs:
-- it reads meetings, documents and participants, and writes only jobs and extracted items.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'worktrace_ai') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO worktrace_ai';
    EXECUTE 'GRANT SELECT ON meetings, documents, meeting_participants TO worktrace_ai';
    -- Column-level: the worker can match names to members but can never read emails or password hashes.
    EXECUTE 'GRANT SELECT (id, organization_id, user_id) ON organization_members TO worktrace_ai';
    EXECUTE 'GRANT SELECT (id, display_name) ON users TO worktrace_ai';
    EXECUTE 'GRANT SELECT, UPDATE ON ai_processing_jobs TO worktrace_ai';
    EXECUTE 'GRANT SELECT, INSERT, DELETE ON extracted_items TO worktrace_ai';
    EXECUTE 'GRANT UPDATE (status, updated_at) ON meetings TO worktrace_ai';
  END IF;
END $$;
