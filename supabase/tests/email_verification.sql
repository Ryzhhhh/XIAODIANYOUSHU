begin;
create temporary table email_verification_results(test text,result text);
grant select,insert on email_verification_results to authenticated,service_role;
insert into email_verification_results values
('01 private registry inaccessible to browsers',case when not has_table_privilege('anon','private.merchant_usernames','select') and not has_table_privilege('authenticated','private.merchant_usernames','select') then 'PASS' else 'FAIL' end),
('02 email lookup is server-only',case when not has_function_privilege('anon','public.resolve_merchant_username(text)','execute') and not has_function_privilege('authenticated','public.resolve_merchant_username(text)','execute') and has_function_privilege('service_role','public.resolve_merchant_username(text)','execute') then 'PASS' else 'FAIL' end),
('03 login limiter is server-only',case when not has_function_privilege('anon','public.consume_username_login_attempt(text,text)','execute') and not has_function_privilege('authenticated','public.consume_username_login_attempt(text,text)','execute') then 'PASS' else 'FAIL' end);
insert into auth.users(id,email,role,aud,raw_app_meta_data,raw_user_meta_data,email_confirmed_at) values
('a7540000-0000-4000-8000-000000000001','email-preview-a@example.invalid','authenticated','authenticated','{"account_type":"email_username","username":"email_fixture_a"}','{}',null),
('a7540000-0000-4000-8000-000000000002','email-preview-b@example.invalid','authenticated','authenticated','{"account_type":"email_username","username":"email_fixture_b"}','{}',now());
do $$ begin
  if not exists(select 1 from private.merchant_usernames where username='email_fixture_a') then raise exception 'Missing registry'; end if;
  begin
    insert into auth.users(id,email,raw_app_meta_data) values('a7540000-0000-4000-8000-000000000003','email-preview-c@example.invalid','{"account_type":"email_username","username":"email_fixture_a"}');
    raise exception 'Duplicate username accepted';
  exception when unique_violation then null; end;
  insert into email_verification_results values('04 duplicate username is rejected atomically','PASS');
end $$;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a7540000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$ begin
  begin perform public.create_shop('未验证测试店','测试店长','测试地址','');raise exception 'Unverified account accepted';exception when insufficient_privilege then null;end;
  insert into email_verification_results values('05 unverified account cannot create shop','PASS');
end $$;
select set_config('request.jwt.claims','{"sub":"a7540000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select public.create_shop('已验证测试店','测试店长','测试地址','');
insert into email_verification_results values('06 verified account can create its own shop','PASS');
do $$ begin
  if (select count(*) from public.shops)<>1 then raise exception 'Cross tenant access';end if;
  insert into email_verification_results values('07 tenant isolation remains enforced','PASS');
end $$;
reset role;
set local role service_role;
do $$ begin
  if public.resolve_merchant_username('email_fixture_a')<>'email-preview-a@example.invalid' then raise exception 'Wrong lookup';end if;
  insert into email_verification_results values('08 server resolves username without public directory','PASS');
end $$;
reset role;
select * from email_verification_results order by test;
rollback;
