CREATE TYPE "public"."dependency_type" AS ENUM('DEPENDS_ON', 'RELATED_TO');--> statement-breakpoint
CREATE TABLE "commitment_dependencies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"from_commitment_id" uuid NOT NULL,
	"to_commitment_id" uuid NOT NULL,
	"type" "dependency_type" DEFAULT 'DEPENDS_ON' NOT NULL,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commitment_dependencies_no_self" CHECK ("commitment_dependencies"."from_commitment_id" <> "commitment_dependencies"."to_commitment_id")
);
--> statement-breakpoint
CREATE TABLE "decision_commitments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"decision_id" uuid NOT NULL,
	"commitment_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "commitment_dependencies" ADD CONSTRAINT "commitment_dependencies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitment_dependencies" ADD CONSTRAINT "commitment_dependencies_from_commitment_id_commitments_id_fk" FOREIGN KEY ("from_commitment_id") REFERENCES "public"."commitments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitment_dependencies" ADD CONSTRAINT "commitment_dependencies_to_commitment_id_commitments_id_fk" FOREIGN KEY ("to_commitment_id") REFERENCES "public"."commitments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commitment_dependencies" ADD CONSTRAINT "commitment_dependencies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_commitments" ADD CONSTRAINT "decision_commitments_decision_id_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."decisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_commitments" ADD CONSTRAINT "decision_commitments_commitment_id_commitments_id_fk" FOREIGN KEY ("commitment_id") REFERENCES "public"."commitments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_commitments" ADD CONSTRAINT "decision_commitments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commitment_dependencies_uq" ON "commitment_dependencies" USING btree ("from_commitment_id","to_commitment_id","type");--> statement-breakpoint
CREATE INDEX "commitment_dependencies_to_idx" ON "commitment_dependencies" USING btree ("to_commitment_id");--> statement-breakpoint
CREATE INDEX "commitment_dependencies_org_idx" ON "commitment_dependencies" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "decision_commitments_uq" ON "decision_commitments" USING btree ("decision_id","commitment_id");