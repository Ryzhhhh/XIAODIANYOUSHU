-- Evaluate the INSTALLED Storage policy expressions on transaction-local mirrors.
-- Never INSERT/UPDATE/DELETE storage.objects or real Storage metadata in this test.
-- Actual uploads, downloads, signatures, MIME and size enforcement need later API tests.
begin;
set local statement_timeout='45s';
create temporary table storage_results(test text primary key,result text not null);
create temporary table storage_context(key text primary key,value jsonb not null);
create temporary table objects(id uuid primary key default gen_random_uuid(),bucket_id text not null,name text not null,owner_id text,metadata jsonb default '{}'::jsonb);
create temporary table buckets(id text primary key,public boolean not null default false);
alter table pg_temp.objects enable row level security;
alter table pg_temp.buckets enable row level security;
grant select,insert,update,delete on storage_results,storage_context,objects,buckets to anon,authenticated;
create function pg_temp.assert_storage(ok boolean,label text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception '% failed',label; end if;
 insert into storage_results values(label,'PASS');
end $$;
create function pg_temp.expect_storage_error(stmt text,wanted text,label text) returns void language plpgsql as $$
begin
 begin execute stmt;
 exception when others then
   if sqlstate<>wanted then raise exception '%: wanted %, got %: %',label,wanted,sqlstate,sqlerrm; end if;
   insert into storage_results values(label,'PASS'); return;
 end;
 raise exception '% unexpectedly accepted',label;
end $$;
-- Use pg_policies output, not a separately reimplemented approximation of rules.
do $$
declare p record; role_list text; target text;
begin
 for p in select * from pg_policies where schemaname='storage' and tablename in ('objects','buckets') loop
   select string_agg(case when r='public' then 'public' else quote_ident(r) end,',') into role_list from unnest(p.roles) r;
   target:=case p.tablename when 'objects' then 'pg_temp.objects' else 'pg_temp.buckets' end;
   execute format('create policy %I on %s as %s for %s to %s %s %s',p.policyname,target,p.permissive,p.cmd,role_list,
     case when p.qual is null then '' else 'using ('||replace(replace(p.qual,'storage.objects.','objects.'),'storage.buckets.','buckets.')||')' end,
     case when p.with_check is null then '' else 'with check ('||replace(replace(p.with_check,'storage.objects.','objects.'),'storage.buckets.','buckets.')||')' end);
 end loop;
end $$;
insert into auth.users(id,email,role,aud,email_confirmed_at) values
 ('a7440000-0000-4000-8000-000000000001','storage-a@example.invalid','authenticated','authenticated',now()),
 ('a7440000-0000-4000-8000-000000000002','storage-b@example.invalid','authenticated','authenticated',now());
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a7440000-0000-4000-8000-000000000001","role":"authenticated"}',true);
insert into storage_context values('shop_a',to_jsonb(public.create_shop('文件验收A','验收A','虚构地点A','烘焙')));
select set_config('request.jwt.claims','{"sub":"a7440000-0000-4000-8000-000000000002","role":"authenticated"}',true);
insert into storage_context values('shop_b',to_jsonb(public.create_shop('文件验收B','验收B','虚构地点B','咖啡')));
reset role;
do $$
declare s uuid; p uuid; archived uuid; r record;
begin
 for r in select key,(value#>>'{}')::uuid as id from storage_context where key in ('shop_a','shop_b') loop
   insert into public.products(shop_id,name,price_cents) values(r.id,'文件测试商品',100) returning id into p;
   insert into storage_context values(case r.key when 'shop_a' then 'product_a' else 'product_b' end,to_jsonb(p));
   insert into pg_temp.objects(bucket_id,name) values('merchant-images',r.id::text||'/logos/logo.png'),
    ('merchant-images',r.id::text||'/products/'||p::text||'.png'),('merchant-documents',r.id::text||'/attachments/document.pdf');
 end loop;
 s:=(select (value#>>'{}')::uuid from storage_context where key='shop_a');
 insert into public.products(shop_id,name,price_cents,archived) values(s,'归档图片商品',100,true) returning id into archived;
 insert into storage_context values('archived_product',to_jsonb(archived));
 insert into pg_temp.objects(bucket_id,name) values('merchant-images',s::text||'/products/'||archived::text||'.png'),
  ('merchant-avatars','a7440000-0000-4000-8000-000000000001/avatar.png'),('merchant-avatars','a7440000-0000-4000-8000-000000000002/avatar.png'),
  ('merchant-avatars','a7440000-0000-4000-8000-000000000001/avatar.svg');
 insert into pg_temp.buckets values('merchant-avatars',false),('merchant-images',false),('merchant-documents',false),('unrelated-app',false);
end $$;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a7440000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$
declare a text:=(select value#>>'{}' from storage_context where key='shop_a'); b text:=(select value#>>'{}' from storage_context where key='shop_b');
 pa text:=(select value#>>'{}' from storage_context where key='product_a'); pb text:=(select value#>>'{}' from storage_context where key='product_b');
 archived text:=(select value#>>'{}' from storage_context where key='archived_product'); n bigint;
begin
 perform pg_temp.assert_storage((select count(*) from pg_temp.objects)=5,'01 owner A reads only own files including archived product image');
 perform pg_temp.expect_storage_error(format('insert into pg_temp.objects(bucket_id,name) values(%L,%L)','merchant-avatars','a7440000-0000-4000-8000-000000000002/avatar.jpg'),'42501','02 other user avatar upload rejected');
 perform pg_temp.expect_storage_error(format('insert into pg_temp.objects(bucket_id,name) values(%L,%L)','merchant-images',b||'/logos/logo.jpg'),'42501','03 other shop logo upload rejected');
 perform pg_temp.expect_storage_error(format('insert into pg_temp.objects(bucket_id,name) values(%L,%L)','merchant-documents',b||'/attachments/document.pdf'),'42501','04 other shop PDF upload rejected');
 perform pg_temp.expect_storage_error(format('insert into pg_temp.objects(bucket_id,name) values(%L,%L)','merchant-images',a||'/products/'||pb||'.png'),'42501','05 foreign product ID in own shop folder rejected');
 perform pg_temp.expect_storage_error(format('insert into pg_temp.objects(bucket_id,name) values(%L,%L)','merchant-images',a||'/products/'||archived||'.jpg'),'42501','06 archived product image replacement rejected');
 insert into pg_temp.objects(bucket_id,name) values('merchant-avatars','a7440000-0000-4000-8000-000000000001/avatar.jpg'),('merchant-images',a||'/products/'||pa||'.webp');
 perform pg_temp.assert_storage((select count(*) from pg_temp.objects)=7,'07 valid own avatar and active product upload slots allowed');
 update pg_temp.objects set metadata='{"test":"update"}' where name='a7440000-0000-4000-8000-000000000001/avatar.png';
 get diagnostics n=row_count; perform pg_temp.assert_storage(n=1,'08 own file replacement policy allowed');
 perform pg_temp.expect_storage_error(format('update pg_temp.objects set name=%L where name=%L',b||'/logos/logo.jpg',a||'/logos/logo.png'),'42501','09 moving file into foreign shop rejected');
 update pg_temp.objects set metadata='{"forged":true}' where name=b||'/logos/logo.png';
 get diagnostics n=row_count; perform pg_temp.assert_storage(n=0,'10 foreign file cannot be updated');
 delete from pg_temp.objects where name=b||'/attachments/document.pdf';
 get diagnostics n=row_count; perform pg_temp.assert_storage(n=0,'11 foreign file cannot be deleted');
 delete from pg_temp.objects where name='a7440000-0000-4000-8000-000000000001/avatar.jpg';
 get diagnostics n=row_count; perform pg_temp.assert_storage(n=1,'12 own file removal policy allowed');
 perform pg_temp.expect_storage_error('insert into pg_temp.objects(bucket_id,name) values(''merchant-avatars'',''a7440000-0000-4000-8000-000000000001/anything.png'')','42501','13 arbitrary avatar filenames rejected');
 perform pg_temp.expect_storage_error(format('insert into pg_temp.objects(bucket_id,name) values(%L,%L)','merchant-documents',a||'/attachments/script.html'),'42501','14 active content filename rejected');
 update public.profiles set avatar_path='a7440000-0000-4000-8000-000000000001/avatar.png' where id=auth.uid();
 perform pg_temp.assert_storage((select avatar_path from public.profiles)='a7440000-0000-4000-8000-000000000001/avatar.png','15 profile stores a private object path');
 perform pg_temp.expect_storage_error('update public.profiles set avatar_path=''a7440000-0000-4000-8000-000000000002/avatar.png'' where id=auth.uid()','23514','16 profile cannot reference another user avatar');
 perform pg_temp.expect_storage_error(format('update public.shops set logo_path=%L where id=%L',a||'/logos/unknown.png',a),'23514','17 logo reference must use canonical file slot');
 update public.shops set logo_path=a||'/logos/logo.png',attachment_path=a||'/attachments/document.pdf' where id=a::uuid;
 perform pg_temp.assert_storage((select attachment_path from public.shops)=a||'/attachments/document.pdf','18 shop PDF reference saved separately from image');
 perform pg_temp.expect_storage_error(format('update public.shops set attachment_path=%L where id=%L',b||'/attachments/document.pdf',a),'23514','19 shop cannot reference foreign PDF path');
end $$;
reset role;
-- Simulate accidentally broad future permissive policies. The restrictive guards
-- copied from the real tables must still protect these three managed buckets.
create policy hypothetical_broad_access on pg_temp.objects for all to anon,authenticated using(true) with check(true);
create policy hypothetical_bucket_access on pg_temp.buckets for all to anon,authenticated using(true) with check(true);
set local role authenticated;
do $$
declare n bigint;
begin
 perform pg_temp.assert_storage((select count(*) from pg_temp.objects)=6,'20 restrictive guard blocks foreign files despite broad allow policy');
 perform pg_temp.expect_storage_error('insert into pg_temp.objects(bucket_id,name) values(''merchant-avatars'',''a7440000-0000-4000-8000-000000000002/avatar.jpg'')','42501','21 restrictive guard also blocks foreign inserts');
 update pg_temp.buckets set public=true where id='merchant-avatars';
 get diagnostics n=row_count; perform pg_temp.assert_storage(n=0,'22 client cannot turn private bucket public');
 update pg_temp.buckets set public=true where id='unrelated-app';
 get diagnostics n=row_count; perform pg_temp.assert_storage(n=1,'23 guard does not change unrelated app bucket permissions');
end $$;
do $$
declare a text:=(select value#>>'{}' from storage_context where key='shop_a'); b text:=(select value#>>'{}' from storage_context where key='shop_b');
 pa text:=(select value#>>'{}' from storage_context where key='product_a'); pb text:=(select value#>>'{}' from storage_context where key='product_b'); saved jsonb;
begin
 saved:=public.save_product(a::uuid,gen_random_uuid(),jsonb_build_object('id',pa,'name','文件测试商品','price_cents',100,'photo_path',a||'/products/'||pa||'.png'),1);
 perform pg_temp.assert_storage(saved->>'photo_path'=a||'/products/'||pa||'.png','28 product photo reference uses its own canonical object slot');
 perform pg_temp.expect_storage_error(format('select public.save_product(%L,%L,%L::jsonb,2)',a,gen_random_uuid(),jsonb_build_object('id',pa,'name','文件测试商品','price_cents',100,'photo_path',b||'/products/'||pb||'.png')),'23514','29 product cannot reference another shop image path');
 perform pg_temp.expect_storage_error('update public.profiles set avatar_path=''https://example.invalid/avatar.png'' where id=auth.uid()','23514','30 profile cannot store arbitrary public or signed URLs');
 perform pg_temp.expect_storage_error('select private.merchant_file_allowed(''merchant-avatars'',''a7440000-0000-4000-8000-000000000001/avatar.png'',false)','42501','31 private authorization helper is not directly callable by client role');
end $$;
select set_config('request.jwt.claims','{"sub":"a7440000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":true}',true);
select pg_temp.assert_storage((select count(*)=0 from pg_temp.objects),'24 anonymous Auth sessions cannot use managed file slots');
select set_config('request.jwt.claims','{"sub":"a7440000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select pg_temp.assert_storage((select count(*)=4 from pg_temp.objects),'25 owner B independently reads only own files');
reset role;
set local role anon;
select set_config('request.jwt.claims','{"role":"anon"}',true);
select pg_temp.assert_storage((select count(*)=0 from pg_temp.objects),'26 unsigned users cannot read any managed files');
select pg_temp.expect_storage_error('insert into pg_temp.objects(bucket_id,name) values(''merchant-avatars'',''a7440000-0000-4000-8000-000000000001/avatar.jpg'')','42501','27 unsigned users cannot upload files');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a7440000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$
declare a text:=(select value#>>'{}' from storage_context where key='shop_a');
 b text:=(select value#>>'{}' from storage_context where key='shop_b');
 p text:=(select value#>>'{}' from storage_context where key='product_a');
 v text:=gen_random_uuid()::text; saved jsonb;
begin
 insert into pg_temp.objects(bucket_id,name) values
 ('merchant-avatars',auth.uid()::text||'/avatars/'||v||'.png'),
 ('merchant-images',a||'/logos/'||v||'.png'),
 ('merchant-images',a||'/products/'||p||'/'||v||'.png'),
 ('merchant-documents',a||'/attachments/'||v||'.pdf');
 perform pg_temp.assert_storage((select count(*)=4 from pg_temp.objects where name like '%'||v||'%'),'32 own versioned upload paths pass installed policies');
 update public.profiles set avatar_path=auth.uid()::text||'/avatars/'||v||'.png' where id=auth.uid();
 update public.shops set logo_path=a||'/logos/'||v||'.png',attachment_path=a||'/attachments/'||v||'.pdf' where id=a::uuid;
 saved:=public.save_product(a::uuid,gen_random_uuid(),jsonb_build_object('id',p,'name','文件测试商品','price_cents',100,'photo_path',a||'/products/'||p||'/'||v||'.png'),2);
 perform pg_temp.assert_storage(saved->>'photo_path'=a||'/products/'||p||'/'||v||'.png','33 versioned product reference accepts its own product path');
 perform pg_temp.expect_storage_error(format('insert into pg_temp.objects(bucket_id,name) values(''merchant-images'',%L)',b||'/logos/'||v||'.png'),'42501','34 foreign versioned logo remains denied');
 perform pg_temp.expect_storage_error(format('insert into pg_temp.objects(bucket_id,name) values(''merchant-documents'',%L)',b||'/attachments/'||v||'.pdf'),'42501','35 foreign versioned PDF remains denied');
 perform pg_temp.expect_storage_error(format('update public.shops set attachment_path=%L where id=%L',b||'/attachments/'||v||'.pdf',a),'23514','36 foreign versioned PDF reference remains denied');
end $$;
reset role;
select test,result from storage_results order by test;
rollback;
