-- Production and material APIs; development project only until preview approval.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
alter table public.material_checks add column checked_required_quantity numeric(14,3)
  check (checked_required_quantity is null or checked_required_quantity>=0);

-- A product type is permanent: historical gift snapshots must keep pointing at single products.
create function private.keep_product_kind() returns trigger language plpgsql set search_path='' as $$
begin
  if new.kind<>old.kind then raise exception '商品类型创建后不能更改，请新增商品' using errcode='22023'; end if;
  return new;
end $$;
revoke all on function private.keep_product_kind() from public,anon,authenticated;
create trigger keep_product_kind before update on public.products for each row execute function private.keep_product_kind();

create function private.require_plus(s uuid) returns void language plpgsql set search_path='' as $$
begin
  if private.rpc_plan(s)->>'tier' not in ('plus','pro') then
    raise exception '此功能需要 Plus 套餐；已有制作单仍可查看' using errcode='42501';
  end if;
end $$;

create function private.production_data(s uuid,d date) returns jsonb
language plpgsql set search_path='' as $$
declare demand record; item public.products%rowtype; adjustment public.production_adjustments%rowtype;
  recipe jsonb; rows jsonb:='[]'::jsonb; ingredients jsonb; packaging jsonb; missing jsonb:='[]'::jsonb;
  sources jsonb; versions jsonb; core jsonb; minimum bigint; made bigint; total_need bigint:=0; total_made bigint:=0;
begin
  if d is null or not isfinite(d) then raise exception '制作日期不正确' using errcode='22023'; end if;
  if exists(select 1 from public.orders o where o.shop_id=s and o.production_date=d and o.confirmed and not o.cancelled
      and not exists(select 1 from public.order_items i where i.shop_id=s and i.order_id=o.id)) then
    raise exception '已确认订单缺少商品明细，请先检查订单' using errcode='55000'; end if;
  for demand in
    with eligible as (
      select o.id,o.order_number,o.customer_name,i.product_id,i.quantity,i.product_snapshot from public.orders o
      join public.order_items i on i.shop_id=o.shop_id and i.order_id=o.id
      where o.shop_id=s and o.production_date=d and o.confirmed and not o.cancelled
    ), expanded as (
      select e.id,e.order_number,e.customer_name,e.product_id,e.quantity::bigint as quantity from eligible e
        where coalesce(e.product_snapshot->>'kind','standard')='standard'
      union all
      select e.id,e.order_number,e.customer_name,(c->>'product_id')::uuid,e.quantity::bigint*(c->>'quantity')::bigint
        from eligible e cross join lateral jsonb_array_elements(e.product_snapshot->'components') c
        where e.product_snapshot->>'kind'='gift'
    ), by_order as (
      select product_id,id,order_number,customer_name,sum(quantity)::bigint as quantity from expanded
      group by product_id,id,order_number,customer_name
    ) select product_id,sum(quantity)::bigint as need,
      jsonb_agg(jsonb_build_object('order_id',id,'order_number',order_number,'customer_name',customer_name,'quantity',quantity) order by id) as sources
      from by_order group by product_id order by product_id
  loop
    select * into item from public.products where shop_id=s and id=demand.product_id;
    if not found or item.kind<>'standard' then raise exception '订单引用的单品不可用于制作，请检查商品资料' using errcode='55000'; end if;
    if demand.need<=0 or demand.need>100000000 then raise exception '单日产量超出允许范围，请检查或拆分订单' using errcode='54000'; end if;
    minimum:=case when item.whole_batch then ceil(demand.need::numeric/item.batch_yield)::bigint*item.batch_yield else demand.need end;
    select * into adjustment from public.production_adjustments where shop_id=s and product_id=item.id and production_date=d;
    made:=greatest(minimum,coalesce(adjustment.quantity,minimum));
    if item.whole_batch then made:=ceil(made::numeric/item.batch_yield)::bigint*item.batch_yield; end if;
    if made>100000000 then raise exception '计划产量超出允许范围' using errcode='54000'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('name',name,'grams',grams) order by position),'[]'::jsonb)
      into recipe from public.recipe_ingredients where shop_id=s and product_id=item.id;
    if recipe='[]'::jsonb then missing:=missing||jsonb_build_array(jsonb_build_object('product_id',item.id,'name',item.name)); end if;
    rows:=rows||jsonb_build_array(jsonb_build_object('product_id',item.id,'name',item.name,'description',item.description,'emoji',item.emoji,
      'batch_yield',item.batch_yield,'whole_batch',item.whole_batch,'need',demand.need,'made',made,
      'batches',made::numeric/item.batch_yield,'surplus',made-demand.need,'recipe',recipe,'recipe_missing',recipe='[]'::jsonb,
      'adjustment_normalized',adjustment.quantity is not null and adjustment.quantity<>made,'sources',demand.sources));
    total_need:=total_need+demand.need; total_made:=total_made+made;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('name',name,'required_quantity',quantity,'unit','克') order by name),'[]'::jsonb) into ingredients
    from (select a->>'name' as name,round(sum((a->>'grams')::numeric*(r->>'made')::numeric/(r->>'batch_yield')::numeric),3) as quantity
      from jsonb_array_elements(rows) r cross join lateral jsonb_array_elements(r->'recipe') a group by a->>'name') sums;
  select coalesce(jsonb_agg(jsonb_build_object('name',name,'required_quantity',quantity,'unit','个') order by name),'[]'::jsonb) into packaging
    from (select coalesce(i.product_snapshot->>'packaging',p.packaging) as name,sum(i.quantity)::bigint as quantity
      from public.orders o join public.order_items i on i.shop_id=o.shop_id and i.order_id=o.id
      join public.products p on p.shop_id=i.shop_id and p.id=i.product_id
      where o.shop_id=s and o.production_date=d and o.confirmed and not o.cancelled
      and coalesce(i.product_snapshot->>'packaging',p.packaging)<>''
      group by coalesce(i.product_snapshot->>'packaging',p.packaging)) sums;
  if exists(select 1 from jsonb_array_elements(ingredients||packaging) m where (m->>'required_quantity')::numeric>99999999999.999) then
    raise exception '物料数量超出允许范围，请检查配方' using errcode='54000'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('order_id',id,'order_number',order_number,'customer_name',customer_name,'note',note,
      'delivery_date',delivery_date,'delivery_time',delivery_time,'delivery_method',delivery_method,'address',address) order by id),'[]'::jsonb)
    into sources from public.orders where shop_id=s and production_date=d and confirmed and not cancelled;
  select jsonb_build_object('orders',coalesce((select jsonb_agg(jsonb_build_object('id',id,'version',version) order by id)
      from public.orders where shop_id=s and production_date=d and confirmed and not cancelled),'[]'::jsonb),
    'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'version',p.version) order by p.id) from public.products p
      where p.shop_id=s and p.id in(select (r->>'product_id')::uuid from jsonb_array_elements(rows) r)),'[]'::jsonb)) into versions;
  core:=jsonb_build_object('schema_version',1,'production_date',d,'rows',rows,'orders',sources,'ingredients',ingredients,'packaging',packaging,
    'missing_recipes',missing,'totals',jsonb_build_object('order_count',jsonb_array_length(sources),'product_count',jsonb_array_length(rows),
    'demand',total_need,'production',total_made));
  -- Status/payment-only version changes do not invalidate a physical production list.
  return core||jsonb_build_object('fingerprint',md5(core::text),'source_versions',versions);
end $$;

create function public.get_production_preview(p_shop_id uuid,p_date date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare data jsonb; latest public.production_plans%rowtype; changes jsonb;
begin
  perform private.rpc_lock_shop(p_shop_id); perform private.require_plus(p_shop_id);
  data:=private.production_data(p_shop_id,p_date);
  select * into latest from public.production_plans where shop_id=p_shop_id and production_date=p_date order by revision desc limit 1;
  with old_rows as (select r from jsonb_array_elements(coalesce(latest.snapshot->'rows','[]'::jsonb)) r),
    new_rows as (select r from jsonb_array_elements(data->'rows') r),
    ids as (select r->>'product_id' as id from old_rows union select r->>'product_id' from new_rows)
  select coalesce(jsonb_agg(jsonb_build_object('product_id',id,'previous',coalesce((select (r->>'need')::bigint from old_rows where r->>'product_id'=id),0),
    'current',coalesce((select (r->>'need')::bigint from new_rows where r->>'product_id'=id),0)) order by id),'[]'::jsonb) into changes from ids
    where coalesce((select (r->>'need')::bigint from old_rows where r->>'product_id'=id),0)<>coalesce((select (r->>'need')::bigint from new_rows where r->>'product_id'=id),0);
  return jsonb_build_object('preview',data,'latest_plan',case when latest.id is null then null else to_jsonb(latest) end,
    'changed',latest.id is not null and latest.snapshot->>'fingerprint' is distinct from data->>'fingerprint','quantity_changes',changes,
    'adjustments',coalesce((select jsonb_agg(to_jsonb(a) order by product_id) from public.production_adjustments a where shop_id=p_shop_id and production_date=p_date),'[]'::jsonb));
end $$;

create function public.set_production_quantity(p_shop_id uuid,p_request_id uuid,p_date date,p_product_id uuid,p_quantity integer,p_expected_version bigint default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare body jsonb; result jsonb; data jsonb; line jsonb; old public.production_adjustments%rowtype; saved public.production_adjustments%rowtype;
begin
  perform private.rpc_lock_shop(p_shop_id);
  body:=jsonb_build_object('date',p_date,'product_id',p_product_id,'quantity',p_quantity,'expected_version',p_expected_version);
  result:=private.rpc_replay(p_shop_id,p_request_id,'set_production_quantity',body); if result is not null then return result; end if;
  perform private.require_plus(p_shop_id); data:=private.production_data(p_shop_id,p_date);
  select r into line from jsonb_array_elements(data->'rows') r where (r->>'product_id')::uuid=p_product_id;
  if line is null then raise exception '该商品不在本店当天制作计划中' using errcode='42501'; end if;
  if p_quantity is null or p_quantity<(line->>'need')::bigint or p_quantity>100000000 then raise exception '计划产量不能少于订单需求或超出上限' using errcode='22023'; end if;
  if (line->>'whole_batch')::boolean and p_quantity%(line->>'batch_yield')::integer<>0 then raise exception '整批制作的产量必须是每批份数的整数倍' using errcode='22023'; end if;
  select * into old from public.production_adjustments where shop_id=p_shop_id and product_id=p_product_id and production_date=p_date;
  if (old.shop_id is not null and (p_expected_version is null or old.version<>p_expected_version)) or
     (old.shop_id is null and p_expected_version is not null) then raise exception '计划产量已被修改，请刷新后重试' using errcode='40001'; end if;
  if old.shop_id is null then
    insert into public.production_adjustments(shop_id,product_id,production_date,quantity) values(p_shop_id,p_product_id,p_date,p_quantity) returning * into saved;
  else
    update public.production_adjustments set quantity=p_quantity where shop_id=p_shop_id and product_id=p_product_id and production_date=p_date returning * into saved;
  end if;
  return private.rpc_finish(p_shop_id,p_request_id,'set_production_quantity',body,to_jsonb(saved));
end $$;

create function public.generate_production_plan(p_shop_id uuid,p_request_id uuid,p_date date,p_expected_revision integer,p_expected_fingerprint text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare body jsonb; result jsonb; data jsonb; head integer; saved public.production_plans%rowtype;
begin
  perform private.rpc_lock_shop(p_shop_id);
  body:=jsonb_build_object('date',p_date,'expected_revision',p_expected_revision,'expected_fingerprint',p_expected_fingerprint);
  result:=private.rpc_replay(p_shop_id,p_request_id,'generate_production_plan',body); if result is not null then return result; end if;
  perform private.require_plus(p_shop_id); data:=private.production_data(p_shop_id,p_date);
  select coalesce(max(revision),0) into head from public.production_plans where shop_id=p_shop_id and production_date=p_date;
  if coalesce(p_expected_revision,0)<>head or p_expected_fingerprint is null or p_expected_fingerprint<>data->>'fingerprint' then
    raise exception '订单、配方或制作单版本已变化，请刷新核对后再生成' using errcode='40001'; end if;
  if jsonb_array_length(data->'rows')=0 and head=0 then raise exception '当天还没有已确认的制作任务' using errcode='22023'; end if;
  insert into public.production_plans(shop_id,production_date,revision,snapshot,created_by) values(p_shop_id,p_date,head+1,data,auth.uid()) returning * into saved;
  return private.rpc_finish(p_shop_id,p_request_id,'generate_production_plan',body,to_jsonb(saved));
end $$;

create function private.material_source(s uuid,d date,p uuid) returns jsonb
language plpgsql set search_path='' as $$
declare data jsonb;
begin
  if d is null or not isfinite(d) then raise exception '制作日期不正确' using errcode='22023'; end if;
  if p is null then
    perform private.require_plus(s); return private.production_data(s,d);
  end if;
  select snapshot into data from public.production_plans where shop_id=s and id=p and production_date=d;
  if not found then raise exception '制作单不存在或不属于此店铺和日期' using errcode='42501'; end if;
  return data;
end $$;
create function public.get_materials(p_shop_id uuid,p_date date,p_plan_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare data jsonb; lines jsonb; live jsonb;
begin
  perform private.rpc_lock_shop(p_shop_id); data:=private.material_source(p_shop_id,p_date,p_plan_id);
  with needed as (
    select 'ingredient'::text as kind,r from jsonb_array_elements(data->'ingredients') r
    union all select 'packaging',r from jsonb_array_elements(data->'packaging') r
  ) select coalesce(jsonb_agg(jsonb_build_object('kind',n.kind,'name',n.r->>'name','unit',n.r->>'unit','required_quantity',(n.r->>'required_quantity')::numeric,
    'available_quantity',coalesce(c.available_quantity,0),'suggested_quantity',greatest(0,(n.r->>'required_quantity')::numeric-coalesce(c.available_quantity,0)),
    'ready',coalesce(c.ready and c.checked_required_quantity=(n.r->>'required_quantity')::numeric,false),
    'needs_recheck',coalesce(c.ready and c.checked_required_quantity is distinct from (n.r->>'required_quantity')::numeric,false),
    'version',c.version) order by n.kind,n.r->>'name'),'[]'::jsonb) into lines
    from needed n left join public.material_checks c on c.shop_id=p_shop_id and c.production_date=p_date and c.kind=n.kind and c.material_name=n.r->>'name';
  if p_plan_id is not null then live:=private.production_data(p_shop_id,p_date); end if;
  return jsonb_build_object('production_date',p_date,'plan_id',p_plan_id,'fingerprint',data->>'fingerprint','rows',lines,'missing_recipes',data->'missing_recipes',
    'plan_changed',p_plan_id is not null and live->>'fingerprint' is distinct from data->>'fingerprint');
end $$;
create function public.save_material_check(p_shop_id uuid,p_request_id uuid,p_date date,p_kind text,p_name text,p_available numeric,p_ready boolean,
  p_expected_version bigint,p_expected_fingerprint text,p_plan_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare body jsonb; result jsonb; data jsonb; required numeric; old public.material_checks%rowtype; saved public.material_checks%rowtype;
begin
  perform private.rpc_lock_shop(p_shop_id);
  body:=jsonb_build_object('date',p_date,'kind',p_kind,'name',p_name,'available',p_available,'ready',p_ready,
    'expected_version',p_expected_version,'expected_fingerprint',p_expected_fingerprint,'plan_id',p_plan_id);
  result:=private.rpc_replay(p_shop_id,p_request_id,'save_material_check',body); if result is not null then return result; end if;
  perform private.require_plus(p_shop_id); data:=private.material_source(p_shop_id,p_date,p_plan_id);
  if p_expected_fingerprint is null or p_expected_fingerprint<>data->>'fingerprint' then raise exception '备料需求已变化，请刷新核对后再保存' using errcode='40001'; end if;
  if p_kind is null or p_kind not in ('ingredient','packaging') then raise exception '物料类型不正确' using errcode='22023'; end if;
  select (r->>'required_quantity')::numeric into required from jsonb_array_elements(case p_kind when 'ingredient' then data->'ingredients' else data->'packaging' end) r where r->>'name'=p_name;
  if required is null then raise exception '物料不在本店当前清单中' using errcode='42501'; end if;
  if p_ready is null or p_available is null or p_available<0 or p_available>99999999999.999 or round(p_available,3)<>p_available or
    (p_kind='packaging' and trunc(p_available)<>p_available) then raise exception '可用量应为非负数，包装数量应为整数，原料最多保留3位小数' using errcode='22023'; end if;
  select * into old from public.material_checks where shop_id=p_shop_id and production_date=p_date and kind=p_kind and material_name=p_name;
  if (old.shop_id is not null and (p_expected_version is null or old.version<>p_expected_version)) or
     (old.shop_id is null and p_expected_version is not null) then raise exception '备料记录已被修改，请刷新后重试' using errcode='40001'; end if;
  if old.shop_id is null then
    insert into public.material_checks(shop_id,production_date,kind,material_name,available_quantity,ready,checked_required_quantity)
      values(p_shop_id,p_date,p_kind,p_name,p_available,p_ready,required) returning * into saved;
  else
    update public.material_checks set available_quantity=p_available,ready=p_ready,checked_required_quantity=required
      where shop_id=p_shop_id and production_date=p_date and kind=p_kind and material_name=p_name returning * into saved;
  end if;
  return private.rpc_finish(p_shop_id,p_request_id,'save_material_check',body,to_jsonb(saved));
end $$;

revoke all on function private.require_plus(uuid),private.production_data(uuid,date),private.material_source(uuid,date,uuid) from public,anon,authenticated;
revoke all on function public.get_production_preview(uuid,date),public.set_production_quantity(uuid,uuid,date,uuid,integer,bigint),
 public.generate_production_plan(uuid,uuid,date,integer,text),public.get_materials(uuid,date,uuid),
 public.save_material_check(uuid,uuid,date,text,text,numeric,boolean,bigint,text,uuid) from public,anon,authenticated;
grant execute on function public.get_production_preview(uuid,date),public.set_production_quantity(uuid,uuid,date,uuid,integer,bigint),
 public.generate_production_plan(uuid,uuid,date,integer,text),public.get_materials(uuid,date,uuid),
 public.save_material_check(uuid,uuid,date,text,text,numeric,boolean,bigint,text,uuid) to authenticated;
comment on column public.material_checks.checked_required_quantity is 'Quantity last manually checked. A changed requirement invalidates ready in get_materials.';
commit;
