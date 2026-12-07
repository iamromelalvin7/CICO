-- CICO schema for Neon (Postgres 17). Safe to re-run.
--
-- The browser never talks to the database. Only the server functions in api/ connect, with
-- DATABASE_URL, after checking the device's sync token (api/_lib/auth.ts). Rows are never
-- hard-deleted; deleted_at marks a soft delete so a delete made offline still reaches other
-- devices.

create table if not exists categories (
  id                uuid primary key,
  name              text not null,
  color_or_icon     text not null,
  is_default        boolean not null default false,
  created_at        timestamptz not null,
  -- Set by the device on every change; last write wins.
  updated_at        timestamptz not null,
  deleted_at        timestamptz,
  -- Set by the server on every accepted write; devices pull rows newer than their cursor.
  -- Device clocks can disagree, so they are never used for pulling.
  server_updated_at timestamptz not null default clock_timestamp()
);

create table if not exists transactions (
  id                uuid primary key,
  amount            numeric(14, 2) not null check (amount > 0),
  direction         text not null check (direction in ('income', 'expense')),
  category_id       uuid not null references categories (id),
  description       text not null default '',
  occurred_at       timestamptz not null,
  created_at        timestamptz not null,
  updated_at        timestamptz not null,
  deleted_at        timestamptz,
  server_updated_at timestamptz not null default clock_timestamp()
);

-- Settings shared by every device, one row per key. Holds the PIN hash ("pin"), which only
-- the server reads: it is never sent back to a device that hasn't unlocked.
create table if not exists settings (
  key               text primary key,
  value             jsonb not null,
  updated_at        timestamptz not null,
  server_updated_at timestamptz not null default clock_timestamp()
);

-- Wrong PIN attempts, for the lockout in api/_lib/auth.ts. One row per attempt; old rows are
-- pruned on each check.
create table if not exists pin_attempts (
  id         bigint generated always as identity primary key,
  ok         boolean not null,
  at         timestamptz not null default now()
);

create index if not exists categories_server_updated_at_idx
  on categories (server_updated_at, id);
create index if not exists transactions_server_updated_at_idx
  on transactions (server_updated_at, id);
create index if not exists pin_attempts_at_idx on pin_attempts (at);

-- Last write wins: an incoming row only replaces the stored one if its updated_at is newer.
-- Older or identical writes (a stale offline edit, a retried push) are skipped silently.
create or replace function cico_last_write_wins()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' and new.updated_at <= old.updated_at then
    return null;
  end if;
  new.server_updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists categories_last_write_wins on categories;
create trigger categories_last_write_wins
  before insert or update on categories
  for each row execute function cico_last_write_wins();

drop trigger if exists transactions_last_write_wins on transactions;
create trigger transactions_last_write_wins
  before insert or update on transactions
  for each row execute function cico_last_write_wins();

drop trigger if exists settings_last_write_wins on settings;
create trigger settings_last_write_wins
  before insert or update on settings
  for each row execute function cico_last_write_wins();
