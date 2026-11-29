-- Run as postgres in the development SQL Editor. All fixtures are rolled back.
begin;
set local statement_timeout='45s';
create temporary table rpc_results(test text primary key,result text not null);
create temporary table rpc_context(key text primary key,value jsonb not null);
grant select,insert,update on rpc_results,rpc_context to authenticated;
create function pg_temp.expect_error(stmt text,wanted text,label text) returns void
language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlstate<>wanted then raise exception '%: expected %, got %: %',label,wanted,sqlstate,sqlerrm; end if;
    insert into rpc_results values(label,'PASS'); return;
  end;
  raise exception '%: invalid request was accepted',label;
end $$;
insert into auth.users(id,email,role,aud,email_confirmed_at) values
 ('a7420000-0000-4000-8000-000000000001','rpc-a@example.invalid','authenticated','authenticated',now()),
 ('a7420000-0000-4000-8000-000000000002','rpc-b@example.invalid','authenticated','authenticated',now());
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a7420000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$
declare s uuid; p jsonb;
begin
  s:=public.create_shop('RPC验收B','验收B','虚构自提点B','咖啡');
  p:=public.save_product(s,gen_random_uuid(),'{"name":"B店商品","price_cents":1900}');
  insert into rpc_context values('shop_b',to_jsonb(s)),('product_b',p);
end $$;
select set_config('request.jwt.claims','{"sub":"a7420000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$
declare s uuid; req uuid:=gen_random_uuid(); p jsonb; replay jsonb; gift jsonb; extra_product jsonb; extra_gift jsonb; order_body jsonb; o jsonb; r jsonb; original jsonb;
begin
  s:=public.create_shop('RPC验收A','验收A','虚构自提点A','烘焙');
  insert into rpc_context values('shop_a',to_jsonb(s));
  p:=public.save_product(s,req,'{"name":"原味司康","price_cents":1200,"batch_yield":12,"whole_batch":true,"recipe":[{"name":"面粉","grams":300}]}');
  replay:=public.save_product(s,req,'{"name":"原味司康","price_cents":1200,"batch_yield":12,"whole_batch":true,"recipe":[{"name":"面粉","grams":300}]}');
  if p<>replay or (select count(*) from public.products)<>1 then raise exception 'Product retry duplicated data'; end if;
  insert into rpc_results values('01 product save and retry are idempotent','PASS');
  perform pg_temp.expect_error(format('select public.save_product(%L,%L,%L::jsonb)',s,req,'{"name":"被更换的请求","price_cents":1}'),'22023','02 request ID cannot be reused for a different payload');
  gift:=public.save_product(s,gen_random_uuid(),jsonb_build_object('name','双枚礼盒','kind','gift','price_cents',2200,'components',jsonb_build_array(jsonb_build_object('product_id',p->>'id','quantity',2))));
  if jsonb_array_length(gift->'components')<>1 then raise exception 'Gift expansion not saved'; end if;
  insert into rpc_results values('03 Plus recipes and gifts save with owned components','PASS');
  extra_product:=public.save_product(s,gen_random_uuid(),'{"name":"归档边界单品","price_cents":100}');
  extra_gift:=public.save_product(s,gen_random_uuid(),jsonb_build_object('name','归档边界礼盒','kind','gift','price_cents',100,'components',jsonb_build_array(jsonb_build_object('product_id',extra_product->>'id','quantity',1))));
  extra_gift:=public.save_product(s,gen_random_uuid(),jsonb_build_object('id',extra_gift->>'id','name','归档边界礼盒','price_cents',100,'archived',true),1);
  perform pg_temp.expect_error(format('select public.save_product(%L,%L,%L::jsonb,1)',s,gen_random_uuid(),jsonb_build_object('id',extra_product->>'id','name','不允许变成嵌套礼盒','kind','gift','price_cents',100,'components',jsonb_build_array(jsonb_build_object('product_id',p->>'id','quantity',1)))),'22023','31 referenced single product cannot become nested gift');
  extra_product:=public.save_product(s,gen_random_uuid(),jsonb_build_object('id',extra_product->>'id','name','归档边界单品','price_cents',100,'archived',true),1);
  perform pg_temp.expect_error(format('select public.save_product(%L,%L,%L::jsonb,2)',s,gen_random_uuid(),jsonb_build_object('id',extra_gift->>'id','name','归档边界礼盒','price_cents',100,'archived',false)),'22023','32 reactivating gift with archived component rejected');

  perform pg_temp.expect_error(format('select public.save_product(%L,%L,%L::jsonb)',s,gen_random_uuid(),jsonb_build_object('name','跨店礼盒','kind','gift','price_cents',2000,'components',jsonb_build_array(jsonb_build_object('product_id',(select value->>'id' from rpc_context where key='product_b'),'quantity',1)))),'22023','04 cross-shop gift component rejected');
  perform pg_temp.expect_error(format('select public.save_product(%L,%L,%L::jsonb)',s,gen_random_uuid(),jsonb_build_object('name','嵌套礼盒','kind','gift','price_cents',2000,'components',jsonb_build_array(jsonb_build_object('product_id',gift->>'id','quantity',1)))),'22023','05 nested gift and cyclic recipe risk rejected');
  perform pg_temp.expect_error(format('select public.save_product(%L,%L,%L::jsonb,%s)',s,gen_random_uuid(),jsonb_build_object('id',p->>'id','name','无效配方','price_cents',999,'recipe',jsonb_build_array(jsonb_build_object('name','面粉','grams',0))),1),'22023','06 failed product edit rolls back atomically');
  if not exists(select 1 from public.products where id=(p->>'id')::uuid and version=1 and price_cents=1200) then raise exception 'Failed product edit changed data'; end if;
  order_body:=jsonb_build_object('customer_name','虚构顾客','production_date',current_date,'delivery_date',current_date,'delivery_time','12:00','delivery_method','pickup',
    'paid_cents',0,'confirmed',false,'items',jsonb_build_array(jsonb_build_object('product_id',p->>'id','quantity',2)));
  req:=gen_random_uuid(); o:=public.save_order(s,req,order_body); replay:=public.save_order(s,req,order_body);
  if o<>replay or (o->>'total_cents')::bigint<>2400 or (select count(*) from public.orders)<>1 or (select count(*) from public.order_events)<>1 then raise exception 'Order retry or total failed'; end if;
  insert into rpc_results values('07 order total calculated by server and retry saved once','PASS');
  perform pg_temp.expect_error(format('select public.save_order(%L,%L,%L::jsonb)',s,gen_random_uuid(),order_body||'{"total_cents":1}'),'22023','08 client cannot override order total');
  perform pg_temp.expect_error(format('select public.save_order(%L,%L,%L::jsonb)',s,gen_random_uuid(),order_body||jsonb_build_object('items',jsonb_build_array(jsonb_build_object('product_id',p->>'id','quantity',1,'unit_price_cents',1)))),'22023','09 client cannot override line item price');
  perform pg_temp.expect_error(format('select public.save_order(%L,%L,%L::jsonb)',s,gen_random_uuid(),order_body||jsonb_build_object('items',jsonb_build_array(jsonb_build_object('product_id',(select value->>'id' from rpc_context where key='product_b'),'quantity',1)))),'42501','10 cross-shop order item rejected');
  perform pg_temp.expect_error(format('select public.save_order(%L,%L,%L::jsonb)',s,gen_random_uuid(),order_body||'{"paid_cents":2401}'),'22023','11 overpayment rejected');
  perform pg_temp.expect_error(format('select public.save_order(%L,%L,%L::jsonb)',s,gen_random_uuid(),order_body||jsonb_build_object('items',jsonb_build_array(jsonb_build_object('product_id',p->>'id','quantity',0)))),'22023','12 invalid item quantity rejected');
  p:=public.save_product(s,gen_random_uuid(),jsonb_build_object('id',p->>'id','name','原味司康','price_cents',2000),1);
  perform pg_temp.expect_error(format('select public.save_product(%L,%L,%L::jsonb,%s)',s,gen_random_uuid(),jsonb_build_object('id',p->>'id','name','旧设备提交','price_cents',1),1),'40001','13 stale product version cannot overwrite new version');
  o:=public.change_order_status(s,gen_random_uuid(),(o->>'id')::uuid,'confirm',1);
  perform pg_temp.expect_error(format('select public.change_order_status(%L,%L,%L,%L,1)',s,gen_random_uuid(),o->>'id','pack'),'40001','14 stale order version cannot overwrite new version');
  perform pg_temp.expect_error(format('select public.change_order_status(%L,%L,%L,%L,2)',s,gen_random_uuid(),o->>'id','deliver'),'22023','15 delivery requires packaging first');
  req:=gen_random_uuid(); r:=public.change_order_status(s,req,(o->>'id')::uuid,'pack',2); replay:=public.change_order_status(s,req,(o->>'id')::uuid,'pack',2);
  if r<>replay or (select count(*) from public.order_events)<>3 then raise exception 'Repeated status operation changed history'; end if;
  o:=r;
  insert into rpc_results values('16 repeated status command does not duplicate audit history','PASS');
  perform pg_temp.expect_error(format('select public.change_order_status(%L,%L,%L,%L,3)',s,gen_random_uuid(),o->>'id','deliver'),'22023','17 unpaid delivery needs explicit acknowledgement');
  o:=public.change_order_status(s,gen_random_uuid(),(o->>'id')::uuid,'deliver',3,'{"acknowledge_unpaid":true}');
  if (o->>'stage')::integer<>2 or (o->>'paid_cents')::bigint<>0 then raise exception 'Delivery incorrectly changed payment'; end if;
  insert into rpc_results values('18 delivery records status without inventing payment','PASS');
  original:=order_body||jsonb_build_object('id',o->>'id','confirmed',true);
  perform pg_temp.expect_error(format('select public.save_order(%L,%L,%L::jsonb,4)',s,gen_random_uuid(),original),'22023','19 delivered order needs explicit reopening before edit');
  o:=public.save_order(s,gen_random_uuid(),original||'{"reopen_for_edit":true}',4);
  if (o->>'total_cents')::bigint<>2400 or (o->>'stage')::integer<>0 or not exists(select 1 from public.order_events where event_type='updated' and details->'previous_order'->>'stage'='2') then raise exception 'Historical price or reopen audit lost'; end if;
  insert into rpc_results values('20 edits retain old sale price and preserve prior delivery history','PASS');
  r:=public.save_order(s,gen_random_uuid(),order_body);
  if (r->>'total_cents')::bigint<>4000 then raise exception 'New order did not use current catalog price'; end if;
  r:=public.change_order_status(s,gen_random_uuid(),(r->>'id')::uuid,'record_payment',1,'{"paid_cents":4000}');
  if (r->>'paid_cents')::bigint<>4000 then raise exception 'Manual payment record failed'; end if;
  r:=public.change_order_status(s,gen_random_uuid(),(r->>'id')::uuid,'cancel',2);
  if (r->>'cancelled')::boolean is not true or (public.get_shop_access(s)->>'monthly_order_count')::integer<>2 then raise exception 'Cancellation incorrectly reset quota'; end if;
  insert into rpc_results values('21 payment and cancellation audited without refund or quota reset','PASS');
  insert into rpc_context values('product_a',p),('gift_a',gift),('order_a',o),('order_body',order_body);
end $$;
reset role;
-- Expire the trial as a database administrator; merchants cannot do this.
update public.shop_subscriptions set trial_started_at=now()-interval '6 days',trial_ends_at=now()-interval '1 day'
 where shop_id=(select (value#>>'{}')::uuid from rpc_context where key='shop_a');
set local role authenticated;
do $$
declare s uuid:=(select (value#>>'{}')::uuid from rpc_context where key='shop_a'); p jsonb:=(select value from rpc_context where key='product_a');
 o jsonb:=(select value from rpc_context where key='order_a'); body jsonb:=(select value from rpc_context where key='order_body');
begin
  if public.get_shop_access(s)->>'tier'<>'free' then raise exception 'Expired trial not downgraded'; end if;
  perform pg_temp.expect_error(format('select public.save_product(%L,%L,%L::jsonb,%s)',s,gen_random_uuid(),jsonb_build_object('id',p->>'id','name','改配方','price_cents',2000,'recipe','[]'::jsonb),p->>'version'),'42501','22 expired trial cannot edit Plus recipes');
  perform pg_temp.expect_error(format('select public.save_order(%L,%L,%L::jsonb)',s,gen_random_uuid(),body||jsonb_build_object('items',jsonb_build_array(jsonb_build_object('product_id',(select value->>'id' from rpc_context where key='gift_a'),'quantity',1)))),'42501','23 Free plan cannot create new gift orders');
  o:=public.change_order_status(s,gen_random_uuid(),(o->>'id')::uuid,'pack',5);
  o:=public.change_order_status(s,gen_random_uuid(),(o->>'id')::uuid,'deliver',6,'{"acknowledge_unpaid":true}');
  if (o->>'stage')::integer<>2 then raise exception 'Downgrade blocked existing delivery'; end if;
  insert into rpc_results values('24 downgrade retains existing order fulfillment','PASS');
end $$;
reset role;
do $$
declare s uuid:=(select (value#>>'{}')::uuid from rpc_context where key='shop_a'); n integer; existing integer;
begin
  select count(*) into existing from public.products where shop_id=s and not archived;
  for n in 1..(10-existing) loop insert into public.products(shop_id,name,price_cents) values(s,'额度测试商品'||n,100); end loop;
  select count(*) into existing from public.orders where shop_id=s;
  for n in 1..(80-existing) loop
    insert into public.orders(shop_id,request_id,customer_name,production_date,delivery_date,delivery_time,delivery_method,total_cents,cancelled)
      values(s,gen_random_uuid(),'虚构额度订单',current_date,current_date,'12:00','pickup',0,true);
  end loop;
end $$;
set local role authenticated;
do $$
declare s uuid:=(select (value#>>'{}')::uuid from rpc_context where key='shop_a'); p public.products%rowtype; r jsonb;
begin
  perform pg_temp.expect_error(format('select public.save_product(%L,%L,%L::jsonb)',s,gen_random_uuid(),'{"name":"超额商品","price_cents":100}'),'54000','25 Free product limit is enforced by server');
  perform pg_temp.expect_error(format('select public.save_order(%L,%L,%L::jsonb)',s,gen_random_uuid(),(select value from rpc_context where key='order_body')),'54000','26 Free monthly order limit counts cancelled orders');
  select * into p from public.products where shop_id=s and name='额度测试商品1';
  perform public.save_product(s,gen_random_uuid(),jsonb_build_object('id',p.id,'name',p.name,'price_cents',p.price_cents,'archived',true),p.version);
  r:=public.save_product(s,gen_random_uuid(),'{"name":"补充商品","price_cents":100}');
  if (public.get_shop_access(s)->>'product_count')::integer<>10 then raise exception 'Archive did not free active product slot'; end if;
  insert into rpc_results values('27 archived product releases its active quota slot','PASS');
end $$;
select set_config('request.jwt.claims','{"sub":"a7420000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$
declare s uuid:=(select (value#>>'{}')::uuid from rpc_context where key='shop_a');
begin
  perform pg_temp.expect_error(format('select public.get_shop_access(%L)',s),'42501','28 other merchant cannot inspect shop entitlement');
  perform pg_temp.expect_error(format('select public.save_order(%L,%L,%L::jsonb)',s,gen_random_uuid(),(select value from rpc_context where key='order_body')),'42501','29 other merchant cannot call shop write API');
end $$;
reset role;
set local role anon;
do $$
begin
  if has_function_privilege('anon','public.get_shop_access(uuid)','execute') or
     has_function_privilege('anon','public.save_product(uuid,uuid,jsonb,bigint)','execute') or
     has_function_privilege('anon','public.save_order(uuid,uuid,jsonb,bigint)','execute') or
     has_function_privilege('anon','public.change_order_status(uuid,uuid,uuid,text,bigint,jsonb)','execute') then
    raise exception 'Anonymous execute privilege granted';
  end if;
end $$;
reset role;
insert into rpc_results values('30 all merchant APIs reject anonymous execution','PASS');
select test,result from rpc_results order by test;
rollback;
