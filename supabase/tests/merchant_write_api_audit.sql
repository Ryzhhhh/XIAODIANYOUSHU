-- Read-only deployment audit. Does not invoke any write API.
with api(signature) as (
 values ('public.get_shop_access(uuid)'),('public.save_product(uuid,uuid,jsonb,bigint)'),
 ('public.save_order(uuid,uuid,jsonb,bigint)'),('public.change_order_status(uuid,uuid,uuid,text,bigint,jsonb)')
), functions as (
 select p.oid,p.prosecdef,p.proconfig from api join pg_proc p on p.oid=to_regprocedure(api.signature)
)
select '01 merchant APIs installed' as check_name,count(*)::text as actual,'4' as expected from functions
union all select '02 APIs executable by authenticated users',count(*)::text,'4' from functions where has_function_privilege('authenticated',oid,'execute')
union all select '03 APIs executable by anonymous users',count(*)::text,'0' from functions where has_function_privilege('anon',oid,'execute')
union all select '04 APIs using fixed empty search_path',count(*)::text,'4' from functions where prosecdef and proconfig @> array['search_path=""']
union all select '05 client access to internal request ledger',
 (has_table_privilege('anon','private.mutation_requests','select')::integer+has_table_privilege('authenticated','private.mutation_requests','select')::integer)::text,'0'
union all select '06 interface test accounts remaining',count(*)::text,'0' from auth.users where id in
 ('a7420000-0000-4000-8000-000000000001'::uuid,'a7420000-0000-4000-8000-000000000002'::uuid)
union all select '07 interface test shops remaining',count(*)::text,'0' from public.shops where owner_id in
 ('a7420000-0000-4000-8000-000000000001'::uuid,'a7420000-0000-4000-8000-000000000002'::uuid)
order by check_name;
