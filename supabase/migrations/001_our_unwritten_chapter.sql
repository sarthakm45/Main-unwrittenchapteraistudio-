-- Our Unwritten Chapter — Free-Tier Supabase PostgreSQL Backend Schema
-- Run this once in your Supabase project: Dashboard -> SQL Editor -> New query -> Run.
--
-- Security model:
--   * Row Level Security (RLS) is ENABLED with NO policies for anon/authenticated roles.
--   * All browser clients remain strictly isolated from the database.
--   * Only the Express backend (using server-side SUPABASE_SERVICE_ROLE_KEY) reads/writes state.

create table if not exists public.ouc_store_snapshot (
  id text primary key check (id = 'primary'),
  schema_version integer not null default 1,
  payload jsonb not null,
  updated_at timestamptz not null default timezone('utc', now())
);

alter table public.ouc_store_snapshot enable row level security;

-- Explicitly revoke direct client access as defense in depth
revoke all on table public.ouc_store_snapshot from anon, authenticated;

-- Keep updated_at current on every upsert
create or replace function public.ouc_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := timezone('utc', now());
  return new;
end;
$$;

drop trigger if exists trg_ouc_store_snapshot_updated_at on public.ouc_store_snapshot;
create trigger trg_ouc_store_snapshot_updated_at
  before update on public.ouc_store_snapshot
  for each row
  execute function public.ouc_touch_updated_at();

-- Optional: Free-tier Supabase Storage bucket (private) for Story videos / Explore assets.
-- Uncomment and run only if you plan to move media files off server disk (free tier limit: 1 GB storage, 50 MB max file size).
-- insert into storage.buckets (id, name, public)
-- values ('ouc-media', 'ouc-media', false)
-- on conflict (id) do nothing;
