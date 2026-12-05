CREATE TABLE "contact_lookups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"value_hash" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "contact_lookups_kind_hash_uq" ON "contact_lookups" USING btree ("kind","value_hash");--> statement-breakpoint
CREATE INDEX "contact_lookups_created_idx" ON "contact_lookups" USING btree ("created_at");