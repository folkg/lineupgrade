CREATE TABLE IF NOT EXISTS "transaction_timing_preferences" (
	"user_id" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"window_start_hour" integer DEFAULT 5 NOT NULL,
	"time_zone" text DEFAULT 'America/New_York' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "transaction_moves" ADD COLUMN IF NOT EXISTS "scheduled_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "transaction_moves_scheduled_at_idx" ON "transaction_moves" USING btree ("scheduled_at") WHERE "scheduled_at" IS NOT NULL;
