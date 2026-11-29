-- Immutable upload names prevent two tabs from overwriting the same image bytes
-- before the database version check. Existing file paths remain valid.
begin;
set local lock_timeout='5s';
alter table public.profiles drop constraint avatar_object_slot;
alter table public.profiles add constraint avatar_object_slot check
 (avatar_path is null or avatar_path ~ ('^'||id::text||'/(avatar|avatars/[0-9a-f-]{36})[.](jpg|jpeg|png|webp)$'));
alter table public.shops drop constraint logo_object_slot;
alter table public.shops add constraint logo_object_slot check
 (logo_path is null or logo_path ~ ('^'||id::text||'/logos/(logo|[0-9a-f-]{36})[.](jpg|jpeg|png|webp)$'));
alter table public.products drop constraint product_photo_object_slot;
alter table public.products add constraint product_photo_object_slot check
 (photo_path is null or photo_path ~ ('^'||shop_id::text||'/products/'||id::text||'(/[0-9a-f-]{36})?[.](jpg|jpeg|png|webp)$'));
alter table public.shops drop constraint shops_check1;
alter table public.shops add constraint shops_attachment_path_check check
 (attachment_path is null or attachment_path ~ ('^'||id::text||'/attachments/(document|[0-9a-f-]{36})[.]pdf$'));

create or replace function private.merchant_file_allowed(p_bucket text,p_path text,p_write boolean default false)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); shop uuid;
begin
  if uid is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then return false; end if;
  if p_bucket='merchant-avatars' then
    return coalesce(p_path ~ '^[0-9a-f-]{36}/(avatar|avatars/[0-9a-f-]{36})[.](jpg|jpeg|png|webp)$'
      and split_part(p_path,'/',1)=uid::text,false);
  end if;
  if p_bucket not in ('merchant-images','merchant-documents') or p_path is null then return false; end if;
  select id into shop from public.shops where id::text=split_part(p_path,'/',1) and owner_id=uid;
  if shop is null then return false; end if;
  if p_bucket='merchant-documents' then
    return p_path ~ ('^'||shop::text||'/attachments/(document|[0-9a-f-]{36})[.]pdf$');
  end if;
  if p_path !~ '^[0-9a-f-]{36}/(logos/(logo|[0-9a-f-]{36})|products/[0-9a-f-]{36}(/[0-9a-f-]{36})?)[.](jpg|jpeg|png|webp)$' then return false; end if;
  if split_part(p_path,'/',2)='logos' then return true; end if;
  return exists(select 1 from public.products where shop_id=shop and id::text=split_part(split_part(p_path,'/',3),'.',1)
    and (not p_write or not archived));
end $$;
revoke all on function private.merchant_file_allowed(text,text,boolean) from public;
grant execute on function private.merchant_file_allowed(text,text,boolean) to anon,authenticated;
commit;
