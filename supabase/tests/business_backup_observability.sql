-- Controlled development account; all diagnostic rows roll back.
begin;
set local statement_timeout='30s';
select set_config('request.jwt.claims','{"sub":"86a41988-caf1-4b5f-affa-ca16bf3f1d55","role":"authenticated"}',true);
set local role authenticated;
create temporary table backup_results(test text,result text);
do $$
declare b jsonb; rid uuid; n integer;
begin
 b:=public.export_business_backup('1119c35f-dcd4-4a97-a06b-2de9ef59b73a');
 if (b->>'schema_version')::integer<>2 or jsonb_array_length(b->'tables'->'orders')<>28 or jsonb_array_length(b->'request_receipts')<28 then raise exception 'Snapshot incomplete'; end if;
 if exists(select 1 from jsonb_each(b->'tables') t cross join lateral jsonb_array_elements(t.value) r where r.value->>'shop_id'<>'1119c35f-dcd4-4a97-a06b-2de9ef59b73a') then raise exception 'Foreign row in export'; end if;
 insert into backup_results values('1 consistent snapshot and receipt coverage','PASS');
 begin perform public.export_business_backup('131b823a-304a-45a9-8a2b-acd7074a03e1');raise exception 'foreign export allowed';exception when insufficient_privilege then null;end;
 insert into backup_results values('2 foreign backup rejected','PASS');
 begin perform public.report_merchant_error('131b823a-304a-45a9-8a2b-acd7074a03e1','orders','unknown');raise exception 'foreign reporting allowed';exception when insufficient_privilege then null;end;
 insert into backup_results values('3 foreign diagnostic rejected','PASS');
 begin perform public.report_merchant_error('1119c35f-dcd4-4a97-a06b-2de9ef59b73a','orders','customer name/token');raise exception 'raw detail accepted';exception when invalid_parameter_value then null;end;
 insert into backup_results values('4 raw details rejected by enum allowlist','PASS');
 for n in 1..5 loop rid:=public.report_merchant_error('1119c35f-dcd4-4a97-a06b-2de9ef59b73a','orders','network');if rid is null then raise exception 'early diagnostic limit';end if;end loop;
 if public.report_merchant_error('1119c35f-dcd4-4a97-a06b-2de9ef59b73a','orders','network') is not null then raise exception 'limit failed';end if;
 insert into backup_results values('5 diagnostic five per fifteen minute cap','PASS');
end $$;
reset role;
do $$ begin
 if has_function_privilege('anon','public.export_business_backup(uuid)','execute') or has_function_privilege('anon','public.report_merchant_error(uuid,text,text)','execute') or has_table_privilege('authenticated','private.merchant_error_reports','select') then raise exception 'Diagnostic/backup grants too broad';end if;
end $$;
insert into backup_results values('6 anonymous APIs and direct log reads denied','PASS');
select * from backup_results order by test;
rollback;
