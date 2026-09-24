-- 门店 SKU 容量协作工作台 · Supabase 初始化脚本
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role text not null default 'viewer' check (role in ('admin','editor','viewer')),
  created_at timestamptz not null default now()
);

create table if not exists public.stores (
  id text primary key,
  code text not null,
  name text not null,
  name_zh text,
  province text not null default '待维护',
  city text not null default '待维护',
  manager text,
  store_type text,
  total_area numeric not null default 0,
  selling_area numeric not null default 0,
  active boolean not null default true,
  genders jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);

create unique index if not exists stores_code_name_key on public.stores(code, name);

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'stores' and column_name = 'region')
     and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'stores' and column_name = 'province') then
    alter table public.stores rename column region to province;
  end if;
end $$;

alter table public.stores add column if not exists name_zh text;
update public.stores set name_zh = name where name_zh is null or name_zh = '';

create table if not exists public.fixtures (
  id text primary key,
  category text not null,
  label text not null,
  display_name text not null,
  sort_order integer not null default 0,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists public.capacity_rules (
  id text primary key,
  fixture_id text not null references public.fixtures(id) on delete cascade,
  spring numeric not null check (spring >= 0),
  fall numeric not null check (fall >= 0),
  version integer not null default 1,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists public.zones (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  gender text not null check (gender in ('W','M')),
  name text not null,
  updated_at timestamptz not null default now(),
  unique(store_id, gender, name)
);

create table if not exists public.fixture_counts (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  gender text not null check (gender in ('W','M')),
  zone text not null,
  fixture_id text not null references public.fixtures(id),
  quantity integer not null default 0 check (quantity >= 0),
  updated_at timestamptz not null default now(),
  updated_by text,
  unique(store_id, gender, zone, fixture_id)
);

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  record_id text not null,
  operation text not null,
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default now(),
  payload jsonb
);

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.write_audit_log() returns trigger language plpgsql security definer as $$
begin
  if tg_op = 'DELETE' then
    insert into public.audit_log(table_name, record_id, operation, payload)
    values (tg_table_name, old.id, tg_op, to_jsonb(old));
    return old;
  end if;
  insert into public.audit_log(table_name, record_id, operation, payload)
  values (tg_table_name, new.id, tg_op, to_jsonb(new));
  return new;
end;
$$;

do $$
declare table_name text;
begin
  foreach table_name in array array['stores','fixtures','capacity_rules','zones','fixture_counts'] loop
    execute format('drop trigger if exists touch_updated_at on public.%I', table_name);
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function public.touch_updated_at()', table_name);
    execute format('drop trigger if exists write_audit_log on public.%I', table_name);
    execute format('create trigger write_audit_log after insert or update or delete on public.%I for each row execute function public.write_audit_log()', table_name);
  end loop;
end $$;

alter table public.profiles enable row level security;
alter table public.stores enable row level security;
alter table public.fixtures enable row level security;
alter table public.capacity_rules enable row level security;
alter table public.zones enable row level security;
alter table public.fixture_counts enable row level security;
alter table public.audit_log enable row level security;

create or replace function public.current_role() returns text language sql stable security definer as $$
  select coalesce((select role from public.profiles where id = auth.uid()), 'viewer');
$$;

do $$
declare table_name text;
begin
  foreach table_name in array array['stores','fixtures','capacity_rules','zones','fixture_counts'] loop
    execute format('drop policy if exists authenticated_read on public.%I', table_name);
    execute format('create policy authenticated_read on public.%I for select to authenticated using (true)', table_name);
  end loop;
end $$;

create policy editors_write_counts on public.fixture_counts for all to authenticated
  using (public.current_role() in ('admin','editor'))
  with check (public.current_role() in ('admin','editor'));
create policy editors_write_zones on public.zones for all to authenticated
  using (public.current_role() in ('admin','editor'))
  with check (public.current_role() in ('admin','editor'));
create policy admins_write_stores on public.stores for all to authenticated
  using (public.current_role() = 'admin') with check (public.current_role() = 'admin');
create policy admins_write_fixtures on public.fixtures for all to authenticated
  using (public.current_role() = 'admin') with check (public.current_role() = 'admin');
create policy admins_write_rules on public.capacity_rules for all to authenticated
  using (public.current_role() = 'admin') with check (public.current_role() = 'admin');
create policy users_read_own_profile on public.profiles for select to authenticated using (id = auth.uid());
create policy admins_manage_profiles on public.profiles for all to authenticated
  using (public.current_role() = 'admin') with check (public.current_role() = 'admin');

-- 首位管理员需要在 Authentication 创建用户后手工插入：
-- insert into public.profiles(id, display_name, role)
-- values ('AUTH_USER_UUID', '管理员', 'admin');
