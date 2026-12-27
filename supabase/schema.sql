-- CP Five Star Smart Manager — Supabase Postgres Schema & Row Level Security (RLS)
-- Run this entire script in your Supabase project's SQL Editor (Dashboard -> SQL Editor -> New query).
-- Safe to re-run: uses IF NOT EXISTS and DROP POLICY IF EXISTS.

-- 1. User profiles & roles (linked to Supabase Auth)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  email text not null default '',
  role text not null default 'staff' check (role in ('owner', 'staff')),
  outlet text not null default 'any',
  active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Helper functions for RLS (SECURITY DEFINER avoids recursive policy checks)
create or replace function public.is_active_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'owner' and active = true
  );
$$;

create or replace function public.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and active = true
  );
$$;

create or replace function public.my_outlet()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select outlet from public.profiles where id = auth.uid()), 'any');
$$;

-- Automatically create a profile row on sign-up.
-- SECURITY: The VERY FIRST user ever registered becomes active owner;
-- every subsequent user starts as inactive staff awaiting owner approval.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  user_count integer;
begin
  select count(*) into user_count from public.profiles;
  insert into public.profiles (id, email, full_name, role, outlet, active)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email, 'user'), '@', 1)),
    case when user_count = 0 then 'owner' else 'staff' end,
    'any',
    case when user_count = 0 then true else false end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 2. Main owner collections (JSONB documents matching app store structure)
create table if not exists public.shop_docs (
  col text not null check (col in ('products', 'drinks', 'supplies', 'sales', 'purchases', 'counts', 'settings', 'audit')),
  id text not null,
  outlet text not null default 'all',
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  primary key (col, id)
);

create index if not exists idx_shop_docs_col on public.shop_docs (col);
create index if not exists idx_shop_docs_outlet on public.shop_docs (col, outlet);

alter table public.shop_docs enable row level security;

-- 3. Staff submissions inbox (staff can insert only; owner reviews/imports/rejects)
create table if not exists public.staff_submissions (
  id text primary key,
  type text not null check (type in ('sale', 'purchase')),
  outlet text not null,
  entry_date date not null,
  staff_name text not null default '',
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'imported', 'rejected')),
  submitted_by uuid not null references auth.users (id) on delete cascade,
  reviewed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists idx_staff_sub_status on public.staff_submissions (status, created_at desc);

alter table public.staff_submissions enable row level security;

-- 4. Sanitized catalog view for staff (NEVER exposes buy prices / costs / profit!)
create or replace view public.staff_catalog as
select
  col,
  id,
  case
    when col = 'products' then jsonb_build_object(
      'id', id,
      'name', data->>'name',
      'ppk', coalesce((data->>'ppk')::numeric, 1),
      'spk', coalesce((data->>'spk')::numeric, 0),
      'spc', coalesce((data->>'spc')::numeric, 0),
      'minPk', coalesce((data->>'minPk')::numeric, 0),
      'active', coalesce((data->>'active')::boolean, true)
    )
    when col = 'drinks' then jsonb_build_object(
      'id', id,
      'name', data->>'name',
      'sell', coalesce((data->>'sell')::numeric, 0),
      'minQty', coalesce((data->>'minQty')::numeric, 0),
      'active', coalesce((data->>'active')::boolean, true)
    )
    else jsonb_build_object(
      'id', id,
      'name', data->>'name'
    )
  end as item
from public.shop_docs
where col in ('products', 'drinks', 'supplies');

-- 5. RLS Policies

-- profiles
drop policy if exists "profiles_select_self_or_owner" on public.profiles;
create policy "profiles_select_self_or_owner" on public.profiles
  for select using (id = auth.uid() or public.is_active_owner());

drop policy if exists "profiles_owner_update" on public.profiles;
create policy "profiles_owner_update" on public.profiles
  for update using (public.is_active_owner()) with check (public.is_active_owner());

drop policy if exists "profiles_owner_delete" on public.profiles;
create policy "profiles_owner_delete" on public.profiles
  for delete using (public.is_active_owner());

-- shop_docs (OWNER ONLY — staff never read sales, profit, costs, or buy rates!)
drop policy if exists "shop_docs_owner_all" on public.shop_docs;
create policy "shop_docs_owner_all" on public.shop_docs
  for all using (public.is_active_owner()) with check (public.is_active_owner());

-- staff_submissions
drop policy if exists "staff_sub_select_own_or_owner" on public.staff_submissions;
create policy "staff_sub_select_own_or_owner" on public.staff_submissions
  for select using (submitted_by = auth.uid() or public.is_active_owner());

drop policy if exists "staff_sub_insert_active_staff" on public.staff_submissions;
create policy "staff_sub_insert_active_staff" on public.staff_submissions
  for insert with check (
    public.is_active_staff()
    and submitted_by = auth.uid()
    and status = 'pending'
    and (public.my_outlet() = 'any' or outlet = public.my_outlet())
  );

drop policy if exists "staff_sub_owner_update" on public.staff_submissions;
create policy "staff_sub_owner_update" on public.staff_submissions
  for update using (public.is_active_owner()) with check (public.is_active_owner());

drop policy if exists "staff_sub_owner_delete" on public.staff_submissions;
create policy "staff_sub_owner_delete" on public.staff_submissions
  for delete using (public.is_active_owner());

-- 6. Grants for authenticated clients
grant select on public.staff_catalog to authenticated;
grant select, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.shop_docs to authenticated;
grant select, insert, update, delete on public.staff_submissions to authenticated;

-- 7. Enable Realtime replication for live multi-device sync
do $$
begin
  begin
    alter publication supabase_realtime add table public.shop_docs;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.staff_submissions;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.profiles;
  exception when duplicate_object then null;
  end;
end $$;
