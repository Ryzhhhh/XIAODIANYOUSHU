-- Create/configure the three PRIVATE buckets through the Storage API/Dashboard
-- first, as described by supabase/storage-buckets.json. This migration only
-- validates bucket metadata, adds app path constraints, and installs policies.
-- Never change real storage.objects metadata with SQL.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$
begin
  if (select count(*) from storage.buckets where id in ('merchant-avatars','merchant-images','merchant-documents')
    and not public and file_size_limit>0 and file_size_limit<=1048576)<>3 then
    raise exception '请先通过 Storage 页面创建三个私有存储桶，并设置1MB文件上限' using errcode='55000'; end if;
  if exists(select 1 from storage.buckets where id in ('merchant-avatars','merchant-images') and
    (allowed_mime_types is null or not (allowed_mime_types @> array['image/jpeg','image/png','image/webp'] and allowed_mime_types <@ array['image/jpeg','image/png','image/webp']))) or
    exists(select 1 from storage.buckets where id='merchant-documents' and allowed_mime_types is distinct from array['application/pdf']::text[]) then
    raise exception '文件类型白名单与配置不一致' using errcode='55000'; end if;
end $$;

alter table public.shops add column attachment_path text
 check (attachment_path is null or attachment_path=id::text||'/attachments/document.pdf');
grant update(attachment_path) on public.shops to authenticated;
alter table public.profiles add constraint avatar_object_slot check
 (avatar_path is null or avatar_path ~ ('^'||id::text||'/avatar[.](jpg|jpeg|png|webp)$'));
alter table public.shops add constraint logo_object_slot check
 (logo_path is null or logo_path ~ ('^'||id::text||'/logos/logo[.](jpg|jpeg|png|webp)$'));
alter table public.products add constraint product_photo_object_slot check
 (photo_path is null or photo_path ~ ('^'||shop_id::text||'/products/'||id::text||'[.](jpg|jpeg|png|webp)$'));

-- This private, non-Data-API helper avoids requiring anon SELECT privileges
-- on business tables just to evaluate a deny policy. It only returns eligibility,
-- checks identity first, and never returns object existence or foreign shop data.
create function private.merchant_file_allowed(p_bucket text,p_path text,p_write boolean default false)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); shop uuid;
begin
  if uid is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then return false; end if;
  if p_bucket='merchant-avatars' then
    return coalesce(p_path ~ '^[0-9a-f-]{36}/avatar[.](jpg|jpeg|png|webp)$' and split_part(p_path,'/',1)=uid::text,false);
  end if;
  if p_bucket not in ('merchant-images','merchant-documents') or p_path is null then return false; end if;
  select id into shop from public.shops where id::text=split_part(p_path,'/',1) and owner_id=uid;
  if shop is null then return false; end if;
  if p_bucket='merchant-documents' then return p_path=shop::text||'/attachments/document.pdf'; end if;
  if p_path !~ '^[0-9a-f-]{36}/(logos/logo|products/[0-9a-f-]{36})[.](jpg|jpeg|png|webp)$' then return false; end if;
  if split_part(p_path,'/',2)='logos' then return true; end if;
  return exists(select 1 from public.products where shop_id=shop and id::text=split_part(split_part(p_path,'/',3),'.',1)
    and (not p_write or not archived));
end $$;
revoke all on function private.merchant_file_allowed(text,text,boolean) from public,anon,authenticated;
-- Stored policies reference the helper directly; the private schema remains
-- unexposed and keeps its existing USAGE restrictions.
grant execute on function private.merchant_file_allowed(text,text,boolean) to anon,authenticated;

create policy merchant_storage_guard on storage.objects as restrictive for all to anon,authenticated
 using (bucket_id not in ('merchant-avatars','merchant-images','merchant-documents') or private.merchant_file_allowed(bucket_id,name,false))
 with check (bucket_id not in ('merchant-avatars','merchant-images','merchant-documents') or private.merchant_file_allowed(bucket_id,name,true));
create policy merchant_files_read on storage.objects for select to authenticated
 using (private.merchant_file_allowed(bucket_id,name,false));
create policy merchant_files_insert on storage.objects for insert to authenticated
 with check (private.merchant_file_allowed(bucket_id,name,true));
create policy merchant_files_update on storage.objects for update to authenticated
 using (private.merchant_file_allowed(bucket_id,name,false)) with check (private.merchant_file_allowed(bucket_id,name,true));
create policy merchant_files_delete on storage.objects for delete to authenticated
 using (private.merchant_file_allowed(bucket_id,name,false));
-- Client APIs may not make these buckets public, change their limits or empty
-- their contents by modifying the bucket itself. Storage object APIs still work.
create policy merchant_bucket_configuration_guard on storage.buckets as restrictive for all to anon,authenticated
 using (id not in ('merchant-avatars','merchant-images','merchant-documents'))
 with check (id not in ('merchant-avatars','merchant-images','merchant-documents'));
comment on column public.shops.attachment_path is 'Private merchant-documents object path, not a public or signed URL.';
commit;
