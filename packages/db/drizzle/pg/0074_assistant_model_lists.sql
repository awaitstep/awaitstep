ALTER TABLE "assistant_models" RENAME COLUMN "model" TO "models";--> statement-breakpoint
UPDATE "assistant_models" SET "models" = json_build_array("models")::text;