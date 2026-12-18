-- When each user made a feature request, kept after the request is deleted, so deleting and posting
-- again doesn't get round the daily limit. Only the time is kept, never the request's text.
create table "request_posts" (
  "user_id" text not null references "user" ("id") on delete cascade,
  "created" integer not null
);

create index "request_posts_user_created_idx" on "request_posts" ("user_id", "created");
