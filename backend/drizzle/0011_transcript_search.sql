CREATE TABLE "transcript_lines" (
	"document_id" uuid NOT NULL,
	"line_number" integer NOT NULL,
	"organization_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"text" text NOT NULL,
	CONSTRAINT "transcript_lines_document_id_line_number_pk" PRIMARY KEY("document_id","line_number")
);
--> statement-breakpoint
ALTER TABLE "transcript_lines" ADD CONSTRAINT "transcript_lines_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transcript_lines" ADD CONSTRAINT "transcript_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transcript_lines" ADD CONSTRAINT "transcript_lines_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transcript_lines_meeting_idx" ON "transcript_lines" USING btree ("meeting_id");--> statement-breakpoint
-- Full-text search over what was said. 'english' stemming matches "deploy"/"deployment"/"deploying".
ALTER TABLE "transcript_lines" ADD COLUMN "tsv" tsvector GENERATED ALWAYS AS (to_tsvector('english', "text")) STORED;--> statement-breakpoint
CREATE INDEX "transcript_lines_tsv_idx" ON "transcript_lines" USING gin ("tsv");--> statement-breakpoint
-- Backfill from documents that already exist.
INSERT INTO "transcript_lines" ("document_id", "line_number", "organization_id", "meeting_id", "text")
SELECT d.id, l.n::int, d.organization_id, d.meeting_id, l.line
FROM "documents" d, regexp_split_to_table(d.text_content, E'\n') WITH ORDINALITY AS l(line, n)
WHERE btrim(l.line) <> '';
