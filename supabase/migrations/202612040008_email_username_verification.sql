begin;
-- The registry never exposes account email addresses to browser clients.
create table private.merchant_usernames (
  username text primary key check(username ~ '^[a-z0-9_一-鿿㐀-䶿]{3,24}$'),
  user_id uuid not null unique references auth.users(id) on delete cascade
);
alter table private.merchant_usernames enable row level security;
revoke all on private.merchant_usernames from public,anon,authenticated;
insert into private.merchant_usernames(username,user_id)
select raw_app_meta_data->>'username',id from auth.users
where raw_app_meta_data->>'account_type'='username';
create function private.sync_merchant_username() returns trigger
language plpgsql security definer set search_path='' as $$
declare name text:=new.raw_app_meta_data->>'username'; kind text:=new.raw_app_meta_data->>'account_type'; existing text;
begin
  if kind in ('username','email_username') then
    if name is null or name !~ '^[a-z0-9_一-鿿㐀-䶿]{3,24}$' then raise exception 'Invalid merchant identity' using errcode='22023'; end if;
    select username into existing from private.merchant_usernames where user_id=new.id;
    if existing is not null and existing<>name then raise exception 'Username is immutable' using errcode='22023'; end if;
    insert into private.merchant_usernames(username,user_id) values(name,new.id) on conflict(user_id) do nothing;
  end if;
  return new;
end $$;
revoke all on function private.sync_merchant_username() from public,anon,authenticated;
create trigger sync_merchant_username after insert or update of raw_app_meta_data on auth.users
for each row execute function private.sync_merchant_username();
create function public.resolve_merchant_username(p_username text) returns text
language sql stable security definer set search_path='' as $$
select u.email::text from private.merchant_usernames m join auth.users u on u.id=m.user_id where m.username=p_username
$$;
revoke all on function public.resolve_merchant_username(text) from public,anon,authenticated;
grant execute on function public.resolve_merchant_username(text) to service_role;
-- Isolated from the registration quota; failed logins cannot exhaust signups.
create function public.consume_username_login_attempt(p_ip_hash text,p_username_hash text)
returns boolean language plpgsql security definer set search_path='' as $$
declare k text; w timestamptz; maximum integer; used integer; now_at timestamptz:=clock_timestamp();
begin
  if p_ip_hash is null or p_username_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' or p_username_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid throttle input' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('username-login-limits',0));
  delete from private.username_registration_limits where window_start<now_at-interval '2 days';
  for k,w,maximum in select * from (values
    ('login:global',date_trunc('minute',now_at),100),
    ('login:ip:'||p_ip_hash,date_trunc('hour',now_at),60),
    ('login:user:'||p_username_hash,date_trunc('hour',now_at),20)
  ) v(bucket,window_start,maximum) loop
    select attempts into used from private.username_registration_limits where bucket=k and window_start=w;
    if coalesce(used,0)>=maximum then return false; end if;
  end loop;
  for k,w in select * from (values
    ('login:global',date_trunc('minute',now_at)),
    ('login:ip:'||p_ip_hash,date_trunc('hour',now_at)),
    ('login:user:'||p_username_hash,date_trunc('hour',now_at))
  ) v(bucket,window_start) loop
    insert into private.username_registration_limits values(k,w,1) on conflict(bucket,window_start) do update set attempts=private.username_registration_limits.attempts+1;
  end loop;
  return true;
end $$;
revoke all on function public.consume_username_login_attempt(text,text) from public,anon,authenticated;
grant execute on function public.consume_username_login_attempt(text,text) to service_role;
commit;
