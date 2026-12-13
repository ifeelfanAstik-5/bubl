ALTER TABLE "messages" ADD COLUMN "reply_to_bubble_id" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "echo_question" text;--> statement-breakpoint
ALTER TABLE "user_unlocked_types" ADD COLUMN "announced" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_reply_to_bubble_id_bubbles_id_fk" FOREIGN KEY ("reply_to_bubble_id") REFERENCES "public"."bubbles"("id") ON DELETE set null ON UPDATE no action;