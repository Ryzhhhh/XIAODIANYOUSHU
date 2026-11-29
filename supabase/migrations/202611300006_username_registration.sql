begin;
create table private.username_registration_limits (
  bucket text not null,
  window_start timestamptz not null,
  attempts integer not null check(attempts>0),
  primary key(bucket,window_start)
);
alter table private.username_registration_limits enable row level security;
revoke all on table private.username_registration_limits from public,anon,authenticated;
-- Server-only limiter. No raw IPs, usernames or passwords are stored here.
create function public.consume_username_registration_attempt(p_ip_hash text,p_username_hash text)
returns boolean language plpgsql security definer set search_path='' as $$
declare k text; w timestamptz; maximum integer; used integer;
  now_at timestamptz:=clock_timestamp();
begin
  if p_ip_hash !~ '^[a-f0-9]{64}$' or p_username_hash !~ '^[a-f0-9]{64}$'
    or p_ip_hash is null or p_username_hash is null then raise exception 'Invalid throttle input' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('username-registration-limits',0));
  delete from private.username_registration_limits where window_start<now_at-interval '2 days';
  for k,w,maximum in select * from (values
    ('global:minute',date_trunc('minute',now_at),5),
    ('global:day',date_trunc('day',now_at at time zone 'UTC') at time zone 'UTC',50),
    ('ip:'||p_ip_hash,date_trunc('hour',now_at),10),
    ('username:'||p_username_hash,date_trunc('hour',now_at),5)
  ) v(bucket,window_start,maximum) loop
    select attempts into used from private.username_registration_limits where bucket=k and window_start=w;
    if coalesce(used,0)>=maximum then return false; end if;
  end loop;
  for k,w in select * from (values
    ('global:minute',date_trunc('minute',now_at)),
    ('global:day',date_trunc('day',now_at at time zone 'UTC') at time zone 'UTC'),
    ('ip:'||p_ip_hash,date_trunc('hour',now_at)),
    ('username:'||p_username_hash,date_trunc('hour',now_at))
  ) v(bucket,window_start) loop
    insert into private.username_registration_limits values(k,w,1)
      on conflict(bucket,window_start) do update set attempts=private.username_registration_limits.attempts+1;
  end loop;
  return true;
end $$;
revoke all on function public.consume_username_registration_attempt(text,text) from public,anon,authenticated;
grant execute on function public.consume_username_registration_attempt(text,text) to service_role;
-- A username identity is explicitly a server-provisioned account. Its reserved
-- internal email is an Auth implementation detail, not a verified contact email.
create or replace function public.create_shop(p_name text,p_contact_name text,p_pickup_location text,p_industry text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); existing uuid; result uuid;
begin
  if uid is null then raise exception '请先登录' using errcode = '42501'; end if;
  if not exists (select 1 from auth.users u where u.id=uid and (
      (u.raw_app_meta_data->>'account_type'='username'
        and u.raw_app_meta_data->>'username' ~ '^[a-z0-9_一-鿿㐀-䶿]{3,24}$'
        and u.email=encode(sha256(convert_to('xdys-username-v1:'||(u.raw_app_meta_data->>'username'),'UTF8')),'hex')||'@accounts.invalid')
      or (coalesce(u.raw_app_meta_data->>'account_type','')<>'username' and u.email_confirmed_at is not null and u.email not like '%@accounts.invalid')
    )) then
    raise exception '请先完成账号验证' using errcode = '42501';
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

commit;
