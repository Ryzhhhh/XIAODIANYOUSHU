-- Read-only bucket, policy and cleanup audit. Does not touch object records.
with managed as (
 select * from storage.buckets where id in ('merchant-avatars','merchant-images','merchant-documents')
)
select '01 managed buckets configured' as check_name,count(*)::text as actual,'3' as expected from managed
union all select '02 managed buckets are private',count(*)::text,'3' from managed where not public
union all select '03 file limits are no larger than 1 MiB',count(*)::text,'3' from managed where file_size_limit>0 and file_size_limit<=1048576
union all select '04 bucket MIME allowlists match',count(*)::text,'3' from managed where
 (id in ('merchant-avatars','merchant-images') and allowed_mime_types @> array['image/jpeg','image/png','image/webp'] and allowed_mime_types <@ array['image/jpeg','image/png','image/webp'])
 or (id='merchant-documents' and allowed_mime_types=array['application/pdf']::text[])
union all select '05 object and bucket protection policies',count(*)::text,'6' from pg_policies where schemaname='storage' and
 policyname in ('merchant_storage_guard','merchant_files_read','merchant_files_insert','merchant_files_update','merchant_files_delete','merchant_bucket_configuration_guard')
union all select '06 anonymous business-table read permission',has_table_privilege('anon','public.products','select')::integer::text,'0'
union all select '07 client access to private helper schema',
 (has_schema_privilege('anon','private','usage')::integer+has_schema_privilege('authenticated','private','usage')::integer)::text,'0'
union all select '08 storage test accounts remaining',count(*)::text,'0' from auth.users where id in ('a7440000-0000-4000-8000-000000000001'::uuid,'a7440000-0000-4000-8000-000000000002'::uuid)
union all select '09 storage test shops remaining',count(*)::text,'0' from public.shops where owner_id in ('a7440000-0000-4000-8000-000000000001'::uuid,'a7440000-0000-4000-8000-000000000002'::uuid)
union all select '10 configured file limits in bytes',string_agg(file_size_limit::text,',' order by id),'1048576,1048576,1048576' from managed
order by check_name;
