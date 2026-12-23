-- The blog (/blog). A row here is a published post; drafts stay on the writer's computer until then.
-- Pictures are in R2 (binding SHARE_IMAGES), under blog/<slug>/<version>/.
create table "blog_posts" (
  "slug" text not null primary key,
  "title" text not null,
  "description" text not null,
  "level" text not null check ("level" in ('beginner', 'intermediate', 'advanced')),
  "date" text not null,
  "minutes" integer not null,
  "cover_alt" text not null,
  "version" text not null,
  "html" text not null
);

create index "blog_posts_date_idx" on "blog_posts" ("date" desc, "slug");

-- What each post was made from, to change it later (`pnpm blog pull`): its text, circuits and review. A
-- picture has no content here: it is in R2 under the post's version. Kept when a post is taken down.
create table "blog_files" (
  "slug" text not null,
  "name" text not null,
  "version" text not null,
  "content" text,
  primary key ("slug", "name")
);
