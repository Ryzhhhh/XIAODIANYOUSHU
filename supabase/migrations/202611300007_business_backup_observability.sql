-- Consistent owner-scoped business export and bounded, redacted error reports.
begin;
create function public.export_business_backup(p_shop_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare tables jsonb:='{}'; t text; rows jsonb; shop public.shops%rowtype; profile public.profiles%rowtype; receipts jsonb;
begin
  -- All transactional business writers use this same lock.
  perform private.rpc_lock_shop(p_shop_id);
  select * into strict shop from public.shops where id=p_shop_id;
  select * into strict profile from public.profiles where id=auth.uid();
  foreach t in array array['products','recipe_ingredients','product_components','orders','order_items','order_events','production_plans','production_adjustments','material_checks'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(r)),''[]''::jsonb) from public.%I r where shop_id=$1',t) into rows using p_shop_id;
    tables:=tables||jsonb_build_object(t,rows);
  end loop;
  select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) into receipts from private.mutation_requests r where shop_id=p_shop_id;
  return jsonb_build_object('schema_version',2,'exported_at',now(),'shop',to_jsonb(shop),'profile',to_jsonb(profile),'tables',tables,'request_receipts',receipts);
end $$;
revoke all on function public.export_business_backup(uuid) from public,anon;
grant execute on function public.export_business_backup(uuid) to authenticated;

create table private.merchant_error_reports (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  area text not null check(area in ('orders','products','production','materials','files','settings','profile','workspace','pricing')),
  code text not null check(code in ('network','timeout','conflict','quota','permission','validation','server','unknown')),
  created_at timestamptz not null default now()
);
alter table private.merchant_error_reports enable row level security;
revoke all on private.merchant_error_reports from public,anon,authenticated;
create index merchant_error_reports_shop_time on private.merchant_error_reports(shop_id,created_at);
create function public.report_merchant_error(p_shop_id uuid,p_area text,p_code text) returns uuid
language plpgsql security definer set search_path='' as $$
declare report_id uuid;
begin
  perform private.rpc_lock_shop(p_shop_id);
  if p_area not in ('orders','products','production','materials','files','settings','profile','workspace','pricing') or p_code not in ('network','timeout','conflict','quota','permission','validation','server','unknown') or p_area is null or p_code is null then raise exception 'Invalid diagnostic category' using errcode='22023'; end if;
  delete from private.merchant_error_reports where created_at<now()-interval '7 days';
  if (select count(*) from private.merchant_error_reports where shop_id=p_shop_id and created_at>now()-interval '15 minutes')>=5 then return null; end if;
  insert into private.merchant_error_reports(shop_id,owner_id,area,code) values(p_shop_id,auth.uid(),p_area,p_code) returning id into report_id;
  return report_id;
end $$;
revoke all on function public.report_merchant_error(uuid,text,text) from public,anon;
grant execute on function public.report_merchant_error(uuid,text,text) to authenticated;
commit;
