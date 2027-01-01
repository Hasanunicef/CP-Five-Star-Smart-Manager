-- CP Five Star Smart Manager — Hardened Supabase Postgres Schema & RLS (v2.0)
-- Includes: Super Admin granular section & outlet permissions, POS orders collection,
-- sanitized staff_catalog table, staff_submissions inbox, and Realtime sync.

-- 0. Private schema for internal RLS helper functions (not exposed via Data API)
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

-- 1. User profiles & roles (linked to Supabase Auth)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  email text not null default '',
  role text not null default 'staff' check (role in ('owner', 'staff')),
  outlet text not null default 'any',
  outlets text[] not null default array['any']::text[],
  permissions jsonb not null default '["pos","sales","purchase","stock"]'::jsonb,
  active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Upgrade existing installations cleanly
alter table public.profiles add column if not exists outlets text[] not null default array['any']::text[];
alter table public.profiles add column if not exists permissions jsonb not null default '["pos","sales","purchase","stock"]'::jsonb;

alter table public.profiles enable row level security;

-- Internal SECURITY DEFINER helpers (live in private schema, include auth.uid() checks)
create or replace function private.is_active_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'owner' and active = true
  );
$$;

create or replace function private.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and active = true
  );
$$;

create or replace function private.my_outlet()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select outlet from public.profiles where id = (select auth.uid())), 'any');
$$;

create or replace function private.has_perm(p_perm text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid())
      and active = true
      and (role = 'owner' or coalesce(permissions, '[]'::jsonb) ? p_perm)
  );
$$;

create or replace function private.can_access_outlet(p_outlet text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid())
      and active = true
      and (
        role = 'owner'
        or 'any' = any(coalesce(outlets, array[outlet]))
        or outlet = 'any'
        or p_outlet = any(coalesce(outlets, array[outlet]))
        or outlet = p_outlet
      )
  );
$$;

revoke all on function private.is_active_owner() from public, anon;
revoke all on function private.is_active_staff() from public, anon;
revoke all on function private.my_outlet() from public, anon;
revoke all on function private.has_perm(text) from public, anon;
revoke all on function private.can_access_outlet(text) from public, anon;
grant execute on function private.is_active_owner() to authenticated;
grant execute on function private.is_active_staff() to authenticated;
grant execute on function private.my_outlet() to authenticated;
grant execute on function private.has_perm(text) to authenticated;
grant execute on function private.can_access_outlet(text) to authenticated;

-- Auto-create profile on signup:
-- FIRST user ever registered becomes active owner (Super Admin); subsequent users wait as inactive staff.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  user_count integer;
begin
  perform pg_advisory_xact_lock(88421001);
  select count(*) into user_count from public.profiles;
  insert into public.profiles (id, email, full_name, role, outlet, outlets, permissions, active)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), split_part(coalesce(new.email, 'user'), '@', 1)),
    case when user_count = 0 then 'owner' else 'staff' end,
    'any',
    array['any']::text[],
    case when user_count = 0
      then '["dash","pos","sales","purchase","stock","outlook","records","setup","staff"]'::jsonb
      else '["pos","sales","purchase","stock"]'::jsonb
    end,
    case when user_count = 0 then true else false end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function private.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure private.handle_new_user();

-- 2. Main collections (includes 'pos' orders alongside sales/purchases/counts)
create table if not exists public.shop_docs (
  col text not null check (col in ('products', 'drinks', 'supplies', 'sales', 'purchases', 'counts', 'pos', 'settings', 'audit')),
  id text not null,
  outlet text not null default 'all',
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  primary key (col, id)
);

-- Upgrade existing check constraint safely
alter table public.shop_docs drop constraint if exists shop_docs_col_check;
alter table public.shop_docs add constraint shop_docs_col_check
  check (col in ('products', 'drinks', 'supplies', 'sales', 'purchases', 'counts', 'pos', 'settings', 'audit'));

create index if not exists idx_shop_docs_col on public.shop_docs (col);
create index if not exists idx_shop_docs_outlet on public.shop_docs (col, outlet);
create index if not exists idx_shop_docs_updated_by on public.shop_docs (updated_by);

alter table public.shop_docs enable row level security;

-- 3. Sanitized catalog table for staff (populated by trigger — NEVER exposes buy prices, costs, or profit!)
create table if not exists public.staff_catalog (
  col text not null check (col in ('products', 'drinks', 'supplies')),
  id text not null,
  item jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (col, id)
);

alter table public.staff_catalog enable row level security;

create or replace function private.sync_staff_catalog()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (tg_op = 'DELETE') then
    if old.col in ('products', 'drinks', 'supplies') then
      delete from public.staff_catalog where col = old.col and id = old.id;
    end if;
    return old;
  end if;

  if new.col = 'products' then
    insert into public.staff_catalog (col, id, item, updated_at)
    values (
      new.col, new.id,
      jsonb_build_object(
        'id', new.id,
        'name', new.data->>'name',
        'ppk', coalesce((new.data->>'ppk')::numeric, 1),
        'spk', coalesce((new.data->>'spk')::numeric, 0),
        'spc', coalesce((new.data->>'spc')::numeric, 0),
        'minPk', coalesce((new.data->>'minPk')::numeric, 0),
        'active', coalesce((new.data->>'active')::boolean, true)
      ),
      now()
    )
    on conflict (col, id) do update set item = excluded.item, updated_at = excluded.updated_at;
  elsif new.col = 'drinks' then
    insert into public.staff_catalog (col, id, item, updated_at)
    values (
      new.col, new.id,
      jsonb_build_object(
        'id', new.id,
        'name', new.data->>'name',
        'sell', coalesce((new.data->>'sell')::numeric, 0),
        'minQty', coalesce((new.data->>'minQty')::numeric, 0),
        'active', coalesce((new.data->>'active')::boolean, true)
      ),
      now()
    )
    on conflict (col, id) do update set item = excluded.item, updated_at = excluded.updated_at;
  elsif new.col = 'supplies' then
    insert into public.staff_catalog (col, id, item, updated_at)
    values (
      new.col, new.id,
      jsonb_build_object('id', new.id, 'name', new.data->>'name'),
      now()
    )
    on conflict (col, id) do update set item = excluded.item, updated_at = excluded.updated_at;
  end if;

  return new;
end;
$$;

revoke all on function private.sync_staff_catalog() from public, anon, authenticated;

drop trigger if exists trg_sync_staff_catalog on public.shop_docs;
create trigger trg_sync_staff_catalog
  after insert or update or delete on public.shop_docs
  for each row execute procedure private.sync_staff_catalog();

-- 4. Staff submissions inbox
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
create index if not exists idx_staff_sub_submitted_by on public.staff_submissions (submitted_by);
create index if not exists idx_staff_sub_reviewed_by on public.staff_submissions (reviewed_by);

alter table public.staff_submissions enable row level security;

-- 5. RLS Policies (explicit TO authenticated + granular permissions & outlet scoping)

-- profiles
drop policy if exists "profiles_select_self_or_owner" on public.profiles;
create policy "profiles_select_self_or_owner" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or private.is_active_owner());

drop policy if exists "profiles_owner_update" on public.profiles;
create policy "profiles_owner_update" on public.profiles
  for update to authenticated
  using (private.is_active_owner())
  with check (private.is_active_owner());

drop policy if exists "profiles_owner_delete" on public.profiles;
create policy "profiles_owner_delete" on public.profiles
  for delete to authenticated
  using (private.is_active_owner());

-- shop_docs:
-- Super Admin / Owner has full access.
-- Active Staff can ONLY read/write 'pos' orders for their assigned outlet(s) if granted 'pos' permission,
-- and can ONLY read/insert 'counts' if granted 'stock' permission.
-- Buy costs, profit, settings, sales, purchases, and audit remain strictly protected unless owner!
drop policy if exists "shop_docs_owner_all" on public.shop_docs;
create policy "shop_docs_owner_all" on public.shop_docs
  for all to authenticated
  using (private.is_active_owner())
  with check (private.is_active_owner());

drop policy if exists "shop_docs_staff_pos_select" on public.shop_docs;
create policy "shop_docs_staff_pos_select" on public.shop_docs
  for select to authenticated
  using (col = 'pos' and private.has_perm('pos') and private.can_access_outlet(outlet));

drop policy if exists "shop_docs_staff_pos_insert" on public.shop_docs;
create policy "shop_docs_staff_pos_insert" on public.shop_docs
  for insert to authenticated
  with check (col = 'pos' and private.has_perm('pos') and private.can_access_outlet(outlet));

drop policy if exists "shop_docs_staff_pos_update" on public.shop_docs;
create policy "shop_docs_staff_pos_update" on public.shop_docs
  for update to authenticated
  using (col = 'pos' and private.has_perm('pos') and private.can_access_outlet(outlet))
  with check (col = 'pos' and private.has_perm('pos') and private.can_access_outlet(outlet));

drop policy if exists "shop_docs_staff_counts_select" on public.shop_docs;
create policy "shop_docs_staff_counts_select" on public.shop_docs
  for select to authenticated
  using (col = 'counts' and private.has_perm('stock') and private.can_access_outlet(outlet));

drop policy if exists "shop_docs_staff_counts_insert" on public.shop_docs;
create policy "shop_docs_staff_counts_insert" on public.shop_docs
  for insert to authenticated
  with check (col = 'counts' and private.has_perm('stock') and private.can_access_outlet(outlet));

-- Allow staff to read basic non-sensitive settings (outlets list & POS config only)
drop policy if exists "shop_docs_staff_public_settings" on public.shop_docs;
create policy "shop_docs_staff_public_settings" on public.shop_docs
  for select to authenticated
  using (col = 'settings' and id in ('outlets', 'pos') and private.is_active_staff());

-- staff_catalog (read-only sanitized menu for active staff/owner)
drop policy if exists "staff_catalog_read_active" on public.staff_catalog;
create policy "staff_catalog_read_active" on public.staff_catalog
  for select to authenticated
  using (private.is_active_staff());

-- staff_submissions
drop policy if exists "staff_sub_select_own_or_owner" on public.staff_submissions;
create policy "staff_sub_select_own_or_owner" on public.staff_submissions
  for select to authenticated
  using (submitted_by = (select auth.uid()) or private.is_active_owner());

drop policy if exists "staff_sub_insert_active_staff" on public.staff_submissions;
create policy "staff_sub_insert_active_staff" on public.staff_submissions
  for insert to authenticated
  with check (
    private.is_active_staff()
    and submitted_by = (select auth.uid())
    and status = 'pending'
    and private.can_access_outlet(outlet)
    and ((type = 'sale' and private.has_perm('sales')) or (type = 'purchase' and private.has_perm('purchase')))
  );

drop policy if exists "staff_sub_owner_update" on public.staff_submissions;
create policy "staff_sub_owner_update" on public.staff_submissions
  for update to authenticated
  using (private.is_active_owner())
  with check (private.is_active_owner());

drop policy if exists "staff_sub_owner_delete" on public.staff_submissions;
create policy "staff_sub_owner_delete" on public.staff_submissions
  for delete to authenticated
  using (private.is_active_owner());

-- 6. Explicit grants (no anon access to business tables)
revoke all on public.profiles from anon;
revoke all on public.shop_docs from anon;
revoke all on public.staff_catalog from anon;
revoke all on public.staff_submissions from anon;

grant select on public.staff_catalog to authenticated;
grant select, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.shop_docs to authenticated;
grant select, insert, update, delete on public.staff_submissions to authenticated;

-- 7. Enable Realtime replication for live multi-device sync
do $$
begin
  begin alter publication supabase_realtime add table public.shop_docs; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.staff_submissions; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.profiles; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.staff_catalog; exception when duplicate_object then null; end;
end $$;
