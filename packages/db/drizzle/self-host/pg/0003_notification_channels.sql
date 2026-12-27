CREATE TABLE "instance_notification_channels" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"target" text NOT NULL,
	"config" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_status" text,
	"last_error" text,
	"last_sent_at" timestamp,
	"created_by" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instance_notification_deliveries" (
	"message_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"position" integer NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_at" timestamp,
	"error" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	CONSTRAINT "instance_notification_deliveries_message_id_channel_id_pk" PRIMARY KEY("message_id","channel_id")
);
--> statement-breakpoint
CREATE TABLE "instance_notification_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text,
	"kind" text NOT NULL,
	"group_key" text NOT NULL,
	"facts" text NOT NULL,
	"created_at" timestamp NOT NULL,
	"deadline" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instance_notification_rule_versions" (
	"kind" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instance_notification_rules" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"position" integer NOT NULL,
	"channel_id" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "instance_notification_channels" ADD CONSTRAINT "instance_notification_channels_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instance_notification_deliveries" ADD CONSTRAINT "instance_notification_deliveries_channel_id_instance_notification_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."instance_notification_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instance_notification_messages" ADD CONSTRAINT "instance_notification_messages_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instance_notification_rules" ADD CONSTRAINT "instance_notification_rules_channel_id_instance_notification_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."instance_notification_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_instance_notification_deliveries_due" ON "instance_notification_deliveries" USING btree ("next_at") WHERE next_at is not null;--> statement-breakpoint
CREATE INDEX "idx_instance_notification_deliveries_channel" ON "instance_notification_deliveries" USING btree ("channel_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_instance_notification_messages_group" ON "instance_notification_messages" USING btree ("organization_id","group_key");--> statement-breakpoint
CREATE INDEX "idx_instance_notification_messages_created" ON "instance_notification_messages" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_instance_notification_rules_channel" ON "instance_notification_rules" USING btree ("kind","channel_id");--> statement-breakpoint
CREATE INDEX "idx_instance_notification_rules_channel" ON "instance_notification_rules" USING btree ("channel_id");