-- Read-only verification after the transaction-only business tests.
with api(signature) as (
 values ('public.get_production_preview(uuid,date)'),('public.set_production_quantity(uuid,uuid,date,uuid,integer,bigint)'),
 ('public.generate_production_plan(uuid,uuid,date,integer,text)'),('public.get_materials(uuid,date,uuid)'),
 ('public.save_material_check(uuid,uuid,date,text,text,numeric,boolean,bigint,text,uuid)')
), functions as (
 select p.oid,p.prosecdef,p.proconfig from api join pg_proc p on p.oid=to_regprocedure(api.signature)
)
select '01 production and material APIs installed' as check_name,count(*)::text as actual,'5' as expected from functions
union all select '02 APIs executable by authenticated users',count(*)::text,'5' from functions where has_function_privilege('authenticated',oid,'execute')
union all select '03 APIs executable by anonymous users',count(*)::text,'0' from functions where has_function_privilege('anon',oid,'execute')
union all select '04 APIs with fixed empty search_path',count(*)::text,'5' from functions where prosecdef and proconfig @> array['search_path=""']
union all select '05 client writes to snapshots or material tables',
 (has_table_privilege('authenticated','public.production_plans','insert,update,delete')::integer+
 has_table_privilege('authenticated','public.material_checks','insert,update,delete')::integer)::text,'0'
union all select '06 test accounts remaining',count(*)::text,'0' from auth.users where id::text like 'a7410000-%' or id::text like 'a7420000-%' or id::text like 'a7430000-%'
union all select '07 test shops remaining',count(*)::text,'0' from public.shops where owner_id::text like 'a7410000-%' or owner_id::text like 'a7420000-%' or owner_id::text like 'a7430000-%'
union all select '08 material check quantity binding column',count(*)::text,'1' from information_schema.columns
 where table_schema='public' and table_name='material_checks' and column_name='checked_required_quantity'
order by check_name;
