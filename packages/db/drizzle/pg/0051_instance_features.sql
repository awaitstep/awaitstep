ALTER TABLE "instance_settings" ADD COLUMN "audit_log" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "registry_url" text;