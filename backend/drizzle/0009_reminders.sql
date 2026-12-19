CREATE TYPE "public"."email_mode" AS ENUM('OFF', 'INSTANT', 'DAILY');--> statement-breakpoint
CREATE TABLE "job_runs" (
	"name" varchar(60) PRIMARY KEY NOT NULL,
	"lease_until" timestamp with time zone,
	"last_started_at" timestamp with time zone,
	"last_finished_at" timestamp with time zone,
	"last_error" text,
	"last_result" jsonb
);
--> statement-breakpoint
CREATE TABLE "member_email_settings" (
	"member_id" uuid PRIMARY KEY NOT NULL,
	"mode" "email_mode" DEFAULT 'DAILY' NOT NULL,
	"last_digest_on" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "emailed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "member_email_settings" ADD CONSTRAINT "member_email_settings_member_id_organization_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."organization_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Notifications raised before email existed are treated as already sent, so the first summary is not a backlog.
UPDATE "notifications" SET "emailed_at" = "created_at";
