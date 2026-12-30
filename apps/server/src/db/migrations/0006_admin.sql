CREATE TABLE "distinct_recording" (
	"first_id" uuid NOT NULL,
	"second_id" uuid NOT NULL,
	CONSTRAINT "distinct_recording_first_id_second_id_pk" PRIMARY KEY("first_id","second_id"),
	CONSTRAINT "distinct_recording_order" CHECK ("distinct_recording"."first_id" < "distinct_recording"."second_id")
);
--> statement-breakpoint
ALTER TABLE "release_group" ADD COLUMN "has_cover" boolean;--> statement-breakpoint
ALTER TABLE "release_group" ADD COLUMN "cover_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "distinct_recording" ADD CONSTRAINT "distinct_recording_first_id_recording_id_fk" FOREIGN KEY ("first_id") REFERENCES "public"."recording"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "distinct_recording" ADD CONSTRAINT "distinct_recording_second_id_recording_id_fk" FOREIGN KEY ("second_id") REFERENCES "public"."recording"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "distinct_recording_second_id_idx" ON "distinct_recording" USING btree ("second_id");