-- Link previews for share links: a description, whether a preview image is stored (in the R2 bucket
-- SHARE_IMAGES, key "shares/<id>"), and whether search engines may list the link (off by default).
alter table "shares" add column "description" text not null default '';
alter table "shares" add column "image" integer not null default 0;
alter table "shares" add column "listed" integer not null default 0;
