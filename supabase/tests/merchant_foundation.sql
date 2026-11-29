-- Run in SQL Editor as postgres. Fixtures live only inside this rolled-back
-- transaction: no real merchant accounts, email messages or passwords are used.
begin;
set local statement_timeout = '30s';
create temporary table foundation_results(test text primary key,result text not null);
grant select,insert on table foundation_results to authenticated;

insert into auth.users(id,email,role,aud,email_confirmed_at) values
 ('a7410000-0000-4000-8000-000000000001','foundation-a@example.invalid','authenticated','authenticated',now()),
 ('a7410000-0000-4000-8000-000000000002','foundation-b@example.invalid','authenticated','authenticated',now()),
 ('a7410000-0000-4000-8000-000000000003','foundation-unverified@example.invalid','authenticated','authenticated',null);

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a7410000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$
declare s uuid; repeated uuid;
begin
  s := public.create_shop('验收店 A','验收 A','测试自提点 A','烘焙');
  repeated := public.create_shop('重复请求','验收 A','测试自提点 A','烘焙');
  if s <> repeated or (select count(*) from public.shops) <> 1 then raise exception 'Shop provisioning is not idempotent'; end if;
  if not exists(select 1 from public.shop_subscriptions where shop_id=s and tier='free' and paid_until is null and trial_ends_at=trial_started_at+interval '5 days') then raise exception 'Trial not created by server'; end if;
  insert into foundation_results values('01 verified owner provisioning and repeat request','PASS');
end $$;
select set_config('request.jwt.claims','{"sub":"a7410000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select public.create_shop('验收店 B','验收 B','测试自提点 B','咖啡');
select set_config('request.jwt.claims','{"sub":"a7410000-0000-4000-8000-000000000003","role":"authenticated"}',true);
do $$
begin
  begin
    perform public.create_shop('未验证店','未验证','测试自提点','');
    raise exception 'Unverified account created a shop';
  exception when insufficient_privilege then null; end;
  insert into foundation_results values('02 unverified owner cannot create shop','PASS');
end $$;
reset role;

-- Seed one record per shop in every remaining business table as the migration
-- owner, solely to exercise both positive access and negative tenant isolation.
do $$
declare r record; p uuid; gift uuid; o uuid;
begin
  for r in select id,owner_id from public.shops where owner_id in ('a7410000-0000-4000-8000-000000000001'::uuid,'a7410000-0000-4000-8000-000000000002'::uuid) loop
    insert into public.products(shop_id,name,price_cents) values(r.id,'测试商品',1200) returning id into p;
    insert into public.products(shop_id,name,price_cents,kind) values(r.id,'测试礼盒',2400,'gift') returning id into gift;
    insert into public.recipe_ingredients values(r.id,p,0,'测试面粉',300);
    insert into public.product_components values(r.id,gift,p,2);
    insert into public.orders(shop_id,request_id,customer_name,production_date,delivery_date,delivery_time,delivery_method,total_cents)
      values(r.id,gen_random_uuid(),'虚构测试客户',current_date,current_date,'12:00','pickup',1200) returning id into o;
    insert into public.order_items(shop_id,order_id,product_id,quantity,product_name,unit_price_cents,product_snapshot,position)
      values(r.id,o,p,1,'测试商品',1200,'{}',0);
    insert into public.order_events(shop_id,order_id,actor_id,event_type) values(r.id,o,r.owner_id,'created');
    insert into public.production_plans(shop_id,production_date,revision,snapshot,created_by) values(r.id,current_date,1,'{}',r.owner_id);
    insert into public.production_adjustments(shop_id,product_id,production_date,quantity) values(r.id,p,current_date,1);
    insert into public.material_checks(shop_id,production_date,kind,material_name) values(r.id,current_date,'ingredient','测试面粉');
  end loop;
end $$;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a7410000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$
declare t text; n bigint; expected bigint;
begin
  foreach t in array array['profiles','shops','shop_subscriptions','products','recipe_ingredients','product_components','orders','order_items','order_events','production_plans','production_adjustments','material_checks'] loop
    expected := case when t='products' then 2 else 1 end;
    execute format('select count(*) from public.%I',t) into n;
    if n <> expected then raise exception 'Tenant A isolation failed on %: % rows',t,n; end if;
  end loop;
  insert into foundation_results values('03 owner A can only read A across all 12 tables','PASS');
  update public.profiles set display_name='更新的 A' where id=auth.uid();
  if not exists(select 1 from public.profiles where display_name='更新的 A' and version=2) then raise exception 'Own profile write or version failed'; end if;
  insert into foundation_results values('04 owner can update own profile with server version','PASS');
  begin
    update public.shops set owner_id='a7410000-0000-4000-8000-000000000002';
    raise exception 'Owner reassignment was allowed';
  exception when insufficient_privilege then null; end;
  insert into foundation_results values('05 owner reassignment is denied','PASS');
  begin
    update public.shop_subscriptions set tier='pro',paid_until=now()+interval '1 year';
    raise exception 'Client upgraded subscription';
  exception when insufficient_privilege then null; end;
  insert into foundation_results values('06 client cannot self-upgrade plan or extend trial','PASS');
  begin
    update public.orders set total_cents=1;
    raise exception 'Direct amount change allowed';
  exception when insufficient_privilege then null; end;
  begin
    update public.order_items set unit_price_cents=1;
    raise exception 'Direct line item price change allowed';
  exception when insufficient_privilege then null; end;
  begin
    update public.order_events set details='{"forged":true}';
    raise exception 'Audit log was mutable';
  exception when insufficient_privilege then null; end;
  insert into foundation_results values('07 direct money and audit writes are denied','PASS');
  begin
    insert into public.profiles(id,display_name) values('a7410000-0000-4000-8000-000000000003','冒充他人');
    raise exception 'Cross-user profile insertion allowed';
  exception when insufficient_privilege then null; end;
  insert into foundation_results values('08 cross-user profile write is denied','PASS');
end $$;
select set_config('request.jwt.claims','{"sub":"a7410000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$
declare t text; n bigint; expected bigint;
begin
  foreach t in array array['profiles','shops','shop_subscriptions','products','recipe_ingredients','product_components','orders','order_items','order_events','production_plans','production_adjustments','material_checks'] loop
    expected := case when t='products' then 2 else 1 end;
    execute format('select count(*) from public.%I',t) into n;
    if n <> expected then raise exception 'Tenant B isolation failed on %',t; end if;
  end loop;
  if (select display_name from public.profiles) <> '验收 B' then raise exception 'B can see modified A'; end if;
  insert into foundation_results values('09 owner B isolation independently verified','PASS');
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claims','{"role":"anon"}',true);
do $$
declare t text;
begin
  foreach t in array array['profiles','shops','shop_subscriptions','products','recipe_ingredients','product_components','orders','order_items','order_events','production_plans','production_adjustments','material_checks'] loop
    begin
      execute format('select * from public.%I limit 1',t);
      raise exception 'Anonymous business access allowed on %',t;
    exception when insufficient_privilege then null; end;
  end loop;
  begin
    perform public.create_shop('匿名店','匿名','测试自提点','');
    raise exception 'Anonymous user could execute provisioning RPC';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
insert into foundation_results values('10 anonymous access to all tables and shop provisioning denied','PASS');

-- Composite foreign keys must reject cross-shop relationships even for callers
-- with elevated table privileges, before any API writes are introduced.
do $$
declare sa uuid; sb uuid; pa uuid; pb uuid; oa uuid; t text; enabled boolean;
begin
  select id into sa from public.shops where owner_id='a7410000-0000-4000-8000-000000000001';
  select id into sb from public.shops where owner_id='a7410000-0000-4000-8000-000000000002';
  select id into pa from public.products where shop_id=sa and kind='standard';
  select id into pb from public.products where shop_id=sb and kind='standard';
  select id into oa from public.orders where shop_id=sa;
  begin
    insert into public.order_items(shop_id,order_id,product_id,quantity,product_name,unit_price_cents,product_snapshot,position)
      values(sa,oa,pb,1,'跨店商品',1200,'{}',1);
    raise exception 'Cross-shop item foreign key accepted';
  exception when foreign_key_violation then null; end;
  insert into foundation_results values('11 cross-shop order product reference denied','PASS');
  begin
    update public.orders set paid_cents=total_cents+1 where id=oa;
    raise exception 'Overpaid amount accepted';
  exception when check_violation then null; end;
  begin
    update public.products set price_cents=-1 where id=pa;
    raise exception 'Negative price accepted';
  exception when check_violation then null; end;
  insert into foundation_results values('12 invalid monetary values denied by constraints','PASS');
  foreach t in array array['profiles','shops','shop_subscriptions','products','recipe_ingredients','product_components','orders','order_items','order_events','production_plans','production_adjustments','material_checks'] loop
    select relrowsecurity into enabled from pg_class where oid=format('public.%I',t)::regclass;
    if enabled is distinct from true then raise exception 'RLS not enabled: %',t; end if;
  end loop;
  insert into foundation_results values('13 all 12 tables have RLS enabled','PASS');
end $$;
select test,result from foundation_results order by test;
rollback;
