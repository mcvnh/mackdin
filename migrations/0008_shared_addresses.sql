-- Circuit addresses (/c/<id>) that have ever been shared, and whose they are. Kept after the circuit is
-- deleted, so nobody else can take the address and have old links and embeds show their circuit instead.
-- Once the account is deleted too, only the address is left: then nobody can use it again.
create table "shared_addresses" (
  "id" text not null primary key,
  "user_id" text references "user" ("id") on delete set null
);

create index "shared_addresses_user_idx" on "shared_addresses" ("user_id");

-- circuits shared before this table existed; a picture, description or listing means it was shared once
insert into "shared_addresses" ("id", "user_id")
select "id", "user_id" from "circuits" where "shared" = 1 or "listed" = 1 or "image" = 1 or "description" <> '';
