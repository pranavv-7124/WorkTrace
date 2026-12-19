ALTER TABLE "transcript_lines" ADD COLUMN "embedding" real[];--> statement-breakpoint
ALTER TABLE "transcript_lines" ADD COLUMN "embedding_norm" real;--> statement-breakpoint
ALTER TABLE "transcript_lines" ADD COLUMN "embedding_model" varchar(60);--> statement-breakpoint
-- The AI worker (restricted role) may read line text and write only the embedding columns.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'worktrace_ai') THEN
    EXECUTE 'GRANT SELECT (document_id, line_number, text, embedding_norm, embedding_model) ON transcript_lines TO worktrace_ai';
    EXECUTE 'GRANT UPDATE (embedding, embedding_norm, embedding_model) ON transcript_lines TO worktrace_ai';
  END IF;
END $$;
