-- A hidden post keeps its place but readers don't find it: taken down in the dashboard or with
-- `pnpm blog unpublish`. Publishing it again shows it.
alter table "blog_posts" add column "hidden" integer not null default 0;
