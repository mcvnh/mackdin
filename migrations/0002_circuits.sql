-- Circuits saved to a user's account. `body` is the circuit as JSON (the same shape as an exported file's
-- "circuit"); parts and wires are copied out so the list doesn't have to parse every body.
-- Times are milliseconds since 1970. `updated` doubles as the version used to detect save conflicts.
create table "circuits" (
  "id" text not null primary key,
  "user_id" text not null references "user" ("id") on delete cascade,
  "title" text not null,
  "body" text not null,
  "parts" integer not null,
  "wires" integer not null,
  "created" integer not null,
  "updated" integer not null
);

create index "circuits_user_updated_idx" on "circuits" ("user_id", "updated" desc);
