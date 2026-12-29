CREATE TABLE "review" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"recording_id" uuid,
	"release_group_id" uuid,
	"artist_id" uuid,
	"score" numeric(4, 2),
	"tracks_rated" smallint,
	"body" text,
	"via_release_group_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "review_recording_once" UNIQUE("user_id","recording_id"),
	CONSTRAINT "review_release_group_once" UNIQUE("user_id","release_group_id"),
	CONSTRAINT "review_artist_once" UNIQUE("user_id","artist_id"),
	CONSTRAINT "review_one_target" CHECK (num_nonnulls("review"."recording_id", "review"."release_group_id", "review"."artist_id") = 1),
	CONSTRAINT "review_score" CHECK ("review"."score" BETWEEN 1 AND 10),
	CONSTRAINT "review_score_decimals" CHECK ("review"."release_group_id" IS NOT NULL OR "review"."score" = round("review"."score", 1))
);
--> statement-breakpoint
CREATE TABLE "sync_op" (
	"op_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"result" jsonb NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_recording_id_recording_id_fk" FOREIGN KEY ("recording_id") REFERENCES "public"."recording"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_release_group_id_release_group_id_fk" FOREIGN KEY ("release_group_id") REFERENCES "public"."release_group"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_artist_id_artist_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artist"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_via_release_group_id_release_group_id_fk" FOREIGN KEY ("via_release_group_id") REFERENCES "public"."release_group"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_op" ADD CONSTRAINT "sync_op_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_recording_id_idx" ON "review" USING btree ("recording_id");--> statement-breakpoint
CREATE INDEX "review_release_group_id_idx" ON "review" USING btree ("release_group_id");--> statement-breakpoint
CREATE INDEX "review_artist_id_idx" ON "review" USING btree ("artist_id");--> statement-breakpoint
CREATE INDEX "review_published_idx" ON "review" USING btree ("user_id","published_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "review"."published_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "sync_op_user_id_idx" ON "sync_op" USING btree ("user_id");