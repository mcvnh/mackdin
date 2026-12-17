-- Components in a user's account (My components, synced across devices): the newest version of each.
-- `body` is the component definition as JSON (the same shape as in a circuit file's "components").
create table "components" (
  "user_id" text not null references "user" ("id") on delete cascade,
  "id" text not null,
  "rev" integer not null,
  "name" text not null,
  "body" text not null,
  "updated" integer not null,
  primary key ("user_id", "id")
);

-- Short share links (/s/<id>) and embeds (/e/<id>): a snapshot of a circuit, made by a signed-in user.
-- Anyone with the link can open it; only its owner can delete it.
create table "shares" (
  "id" text not null primary key,
  "user_id" text not null references "user" ("id") on delete cascade,
  "title" text not null,
  "body" text not null,
  "created" integer not null
);

create index "shares_user_created_idx" on "shares" ("user_id", "created" desc);
