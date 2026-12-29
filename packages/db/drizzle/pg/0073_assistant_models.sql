CREATE TABLE "assistant_models" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"address" text,
	"key" text,
	"key_set_by" text,
	"key_set_at" timestamp,
	"revision" text NOT NULL,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_settings" DROP CONSTRAINT "assistant_settings_key_set_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "assistant_models" ADD CONSTRAINT "assistant_models_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_models" ADD CONSTRAINT "assistant_models_key_set_by_user_id_fk" FOREIGN KEY ("key_set_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_assistant_models_provider" ON "assistant_models" USING btree ("organization_id","provider",coalesce("address", ''));--> statement-breakpoint
INSERT INTO "assistant_models" ("id", "organization_id", "provider", "model", "address", "key", "key_set_by", "key_set_at", "revision", "created_at") SELECT "organization_id", "organization_id", "provider", "model", "address", "key", "key_set_by", "key_set_at", "revision", coalesce("key_set_at", now()) FROM "assistant_settings" WHERE "provider" IS NOT NULL AND "model" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_settings" DROP COLUMN "provider";--> statement-breakpoint
ALTER TABLE "assistant_settings" DROP COLUMN "model";--> statement-breakpoint
ALTER TABLE "assistant_settings" DROP COLUMN "address";--> statement-breakpoint
ALTER TABLE "assistant_settings" DROP COLUMN "key";--> statement-breakpoint
ALTER TABLE "assistant_settings" DROP COLUMN "key_set_by";--> statement-breakpoint
ALTER TABLE "assistant_settings" DROP COLUMN "key_set_at";--> statement-breakpoint
ALTER TABLE "assistant_settings" DROP COLUMN "revision";