-- Feature requests made in the app (replacing prefilled GitHub issues). Only signed-in users can see,
-- make and vote on them; each user has at most one vote per request (+1 up, -1 down).
-- `status` is for the site's maintainers: open, planned, done or declined.
create table "requests" (
  "id" text not null primary key,
  "user_id" text not null references "user" ("id") on delete cascade,
  "title" text not null,
  "body" text not null,
  "status" text not null default 'open',
  "created" integer not null
);

create index "requests_user_created_idx" on "requests" ("user_id", "created" desc);

create table "request_votes" (
  "request_id" text not null references "requests" ("id") on delete cascade,
  "user_id" text not null references "user" ("id") on delete cascade,
  "value" integer not null check ("value" in (-1, 1)),
  primary key ("request_id", "user_id")
);
