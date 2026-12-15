-- Never Fit Boring: shopper profiles and saved pieces.
-- Run once in the Supabase SQL editor. Each user can only read and write their own rows.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,      -- units, body measurements, fit preference
  theme text,
  updated_at timestamptz not null default now()
);

create table if not exists public.saved_pieces (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null,
  url text,
  garment jsonb not null,                         -- measurements as entered
  report jsonb not null,                          -- fit report when saved
  fits_me boolean not null default false,         -- owned and fits → comparison reference
  saved_at timestamptz not null default now()
);

create index if not exists saved_pieces_user_idx on public.saved_pieces (user_id, saved_at desc);

alter table public.profiles enable row level security;
alter table public.saved_pieces enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "own pieces" on public.saved_pieces;
create policy "own pieces" on public.saved_pieces
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.saved_pieces to authenticated;
