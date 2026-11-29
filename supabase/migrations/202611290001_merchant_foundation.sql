-- Merchant backend foundation. Apply only to the separate development project.
-- No demo customers or browser data are imported by this migration.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create function private.touch_record() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.created_at := old.created_at;
  new.updated_at := now();
  new.version := old.version + 1;
  return new;
end $$;
revoke all on function private.touch_record() from public, anon, authenticated;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 24),
  title text not null default '' check (char_length(title) <= 24),
  phone text not null default '' check (char_length(phone) <= 30),
  contact_email text not null default '' check (char_length(contact_email) <= 254),
  bio text not null default '' check (char_length(bio) <= 160),
  avatar_path text check (avatar_path is null or avatar_path like id::text || '/%'),
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  contact_name text not null default '' check (char_length(contact_name) <= 40),
  contact_phone text not null default '' check (char_length(contact_phone) <= 30),
  pickup_location text not null default '' check (char_length(pickup_location) <= 500),
  industry text not null default '' check (char_length(industry) <= 40),
  logo_path text check (logo_path is null or logo_path like id::text || '/%'),
  timezone text not null default 'Asia/Shanghai' check (timezone = 'Asia/Shanghai'),
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.shop_subscriptions (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  tier text not null default 'free' check (tier in ('free','plus','pro')),
  trial_started_at timestamptz not null default now(),
  trial_ends_at timestamptz not null default (now() + interval '5 days'),
  paid_until timestamptz,
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (trial_ends_at >= trial_started_at)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  description text not null default '' check (char_length(description) <= 500),
  emoji text not null default '' check (char_length(emoji) <= 16),
  kind text not null default 'standard' check (kind in ('standard','gift')),
  price_cents bigint not null check (price_cents between 0 and 100000000),
  batch_yield integer not null default 1 check (batch_yield between 1 and 9999),
  whole_batch boolean not null default true,
  packaging text not null default '' check (char_length(packaging) <= 100),
  photo_path text check (photo_path is null or photo_path like shop_id::text || '/%'),
  archived boolean not null default false,
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shop_id,id)
);

create table public.recipe_ingredients (
  shop_id uuid not null,
  product_id uuid not null,
  position integer not null check (position >= 0),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  grams numeric(14,3) not null check (grams > 0),
  primary key (shop_id,product_id,position),
  foreign key (shop_id,product_id) references public.products(shop_id,id) on delete cascade
);

create table public.product_components (
  shop_id uuid not null,
  gift_id uuid not null,
  component_id uuid not null,
  quantity integer not null check (quantity between 1 and 9999),
  primary key (shop_id,gift_id,component_id),
  foreign key (shop_id,gift_id) references public.products(shop_id,id) on delete cascade,
  foreign key (shop_id,component_id) references public.products(shop_id,id) on delete restrict,
  check (gift_id <> component_id)
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete restrict,
  request_id uuid not null,
  order_number text not null default ('XD' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,16))),
  customer_name text not null check (char_length(btrim(customer_name)) between 1 and 100),
  customer_phone text not null default '' check (char_length(customer_phone) <= 30),
  production_date date not null,
  delivery_date date not null,
  delivery_time time not null,
  delivery_method text not null check (delivery_method in ('pickup','delivery')),
  address text not null default '' check (char_length(address) <= 500),
  note text not null default '' check (char_length(note) <= 2000),
  confirmed boolean not null default false,
  stage smallint not null default 0 check (stage between 0 and 2),
  cancelled boolean not null default false,
  total_cents bigint not null check (total_cents between 0 and 1000000000000),
  paid_cents bigint not null default 0 check (paid_cents >= 0),
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shop_id,id), unique (shop_id,request_id), unique (shop_id,order_number),
  check (production_date <= delivery_date), check (paid_cents <= total_cents),
  check (delivery_method <> 'delivery' or char_length(btrim(address)) > 0),
  check (stage = 0 or confirmed)
);
create index orders_shop_delivery on public.orders(shop_id,delivery_date,delivery_time);
create index orders_shop_production on public.orders(shop_id,production_date) where confirmed and not cancelled;
create index products_shop_active on public.products(shop_id,created_at) where not archived;

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  order_id uuid not null,
  product_id uuid not null,
  quantity integer not null check (quantity between 1 and 9999),
  product_name text not null check (char_length(btrim(product_name)) between 1 and 100),
  unit_price_cents bigint not null check (unit_price_cents between 0 and 100000000),
  line_total_cents bigint generated always as (quantity::bigint * unit_price_cents) stored,
  product_snapshot jsonb not null check (jsonb_typeof(product_snapshot) = 'object'),
  position integer not null check (position >= 0),
  unique (shop_id,order_id,position),
  foreign key (shop_id,order_id) references public.orders(shop_id,id) on delete cascade,
  foreign key (shop_id,product_id) references public.products(shop_id,id) on delete restrict
);

create table public.order_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  order_id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type in ('created','updated','confirmed','packed','delivered','paid','cancelled')),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now(),
  foreign key (shop_id,order_id) references public.orders(shop_id,id) on delete restrict
);
create index order_events_order_time on public.order_events(shop_id,order_id,created_at);

create table public.production_plans (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete restrict,
  production_date date not null,
  revision integer not null check (revision > 0),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (shop_id,production_date,revision)
);

create table public.production_adjustments (
  shop_id uuid not null,
  product_id uuid not null,
  production_date date not null,
  quantity integer not null check (quantity between 0 and 100000000),
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (shop_id,product_id,production_date),
  foreign key (shop_id,product_id) references public.products(shop_id,id) on delete restrict
);

create table public.material_checks (
  shop_id uuid not null references public.shops(id) on delete cascade,
  production_date date not null,
  kind text not null check (kind in ('ingredient','packaging')),
  material_name text not null check (char_length(btrim(material_name)) between 1 and 100),
  available_quantity numeric(14,3) not null default 0 check (available_quantity >= 0),
  ready boolean not null default false,
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (shop_id,production_date,kind,material_name)
);

-- Explicitly scoped privileges: no anonymous business access, no direct client
-- writes to products, money, subscriptions, audit trails or immutable snapshots.
-- These writes will be provided through validated transactional RPCs next.
do $$
declare t text;
begin
  foreach t in array array['profiles','shops','shop_subscriptions','products','recipe_ingredients','product_components','orders','order_items','order_events','production_plans','production_adjustments','material_checks'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from public, anon, authenticated',t);
    execute format('grant select on table public.%I to authenticated',t);
    if t not in ('profiles','shops') then
      execute format('create policy shop_owner_read on public.%I for select to authenticated using (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = (select auth.uid())))',t);
    end if;
  end loop;
  foreach t in array array['profiles','shops','shop_subscriptions','products','orders','production_adjustments','material_checks'] loop
    execute format('create trigger touch_record before update on public.%I for each row execute function private.touch_record()',t);
  end loop;
end $$;

create policy own_profile_read on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy own_profile_insert on public.profiles for insert to authenticated with check (id = (select auth.uid()));
create policy own_profile_update on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
grant insert(id,display_name,title,phone,contact_email,bio,avatar_path), update(display_name,title,phone,contact_email,bio,avatar_path) on public.profiles to authenticated;

create policy owner_shop_read on public.shops for select to authenticated using (owner_id = (select auth.uid()));
create policy owner_shop_update on public.shops for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
grant update(name,contact_name,contact_phone,pickup_location,industry,logo_path) on public.shops to authenticated;

-- Provision one shop per verified owner. Owner and trial dates are server supplied.
create function public.create_shop(p_name text,p_contact_name text,p_pickup_location text,p_industry text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); existing uuid; result uuid;
begin
  if uid is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not exists (select 1 from auth.users where id = uid and email_confirmed_at is not null) then
    raise exception '请先完成邮箱验证' using errcode = '42501';
  end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 80
    or p_contact_name is null or char_length(btrim(p_contact_name)) not between 1 and 24
    or p_pickup_location is null or char_length(btrim(p_pickup_location)) not between 1 and 500
    or p_industry is null or char_length(p_industry) > 40 then
    raise exception '请检查店铺名称、店主称呼、自提地点和行业' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  select id into existing from public.shops where owner_id = uid;
  if existing is not null then return existing; end if;
  insert into public.profiles(id,display_name) values(uid,btrim(p_contact_name)) on conflict(id) do nothing;
  insert into public.shops(owner_id,name,contact_name,pickup_location,industry)
    values(uid,btrim(p_name),btrim(p_contact_name),btrim(p_pickup_location),btrim(p_industry)) returning id into result;
  insert into public.shop_subscriptions(shop_id) values(result);
  return result;
end $$;
revoke all on function public.create_shop(text,text,text,text) from public, anon, authenticated;
grant execute on function public.create_shop(text,text,text,text) to authenticated;

comment on table public.shops is 'Single owner per shop in phase one; client cannot change owner_id.';
comment on table public.orders is 'Server controlled totals; amounts use integer RMB cents. Writes require validated RPC.';
comment on table public.order_items is 'Historical price and recipe snapshots; never recalculate old prices from current products.';
comment on table public.shop_subscriptions is 'Server managed entitlement. Free after trial unless paid_until grants a subscription.';
comment on table public.production_plans is 'Immutable versioned production snapshots, generated by the backend.';
commit;
