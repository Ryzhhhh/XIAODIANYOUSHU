-- Transaction-only fixtures: no live accounts or orders are retained.
begin;
set local statement_timeout='45s';
create temporary table production_results(test text primary key,result text not null);
create temporary table production_context(key text primary key,value jsonb not null);
grant select,insert,update on production_results,production_context to authenticated;
create function pg_temp.assert_production(ok boolean,label text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception '% failed',label; end if;
 insert into production_results values(label,'PASS');
end $$;
create function pg_temp.expect_production_error(stmt text,wanted text,label text) returns void language plpgsql as $$
begin
 begin execute stmt;
 exception when others then
   if sqlstate<>wanted then raise exception '%: wanted %, got %: %',label,wanted,sqlstate,sqlerrm; end if;
   insert into production_results values(label,'PASS'); return;
 end;
 raise exception '% unexpectedly accepted',label;
end $$;
insert into auth.users(id,email,role,aud,email_confirmed_at) values
 ('a7430000-0000-4000-8000-000000000001','production-a@example.invalid','authenticated','authenticated',now()),
 ('a7430000-0000-4000-8000-000000000002','production-b@example.invalid','authenticated','authenticated',now());
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a7430000-0000-4000-8000-000000000002","role":"authenticated"}',true);
insert into production_context values('shop_b',to_jsonb(public.create_shop('制作验收B','验收B','虚构地点B','咖啡')));
select set_config('request.jwt.claims','{"sub":"a7430000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$
declare s uuid; p1 jsonb; p2 jsonb; p3 jsonb; gift jsonb; b jsonb; o1 jsonb; o2 jsonb; o jsonb;
 data jsonb; preview jsonb; line jsonb; mat jsonb; row jsonb; plan1 jsonb; plan2 jsonb; adjust jsonb; checkrow jsonb;
 request uuid; replay jsonb; fp text; oldfp text; d date:=current_date;
begin
 s:=public.create_shop('制作验收A','验收A','虚构地点A','烘焙');
 p1:=public.save_product(s,gen_random_uuid(),'{"name":"整批司康","price_cents":1200,"batch_yield":12,"whole_batch":true,"packaging":"袋","recipe":[{"name":"面粉","grams":300},{"name":"黄油","grams":90}]}');
 p2:=public.save_product(s,gen_random_uuid(),'{"name":"按需饼干","price_cents":1000,"batch_yield":10,"whole_batch":false,"packaging":"袋","recipe":[{"name":"面粉","grams":100},{"name":"鸡蛋","grams":40}]}');
 p3:=public.save_product(s,gen_random_uuid(),'{"name":"待补配方蛋糕","price_cents":9800,"batch_yield":1,"whole_batch":true,"packaging":"蛋糕盒"}');
 gift:=public.save_product(s,gen_random_uuid(),jsonb_build_object('name','混合礼盒','price_cents',3800,'kind','gift','packaging','礼盒','components',
   jsonb_build_array(jsonb_build_object('product_id',p1->>'id','quantity',2),jsonb_build_object('product_id',p2->>'id','quantity',1))));
 b:=jsonb_build_object('customer_name','虚构制作顾客','production_date',d,'delivery_date',d,'delivery_time','12:00','delivery_method','pickup','paid_cents',0,'confirmed',true);
 o1:=public.save_order(s,gen_random_uuid(),b||jsonb_build_object('items',jsonb_build_array(jsonb_build_object('product_id',p1->>'id','quantity',13),
   jsonb_build_object('product_id',p2->>'id','quantity',3),jsonb_build_object('product_id',p3->>'id','quantity',1))));
 o2:=public.save_order(s,gen_random_uuid(),b||jsonb_build_object('items',jsonb_build_array(jsonb_build_object('product_id',gift->>'id','quantity',2))));
 perform public.save_order(s,gen_random_uuid(),b||jsonb_build_object('confirmed',false,'items',jsonb_build_array(jsonb_build_object('product_id',p1->>'id','quantity',7))));
 o:=public.save_order(s,gen_random_uuid(),b||jsonb_build_object('items',jsonb_build_array(jsonb_build_object('product_id',p1->>'id','quantity',9))));
 perform public.change_order_status(s,gen_random_uuid(),(o->>'id')::uuid,'cancel',1);
 perform public.save_order(s,gen_random_uuid(),b||jsonb_build_object('production_date',d+1,'delivery_date',d+1,'items',jsonb_build_array(jsonb_build_object('product_id',p1->>'id','quantity',11))));
 preview:=public.get_production_preview(s,d); data:=preview->'preview';
 perform pg_temp.assert_production((data->'totals'->>'order_count')::integer=2 and (data->'totals'->>'demand')::integer=23,'01 confirmed orders only; cancelled pending and other dates excluded');
 select r into line from jsonb_array_elements(data->'rows') r where r->>'product_id'=p1->>'id';
 perform pg_temp.assert_production((line->>'need')::integer=17 and (line->>'made')::integer=24 and (line->>'batches')::numeric=2,'02 gift expansion and whole batch rounding');
 select r into line from jsonb_array_elements(data->'rows') r where r->>'product_id'=p2->>'id';
 perform pg_temp.assert_production((line->>'need')::integer=5 and (line->>'made')::integer=5 and (line->>'batches')::numeric=0.5,'03 proportional production does not round up to full batch');
 perform pg_temp.assert_production((select (r->>'required_quantity')::numeric=650 from jsonb_array_elements(data->'ingredients') r where r->>'name'='面粉') and
   (select (r->>'required_quantity')::numeric=180 from jsonb_array_elements(data->'ingredients') r where r->>'name'='黄油'),'04 ingredients aggregate by planned yield');
 perform pg_temp.assert_production((select (r->>'required_quantity')::numeric=16 from jsonb_array_elements(data->'packaging') r where r->>'name'='袋') and
   (select (r->>'required_quantity')::numeric=2 from jsonb_array_elements(data->'packaging') r where r->>'name'='礼盒'),'05 packaging uses sold units not surplus or gift inner units');
 perform pg_temp.assert_production(jsonb_array_length(data->'missing_recipes')=1 and data->'missing_recipes'->0->>'product_id'=p3->>'id','06 missing recipe is reported without invented ingredients');
 oldfp:=data->>'fingerprint';
 gift:=public.save_product(s,gen_random_uuid(),jsonb_build_object('id',gift->>'id','name','混合礼盒','price_cents',3800,'components',
   jsonb_build_array(jsonb_build_object('product_id',p1->>'id','quantity',3),jsonb_build_object('product_id',p2->>'id','quantity',2))),1);
 perform pg_temp.assert_production(public.get_production_preview(s,d)->'preview'->>'fingerprint'=oldfp,'07 sold gift composition is retained after catalog changes');
 perform pg_temp.expect_production_error(format('select public.save_product(%L,%L,%L::jsonb,1)',s,gen_random_uuid(),jsonb_build_object('id',p3->>'id','name','错误转换','price_cents',9800,'kind','gift',
   'components',jsonb_build_array(jsonb_build_object('product_id',p1->>'id','quantity',1)))),'22023','08 product kind cannot change after creation');
 perform pg_temp.expect_production_error(format('select public.set_production_quantity(%L,%L,%L,%L,16)',s,gen_random_uuid(),d,p1->>'id'),'22023','09 production cannot be below required demand');
 perform pg_temp.expect_production_error(format('select public.set_production_quantity(%L,%L,%L,%L,18)',s,gen_random_uuid(),d,p1->>'id'),'22023','10 full batch adjustment must be an exact multiple');
 request:=gen_random_uuid(); adjust:=public.set_production_quantity(s,request,d,(p1->>'id')::uuid,36);
 replay:=public.set_production_quantity(s,request,d,(p1->>'id')::uuid,36);
 perform pg_temp.assert_production(adjust=replay and (adjust->>'version')::integer=1,'11 repeated production adjustment is idempotent');
 perform pg_temp.expect_production_error(format('select public.set_production_quantity(%L,%L,%L,%L,48,0)',s,gen_random_uuid(),d,p1->>'id'),'40001','12 stale adjustment version is rejected');
 perform pg_temp.expect_production_error(format('select public.generate_production_plan(%L,%L,%L,0,%L)',s,gen_random_uuid(),d,oldfp),'40001','13 generation rejects an outdated preview');
 preview:=public.get_production_preview(s,d); data:=preview->'preview'; fp:=data->>'fingerprint';
 request:=gen_random_uuid(); plan1:=public.generate_production_plan(s,request,d,0,fp); replay:=public.generate_production_plan(s,request,d,0,fp);
 perform pg_temp.assert_production(plan1=replay and (select count(*) from public.production_plans)=1,'14 plan generation retry creates one immutable revision');
 perform pg_temp.expect_production_error(format('select public.generate_production_plan(%L,%L,%L,0,%L)',s,gen_random_uuid(),d,fp),'40001','15 stale head revision cannot overwrite a newer plan');
 perform pg_temp.assert_production((plan1->'snapshot'->'ingredients' @> '[{"name":"面粉","required_quantity":950}]') and public.get_production_preview(s,d)->>'changed'='false','16 saved plan contains calculated materials and matches preview');
 mat:=public.get_materials(s,d);
 request:=gen_random_uuid(); checkrow:=public.save_material_check(s,request,d,'ingredient','面粉',100,true,null,fp);
 replay:=public.save_material_check(s,request,d,'ingredient','面粉',100,true,null,fp);
 mat:=public.get_materials(s,d); select r into row from jsonb_array_elements(mat->'rows') r where r->>'name'='面粉';
 perform pg_temp.assert_production(checkrow=replay and row->>'ready'='true' and (row->>'suggested_quantity')::numeric=850,'17 material checks persist and retry once');
 perform public.save_material_check(s,gen_random_uuid(),d,'ingredient','黄油',999,false,null,fp);
 mat:=public.get_materials(s,d);
 perform pg_temp.assert_production((select (r->>'suggested_quantity')::numeric=0 from jsonb_array_elements(mat->'rows') r where r->>'name'='黄油'),'18 suggested shortage never drops below zero');
 perform pg_temp.expect_production_error(format('select public.save_material_check(%L,%L,%L,%L,%L,-1,false,null,%L)',s,gen_random_uuid(),d,'ingredient','面粉',fp),'22023','19 negative available quantity rejected');
 perform pg_temp.expect_production_error(format('select public.save_material_check(%L,%L,%L,%L,%L,0.5,false,null,%L)',s,gen_random_uuid(),d,'packaging','袋',fp),'22023','20 fractional packaging count rejected');
 perform pg_temp.expect_production_error(format('select public.save_material_check(%L,%L,%L,%L,%L,100,true,0,%L)',s,gen_random_uuid(),d,'ingredient','面粉',fp),'40001','21 stale material check version rejected');
 perform pg_temp.expect_production_error(format('select public.save_material_check(%L,%L,%L,%L,%L,100,true,1,%L)',s,gen_random_uuid(),d,'ingredient','面粉','outdated'),'40001','22 stale material requirements rejected');
 perform pg_temp.expect_production_error(format('select public.save_material_check(%L,%L,%L,%L,%L,0,false,null,%L)',s,gen_random_uuid(),d,'ingredient','不存在的物料',fp),'42501','23 arbitrary material insertion rejected');
 o1:=public.save_order(s,gen_random_uuid(),b||jsonb_build_object('id',o1->>'id','items',jsonb_build_array(jsonb_build_object('product_id',p1->>'id','quantity',49),
   jsonb_build_object('product_id',p2->>'id','quantity',3),jsonb_build_object('product_id',p3->>'id','quantity',1))),1);
 preview:=public.get_production_preview(s,d); data:=preview->'preview';
 perform pg_temp.assert_production(preview->>'changed'='true' and preview->'quantity_changes' @> jsonb_build_array(jsonb_build_object('product_id',p1->>'id','previous',17,'current',53)),'24 changed order generates a production quantity difference');
 select r into line from jsonb_array_elements(data->'rows') r where r->>'product_id'=p1->>'id';
 perform pg_temp.assert_production((line->>'made')::integer=60 and line->>'adjustment_normalized'='true','25 old manual yield is raised safely after demand increases');
 mat:=public.get_materials(s,d); select r into row from jsonb_array_elements(mat->'rows') r where r->>'name'='面粉';
 perform pg_temp.assert_production(row->>'ready'='false' and row->>'needs_recheck'='true' and (row->>'required_quantity')::numeric=1550,'26 changed requirements invalidate an old ready check');
 mat:=public.get_materials(s,d,(plan1->>'id')::uuid);
 perform pg_temp.assert_production(mat->>'plan_changed'='true' and (select (r->>'required_quantity')::numeric=950 from jsonb_array_elements(mat->'rows') r where r->>'name'='面粉'),'27 pinned plan materials stay unchanged and show stale-plan warning');
 perform pg_temp.assert_production((select snapshot=plan1->'snapshot' from public.production_plans where id=(plan1->>'id')::uuid),'28 original plan snapshot is not overwritten');
 fp:=data->>'fingerprint';
 perform public.save_material_check(s,gen_random_uuid(),d,'ingredient','面粉',1550,true,1,fp);
 plan2:=public.generate_production_plan(s,gen_random_uuid(),d,1,fp);
 perform pg_temp.assert_production((plan2->>'revision')::integer=2 and (select count(*) from public.production_plans)=2,'29 new plan is an additional revision');
 p3:=public.save_product(s,gen_random_uuid(),jsonb_build_object('id',p3->>'id','name','待补配方蛋糕','price_cents',9800,'recipe',jsonb_build_array(jsonb_build_object('name','奶油','grams',100))),1);
 preview:=public.get_production_preview(s,d); data:=preview->'preview';
 perform pg_temp.assert_production(preview->>'changed'='true' and preview->'quantity_changes'='[]'::jsonb and data->'missing_recipes'='[]'::jsonb and data->'ingredients' @> '[{"name":"奶油","required_quantity":100}]','30 recipe change flags a difference even when demand stays equal');
 fp:=data->>'fingerprint'; p1:=public.save_product(s,gen_random_uuid(),jsonb_build_object('id',p1->>'id','name','整批司康','price_cents',1300),1);
 o2:=public.change_order_status(s,gen_random_uuid(),(o2->>'id')::uuid,'record_payment',1,jsonb_build_object('paid_cents',(o2->>'total_cents')::bigint));
 o2:=public.change_order_status(s,gen_random_uuid(),(o2->>'id')::uuid,'pack',2);
 o2:=public.change_order_status(s,gen_random_uuid(),(o2->>'id')::uuid,'deliver',3);
 perform pg_temp.assert_production(public.get_production_preview(s,d)->'preview'->>'fingerprint'=fp,'31 price payment and delivery status do not invalidate a production list');
 perform public.change_order_status(s,gen_random_uuid(),(o1->>'id')::uuid,'cancel',2);
 perform public.change_order_status(s,gen_random_uuid(),(o2->>'id')::uuid,'cancel',4);
 preview:=public.get_production_preview(s,d); data:=preview->'preview';
 plan2:=public.generate_production_plan(s,gen_random_uuid(),d,2,data->>'fingerprint');
 perform pg_temp.assert_production((plan2->>'revision')::integer=3 and data->'rows'='[]'::jsonb,'32 cancellation of all orders can produce an empty replacement revision');
 preview:=public.get_production_preview(s,d+2);
 perform pg_temp.expect_production_error(format('select public.generate_production_plan(%L,%L,%L,0,%L)',s,gen_random_uuid(),d+2,preview->'preview'->>'fingerprint'),'22023','33 no initial empty plan can be generated');
 perform pg_temp.expect_production_error(format('select public.get_materials(%L,%L,%L)',s,d+1,plan1->>'id'),'42501','34 plan date mismatch is rejected');
 insert into production_context values('shop_a',to_jsonb(s)),('product_a',p1),('plan_a',plan1),('fingerprint',to_jsonb(fp));
end $$;
reset role;
update public.shop_subscriptions set trial_started_at=now()-interval '6 days',trial_ends_at=now()-interval '1 day'
 where shop_id=(select (value#>>'{}')::uuid from production_context where key='shop_a');
set local role authenticated;
do $$
declare s uuid:=(select (value#>>'{}')::uuid from production_context where key='shop_a'); p jsonb:=(select value from production_context where key='product_a'); plan jsonb:=(select value from production_context where key='plan_a'); m jsonb;
begin
 perform pg_temp.expect_production_error(format('select public.get_production_preview(%L,current_date)',s),'42501','35 expired trial cannot compute a new Plus plan');
 perform pg_temp.expect_production_error(format('select public.set_production_quantity(%L,%L,current_date,%L,60,1)',s,gen_random_uuid(),p->>'id'),'42501','36 expired trial cannot change planned yield');
 m:=public.get_materials(s,current_date,(plan->>'id')::uuid);
 perform pg_temp.assert_production(m->>'plan_id'=plan->>'id' and jsonb_array_length(m->'rows')>0,'37 expired trial retains read access to existing plan materials');
 perform pg_temp.expect_production_error(format('select public.save_material_check(%L,%L,current_date,%L,%L,100,true,2,%L,%L)',s,gen_random_uuid(),'ingredient','面粉',m->>'fingerprint',plan->>'id'),'42501','38 expired trial cannot edit Plus material records');
end $$;
select set_config('request.jwt.claims','{"sub":"a7430000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$
declare s uuid:=(select (value#>>'{}')::uuid from production_context where key='shop_a'); b uuid:=(select (value#>>'{}')::uuid from production_context where key='shop_b'); p jsonb:=(select value from production_context where key='plan_a');
begin
 perform pg_temp.expect_production_error(format('select public.get_production_preview(%L,current_date)',s),'42501','39 other merchant cannot read production preview');
 perform pg_temp.expect_production_error(format('select public.get_materials(%L,current_date,%L)',b,p->>'id'),'42501','40 other merchant cannot read a saved plan by guessing its ID');
end $$;
reset role;
set local role anon;
do $$
begin
 if has_function_privilege('anon','public.get_production_preview(uuid,date)','execute') or
 has_function_privilege('anon','public.set_production_quantity(uuid,uuid,date,uuid,integer,bigint)','execute') or
 has_function_privilege('anon','public.generate_production_plan(uuid,uuid,date,integer,text)','execute') or
 has_function_privilege('anon','public.get_materials(uuid,date,uuid)','execute') or
 has_function_privilege('anon','public.save_material_check(uuid,uuid,date,text,text,numeric,boolean,bigint,text,uuid)','execute') then raise exception 'Anonymous execution allowed'; end if;
end $$;
reset role;
insert into production_results values('41 anonymous users cannot execute any production material API','PASS');
select test,result from production_results order by test;
rollback;
