-- Read-only post-migration audit. Test fixture accounts must not persist.
with expected(name) as (
 values ('profiles'),('shops'),('shop_subscriptions'),('products'),('recipe_ingredients'),
 ('product_components'),('orders'),('order_items'),('order_events'),('production_plans'),
 ('production_adjustments'),('material_checks')
), app_tables as (
 select c.oid,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
 join expected e on e.name=c.relname where n.nspname='public' and c.relkind='r'
)
select '01 business tables created' as check_name,count(*)::text as actual,'12' as expected from app_tables
union all select '02 tables with RLS enabled',count(*)::text,'12' from app_tables where relrowsecurity
union all select '03 tables readable by anonymous users',count(*)::text,'0' from app_tables where has_table_privilege('anon',oid,'select')
union all select '04 test accounts remaining',count(*)::text,'0' from auth.users where id in
 ('a7410000-0000-4000-8000-000000000001'::uuid,'a7410000-0000-4000-8000-000000000002'::uuid,'a7410000-0000-4000-8000-000000000003'::uuid)
union all select '05 test shops remaining',count(*)::text,'0' from public.shops where owner_id in
 ('a7410000-0000-4000-8000-000000000001'::uuid,'a7410000-0000-4000-8000-000000000002'::uuid)
order by check_name;
