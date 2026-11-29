begin;
set local statement_timeout='30s';
create temporary table registration_results(test text,result text);
grant select,insert on registration_results to authenticated,service_role;
insert into registration_results values ('01 anonymous cannot execute registration limiter',case when not has_function_privilege('anon','public.consume_username_registration_attempt(text,text)','execute') then 'PASS' else 'FAIL' end);
insert into registration_results values ('02 authenticated cannot execute registration limiter',case when not has_function_privilege('authenticated','public.consume_username_registration_attempt(text,text)','execute') then 'PASS' else 'FAIL' end);
insert into registration_results values ('03 service role can execute limiter',case when has_function_privilege('service_role','public.consume_username_registration_attempt(text,text)','execute') then 'PASS' else 'FAIL' end);
insert into registration_results values ('04 limiter table has RLS and no browser privileges',case when (select relrowsecurity from pg_class where oid='private.username_registration_limits'::regclass) and not has_table_privilege('authenticated','private.username_registration_limits','select') and not has_table_privilege('anon','private.username_registration_limits','select') then 'PASS' else 'FAIL' end);
-- Only transactional fixtures: no real passwords/accounts are created.
insert into auth.users(id,email,role,aud,raw_app_meta_data,raw_user_meta_data,email_confirmed_at) values
 ('a7530000-0000-4000-8000-000000000001',encode(sha256(convert_to('xdys-username-v1:username_test_a','UTF8')),'hex')||'@accounts.invalid','authenticated','authenticated','{"account_type":"username","username":"username_test_a","username_version":1}','{}',null),
 ('a7530000-0000-4000-8000-000000000002',encode(sha256(convert_to('xdys-username-v1:username_test_b','UTF8')),'hex')||'@accounts.invalid','authenticated','authenticated','{}','{"account_type":"username","username":"username_test_b"}',now()),
 ('a7530000-0000-4000-8000-000000000003','username-legacy@example.invalid','authenticated','authenticated','{}','{}',now()),
 ('a7530000-0000-4000-8000-000000000004','username-unverified@example.invalid','authenticated','authenticated','{}','{}',null),
 ('a7530000-0000-4000-8000-000000000005','wrong@accounts.invalid','authenticated','authenticated','{"account_type":"username","username":"username_test_bad"}','{}',now());
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a7530000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$ declare s uuid; begin
 s:=public.create_shop('用户名验收店','用户名测试','测试地点','烘焙');
 if s<>public.create_shop('重复请求','用户名测试','测试地点','烘焙') then raise exception 'Duplicate shop'; end if;
 insert into registration_results values('05 server-provisioned username can create one shop','PASS');
 if (select count(*) from public.shops)<>1 then raise exception 'Cross-tenant shop read';end if;
 insert into registration_results values('06 username owner reads only own shop','PASS');
 if not exists(select 1 from public.shop_subscriptions where shop_id=s and trial_ends_at=trial_started_at+interval '5 days') then raise exception 'Invalid trial';end if;
 insert into registration_results values('07 username trial is server managed','PASS');
end $$;
select set_config('request.jwt.claims','{"sub":"a7530000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ begin
 begin perform public.create_shop('伪造用户','测试','测试','');raise exception 'Forged user metadata accepted';exception when insufficient_privilege then null;end;
 insert into registration_results values('08 browser user_metadata cannot provision username identity','PASS');
end $$;
select set_config('request.jwt.claims','{"sub":"a7530000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select public.create_shop('旧邮箱验收店','旧账号','测试地点','');
insert into registration_results values('09 verified legacy email account still works','PASS');
select set_config('request.jwt.claims','{"sub":"a7530000-0000-4000-8000-000000000004","role":"authenticated"}',true);
do $$ begin
 begin perform public.create_shop('未验证用户','测试','测试','');raise exception 'Unverified email accepted';exception when insufficient_privilege then null;end;
 insert into registration_results values('10 unverified real email remains rejected','PASS');
end $$;
select set_config('request.jwt.claims','{"sub":"a7530000-0000-4000-8000-000000000005","role":"authenticated"}',true);
do $$ begin
 begin perform public.create_shop('别名错误用户','测试','测试','');raise exception 'Wrong alias accepted';exception when insufficient_privilege then null;end;
 insert into registration_results values('11 wrong internal alias is rejected','PASS');
end $$;
reset role;
-- Reset only inside this transaction; rollback restores pre-existing counters.
delete from private.username_registration_limits;
set local role service_role;
do $$ begin
 for n in 1..5 loop if not public.consume_username_registration_attempt(repeat('a',64),repeat('b',64)) then raise exception 'Early throttle';end if;end loop;
 if public.consume_username_registration_attempt(repeat('c',64),repeat('d',64)) then raise exception 'Global throttle bypass';end if;
 insert into registration_results values('12 global minute limit cannot be bypassed by rotating IP/usernames','PASS');
end $$;
reset role;
do $$ begin if exists(select 1 from registration_results where result<>'PASS')then raise exception 'Registration audit failed';end if;end $$;
select * from registration_results order by test;
rollback;
