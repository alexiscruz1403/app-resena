CREATE TABLE "artist" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mbid" uuid,
	"name" text,
	CONSTRAINT "artist_mbid_unique" UNIQUE("mbid")
);
--> statement-breakpoint
CREATE TABLE "artist_credit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"artist_id" uuid NOT NULL,
	"recording_id" uuid,
	"release_group_id" uuid,
	"position" smallint NOT NULL,
	CONSTRAINT "artist_credit_one_target" CHECK (num_nonnulls("artist_credit"."recording_id", "artist_credit"."release_group_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "external_ref" (
	"provider" text NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"recording_id" uuid,
	"release_group_id" uuid,
	"artist_id" uuid,
	CONSTRAINT "external_ref_provider_kind_external_id_pk" PRIMARY KEY("provider","kind","external_id"),
	CONSTRAINT "external_ref_provider" CHECK ("external_ref"."provider" IN ('spotify', 'itunes')),
	CONSTRAINT "external_ref_kind" CHECK ("external_ref"."kind" IN ('recording', 'release_group', 'artist')),
	CONSTRAINT "external_ref_one_target" CHECK (num_nonnulls("external_ref"."recording_id", "external_ref"."release_group_id", "external_ref"."artist_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "genre" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "genre_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	CONSTRAINT "genre_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "recording" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"isrc" text,
	"mbid" uuid,
	"title" text,
	"duration_ms" integer,
	CONSTRAINT "recording_isrc_unique" UNIQUE("isrc"),
	CONSTRAINT "recording_mbid_unique" UNIQUE("mbid"),
	CONSTRAINT "recording_identified" CHECK (num_nonnulls("recording"."isrc", "recording"."mbid", "recording"."title") >= 1)
);
--> statement-breakpoint
CREATE TABLE "release_group" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mbid" uuid,
	"title" text,
	"kind" text NOT NULL,
	"year" smallint,
	"track_count" smallint NOT NULL,
	CONSTRAINT "release_group_kind" CHECK ("release_group"."kind" IN ('album', 'ep', 'single', 'other')),
	CONSTRAINT "release_group_track_count" CHECK ("release_group"."track_count" > 0)
);
--> statement-breakpoint
CREATE TABLE "resource_genre" (
	"genre_id" integer NOT NULL,
	"release_group_id" uuid,
	"artist_id" uuid,
	"position" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "resource_genre_once" UNIQUE NULLS NOT DISTINCT("genre_id","release_group_id","artist_id"),
	CONSTRAINT "resource_genre_one_target" CHECK (num_nonnulls("resource_genre"."release_group_id", "resource_genre"."artist_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "track" (
	"release_group_id" uuid NOT NULL,
	"disc" smallint NOT NULL,
	"position" smallint NOT NULL,
	"recording_id" uuid NOT NULL,
	CONSTRAINT "track_release_group_id_disc_position_pk" PRIMARY KEY("release_group_id","disc","position")
);
--> statement-breakpoint
ALTER TABLE "artist_credit" ADD CONSTRAINT "artist_credit_artist_id_artist_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artist"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_credit" ADD CONSTRAINT "artist_credit_recording_id_recording_id_fk" FOREIGN KEY ("recording_id") REFERENCES "public"."recording"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_credit" ADD CONSTRAINT "artist_credit_release_group_id_release_group_id_fk" FOREIGN KEY ("release_group_id") REFERENCES "public"."release_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_ref" ADD CONSTRAINT "external_ref_recording_id_recording_id_fk" FOREIGN KEY ("recording_id") REFERENCES "public"."recording"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_ref" ADD CONSTRAINT "external_ref_release_group_id_release_group_id_fk" FOREIGN KEY ("release_group_id") REFERENCES "public"."release_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_ref" ADD CONSTRAINT "external_ref_artist_id_artist_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artist"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_genre" ADD CONSTRAINT "resource_genre_genre_id_genre_id_fk" FOREIGN KEY ("genre_id") REFERENCES "public"."genre"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_genre" ADD CONSTRAINT "resource_genre_release_group_id_release_group_id_fk" FOREIGN KEY ("release_group_id") REFERENCES "public"."release_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_genre" ADD CONSTRAINT "resource_genre_artist_id_artist_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artist"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track" ADD CONSTRAINT "track_release_group_id_release_group_id_fk" FOREIGN KEY ("release_group_id") REFERENCES "public"."release_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track" ADD CONSTRAINT "track_recording_id_recording_id_fk" FOREIGN KEY ("recording_id") REFERENCES "public"."recording"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artist_credit_artist_id_idx" ON "artist_credit" USING btree ("artist_id");--> statement-breakpoint
CREATE INDEX "artist_credit_recording_id_idx" ON "artist_credit" USING btree ("recording_id");--> statement-breakpoint
CREATE INDEX "artist_credit_release_group_id_idx" ON "artist_credit" USING btree ("release_group_id");--> statement-breakpoint
CREATE INDEX "external_ref_recording_id_idx" ON "external_ref" USING btree ("recording_id");--> statement-breakpoint
CREATE INDEX "external_ref_release_group_id_idx" ON "external_ref" USING btree ("release_group_id");--> statement-breakpoint
CREATE INDEX "external_ref_artist_id_idx" ON "external_ref" USING btree ("artist_id");--> statement-breakpoint
CREATE INDEX "resource_genre_release_group_id_idx" ON "resource_genre" USING btree ("release_group_id");--> statement-breakpoint
CREATE INDEX "resource_genre_artist_id_idx" ON "resource_genre" USING btree ("artist_id");--> statement-breakpoint
CREATE INDEX "track_recording_id_idx" ON "track" USING btree ("recording_id");