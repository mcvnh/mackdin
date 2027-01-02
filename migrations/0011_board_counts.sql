-- How many boards were made outside accounts: a number per day and place, and nothing about the board or
-- who made it (worker/boardCounts.ts). day is YYYY-MM-DD (UTC), or '' for boards from before the count began.
create table "board_counts" (
  "day" text not null,
  "place" text not null,
  "n" integer not null default 0,
  primary key ("day", "place")
);
