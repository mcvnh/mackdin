-- Sharing a circuit's own address (/c/<id>): anyone with the link sees its latest saved version,
-- read-only, while `shared` is on. The owner turns it on with Share and can turn it off again.
-- `description`, `listed` and `image` (stored in the R2 bucket SHARE_IMAGES, key "circuits/<id>") are
-- its link preview, as for share links (0004_share_previews.sql).
alter table "circuits" add column "shared" integer not null default 0;
alter table "circuits" add column "description" text not null default '';
alter table "circuits" add column "listed" integer not null default 0;
alter table "circuits" add column "image" integer not null default 0;
