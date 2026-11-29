-- Transactional merchant APIs. Only apply to xiaodianyoushu-dev until preview approval.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table private.mutation_requests (
  shop_id uuid not null references public.shops(id) on delete cascade,
  request_id uuid not null,
  operation text not null,
  payload jsonb not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key(shop_id,request_id)
);
alter table private.mutation_requests enable row level security;
revoke all on private.mutation_requests from public,anon,authenticated;
create index orders_shop_created on public.orders(shop_id,created_at);

-- A shop row lock serializes its writes, including quota checks and retries.
create function private.rpc_lock_shop(s uuid) returns void
language plpgsql set search_path='' as $$
begin
  if auth.uid() is null then raise exception '请先登录' using errcode='42501'; end if;
  perform 1 from public.shops where id=s and owner_id=auth.uid() for update;
  if not found then raise exception '无权访问此店铺' using errcode='42501'; end if;
  perform 1 from public.shop_subscriptions where shop_id=s for share;
  if not found then raise exception '店铺套餐记录缺失' using errcode='55000'; end if;
end $$;

create function private.rpc_plan(s uuid) returns jsonb
language plpgsql set search_path='' as $$
declare sub public.shop_subscriptions%rowtype; tier text; product_limit integer; order_limit integer; product_count bigint; order_count bigint;
begin
  select * into strict sub from public.shop_subscriptions where shop_id=s;
  tier:=case when sub.paid_until>now() and sub.tier in ('plus','pro') then sub.tier
             when sub.trial_started_at<=now() and sub.trial_ends_at>now() then 'plus' else 'free' end;
  product_limit:=case tier when 'free' then 10 when 'plus' then 100 else 2147483647 end;
  order_limit:=case tier when 'free' then 80 when 'plus' then 500 else 2000 end;
  select count(*) into product_count from public.products where shop_id=s and not archived;
  select count(*) into order_count from public.orders where shop_id=s
    and created_at >= (date_trunc('month',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')
    and created_at < ((date_trunc('month',now() at time zone 'Asia/Shanghai')+interval '1 month') at time zone 'Asia/Shanghai');
  return jsonb_build_object('tier',tier,'product_limit',product_limit,'monthly_order_limit',order_limit,
    'product_count',product_count,'monthly_order_count',order_count,'trial_ends_at',sub.trial_ends_at,
    'paid_until',sub.paid_until,'timezone','Asia/Shanghai');
end $$;

create function private.rpc_replay(s uuid,r uuid,op text,body jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare previous private.mutation_requests%rowtype;
begin
  if r is null then raise exception '缺少请求编号' using errcode='22023'; end if;
  if body is null or octet_length(body::text)>524288 then raise exception '请求内容过大或缺失' using errcode='22023'; end if;
  select * into previous from private.mutation_requests where shop_id=s and request_id=r;
  if found then
    if previous.operation<>op or previous.payload<>body then
      raise exception '请求编号已用于其他操作，请勿重复使用' using errcode='22023';
    end if;
    return previous.response;
  end if;
  return null;
end $$;
create function private.rpc_finish(s uuid,r uuid,op text,body jsonb,result jsonb) returns jsonb
language plpgsql set search_path='' as $$
begin
  insert into private.mutation_requests(shop_id,request_id,operation,payload,response) values(s,r,op,body,result);
  return result;
end $$;
create function private.rpc_keys(body jsonb,allowed text[]) returns void
language plpgsql set search_path='' as $$
begin
  if body is null or jsonb_typeof(body)<>'object' then raise exception '请求必须为对象' using errcode='22023'; end if;
  if exists(select 1 from jsonb_object_keys(body) k where not(k=any(allowed))) then
    raise exception '请求包含不允许修改的字段' using errcode='22023';
  end if;
end $$;

create function private.product_snapshot(s uuid,p uuid) returns jsonb
language plpgsql set search_path='' as $$
declare item public.products%rowtype; ingredients jsonb; components jsonb;
begin
  select * into strict item from public.products where shop_id=s and id=p;
  select coalesce(jsonb_agg(jsonb_build_object('name',name,'grams',grams) order by position),'[]'::jsonb)
    into ingredients from public.recipe_ingredients where shop_id=s and product_id=p;
  select coalesce(jsonb_agg(jsonb_build_object('product_id',c.component_id,'quantity',c.quantity,
    'product',private.product_snapshot(s,c.component_id)) order by c.component_id),'[]'::jsonb)
    into components from public.product_components c where c.shop_id=s and c.gift_id=p;
  return to_jsonb(item)||jsonb_build_object('recipe',ingredients,'components',components);
end $$;

create function public.get_shop_access(p_shop_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform private.rpc_lock_shop(p_shop_id);
  return private.rpc_plan(p_shop_id);
end $$;

create function public.save_product(p_shop_id uuid,p_request_id uuid,p_product jsonb,p_expected_version bigint default null)
returns jsonb language plpgsql security definer set search_path='' as $$
<<product_write>>
declare old public.products%rowtype; saved public.products%rowtype; body jsonb; result jsonb; access jsonb;
  pid uuid; kind text; archived boolean; ingredients jsonb; components jsonb; entry jsonb; idx integer; component uuid; qty integer; grams numeric;
begin
  perform private.rpc_lock_shop(p_shop_id);
  body:=jsonb_build_object('product',p_product,'expected_version',p_expected_version);
  result:=private.rpc_replay(p_shop_id,p_request_id,'save_product',body); if result is not null then return result; end if;
  perform private.rpc_keys(p_product,array['id','name','description','emoji','kind','price_cents','batch_yield','whole_batch','packaging','photo_path','archived','recipe','components']);
  pid:=nullif(p_product->>'id','')::uuid;
  if pid is not null then
    select * into old from public.products where shop_id=p_shop_id and id=pid for update;
    if not found then raise exception '商品不存在或不属于此店铺' using errcode='42501'; end if;
    if p_expected_version is null or old.version<>p_expected_version then raise exception '商品已被修改，请刷新后重试' using errcode='40001'; end if;
  elsif p_expected_version is not null then raise exception '新增商品不应携带旧版本号' using errcode='22023'; end if;
  access:=private.rpc_plan(p_shop_id);
  kind:=coalesce(p_product->>'kind',old.kind,'standard');
  archived:=coalesce((p_product->>'archived')::boolean,old.archived,false);
  if access->>'tier'='free' and (p_product ?| array['recipe','components','batch_yield','whole_batch'] or kind<>coalesce(old.kind,'standard')) then
    raise exception '配方、礼盒与批次设置需要 Plus 套餐' using errcode='42501';
  end if;
  if not archived and (pid is null or old.archived) and (access->>'product_count')::bigint >= (access->>'product_limit')::bigint then
    raise exception '已达到当前套餐的商品数量上限' using errcode='54000';
  end if;
  if exists(select 1 from public.product_components c join public.products g on g.shop_id=c.shop_id and g.id=c.gift_id
      where c.shop_id=p_shop_id and c.component_id=pid and (product_write.kind<>'standard' or (product_write.archived and not g.archived))) then
    raise exception '此商品仍被礼盒引用，请先调整礼盒' using errcode='22023';
  end if;
  if jsonb_typeof(p_product->'price_cents') is distinct from 'number' or (p_product->>'price_cents') !~ '^[0-9]+$' then
    raise exception '价格必须是以分为单位的非负整数' using errcode='22023'; end if;
  if nullif(btrim(p_product->>'name'),'') is null then raise exception '请填写商品名称' using errcode='22023'; end if;
  ingredients:=p_product->'recipe'; components:=p_product->'components';
  if ingredients is not null and (jsonb_typeof(ingredients)<>'array' or jsonb_array_length(ingredients)>100) then raise exception '配方最多包含100种原料' using errcode='22023'; end if;
  if components is not null and (jsonb_typeof(components)<>'array' or jsonb_array_length(components)>100) then raise exception '礼盒最多包含100种商品' using errcode='22023'; end if;
  if kind='standard' and components is not null and components<>'[]'::jsonb then raise exception '普通商品不能包含礼盒明细' using errcode='22023'; end if;
  if kind='gift' and ingredients is not null and ingredients<>'[]'::jsonb then raise exception '礼盒请通过单品配方计算原料' using errcode='22023'; end if;
  if pid is null then
    insert into public.products(shop_id,name,description,emoji,kind,price_cents,batch_yield,whole_batch,packaging,photo_path,archived)
      values(p_shop_id,btrim(p_product->>'name'),coalesce(p_product->>'description',''),coalesce(p_product->>'emoji',''),kind,
      (p_product->>'price_cents')::bigint,coalesce((p_product->>'batch_yield')::integer,1),coalesce((p_product->>'whole_batch')::boolean,false),
      coalesce(p_product->>'packaging',''),nullif(p_product->>'photo_path',''),archived) returning * into saved;
    pid:=saved.id;
  else
    update public.products set name=btrim(p_product->>'name'),price_cents=(p_product->>'price_cents')::bigint,
      description=coalesce(p_product->>'description',old.description),emoji=coalesce(p_product->>'emoji',old.emoji),kind=product_write.kind,
      batch_yield=coalesce((p_product->>'batch_yield')::integer,old.batch_yield),whole_batch=coalesce((p_product->>'whole_batch')::boolean,old.whole_batch),
      packaging=coalesce(p_product->>'packaging',old.packaging),photo_path=case when p_product?'photo_path' then nullif(p_product->>'photo_path','') else old.photo_path end,
      archived=product_write.archived where shop_id=p_shop_id and id=pid returning * into saved;
  end if;
  if ingredients is not null or kind='gift' then
    delete from public.recipe_ingredients where shop_id=p_shop_id and product_id=pid;
    if kind='standard' then
      idx:=0;
      for entry in select value from jsonb_array_elements(ingredients) loop
        perform private.rpc_keys(entry,array['name','grams']);
        if nullif(btrim(entry->>'name'),'') is null or jsonb_typeof(entry->'grams') is distinct from 'number' then raise exception '原料名称或克数不正确' using errcode='22023'; end if;
        grams:=(entry->>'grams')::numeric;
        if grams<=0 then raise exception '原料克数必须大于0' using errcode='22023'; end if;
        insert into public.recipe_ingredients values(p_shop_id,pid,idx,btrim(entry->>'name'),grams); idx:=idx+1;
      end loop;
    end if;
  end if;
  if components is not null or kind='standard' then
    delete from public.product_components where shop_id=p_shop_id and gift_id=pid;
    if kind='gift' then
      for entry in select value from jsonb_array_elements(components) loop
        perform private.rpc_keys(entry,array['product_id','quantity']);
        component:=(entry->>'product_id')::uuid;
        if jsonb_typeof(entry->'quantity') is distinct from 'number' or (entry->>'quantity') !~ '^[0-9]+$' then raise exception '礼盒数量必须为正整数' using errcode='22023'; end if;
        qty:=(entry->>'quantity')::integer;
        if not exists(select 1 from public.products p where p.shop_id=p_shop_id and p.id=component and p.kind='standard' and not p.archived and p.id<>pid) then
          raise exception '礼盒只能包含本店在售单品，不支持嵌套礼盒' using errcode='22023'; end if;
        insert into public.product_components values(p_shop_id,pid,component,qty);
      end loop;
    end if;
  end if;
  if kind='gift' and not exists(select 1 from public.product_components where shop_id=p_shop_id and gift_id=pid) then raise exception '礼盒至少需要一个单品' using errcode='22023'; end if;
  if kind='gift' and exists(select 1 from public.product_components c join public.products p on p.shop_id=c.shop_id and p.id=c.component_id
      where c.shop_id=p_shop_id and c.gift_id=pid and (p.kind<>'standard' or p.archived)) then
    raise exception '礼盒含有非在售单品，请先更新组合' using errcode='22023';
  end if;
  result:=private.product_snapshot(p_shop_id,pid);
  return private.rpc_finish(p_shop_id,p_request_id,'save_product',body,result);
end $$;

create function public.save_order(p_shop_id uuid,p_request_id uuid,p_order jsonb,p_expected_version bigint default null)
returns jsonb language plpgsql security definer set search_path='' as $$
<<order_write>>
declare old public.orders%rowtype; saved public.orders%rowtype; catalog public.products%rowtype; previous_item public.order_items%rowtype;
  oid uuid; pid uuid; body jsonb; result jsonb; access jsonb; entry jsonb; items jsonb; lines jsonb:='[]'::jsonb; previous_items jsonb;
  qty integer; unit_price bigint; total bigint:=0; paid bigint; idx integer:=0; snapshot jsonb; method text; address text; keep_stage smallint:=0;
begin
  perform private.rpc_lock_shop(p_shop_id);
  body:=jsonb_build_object('order',p_order,'expected_version',p_expected_version);
  result:=private.rpc_replay(p_shop_id,p_request_id,'save_order',body); if result is not null then return result; end if;
  perform private.rpc_keys(p_order,array['id','customer_name','customer_phone','production_date','delivery_date','delivery_time','delivery_method','address','note','confirmed','paid_cents','items','reopen_for_edit']);
  oid:=nullif(p_order->>'id','')::uuid;
  if oid is not null then
    select * into old from public.orders where shop_id=p_shop_id and id=oid for update;
    if not found then raise exception '订单不存在或不属于此店铺' using errcode='42501'; end if;
    if p_expected_version is null or old.version<>p_expected_version then raise exception '订单已被修改，请刷新后重试' using errcode='40001'; end if;
    if old.cancelled then raise exception '已取消订单不能继续编辑' using errcode='22023'; end if;
    if old.stage>0 and coalesce((p_order->>'reopen_for_edit')::boolean,false) is not true then
      raise exception '订单已包装或交付，请确认退回待包装后再修改' using errcode='22023'; end if;
    select jsonb_agg(to_jsonb(i) order by position) into previous_items from public.order_items i where shop_id=p_shop_id and order_id=oid;
  elsif p_expected_version is not null then raise exception '新增订单不应携带旧版本号' using errcode='22023'; end if;
  access:=private.rpc_plan(p_shop_id);
  if oid is null and (access->>'monthly_order_count')::bigint >= (access->>'monthly_order_limit')::bigint then
    raise exception '已达到当前套餐本月订单上限' using errcode='54000'; end if;
  items:=p_order->'items';
  if items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 100 then raise exception '订单需要1至100条商品明细' using errcode='22023'; end if;
  if nullif(btrim(p_order->>'customer_name'),'') is null then raise exception '请填写客户称呼' using errcode='22023'; end if;
  if jsonb_typeof(p_order->'paid_cents') is distinct from 'number' or (p_order->>'paid_cents') !~ '^[0-9]+$' then raise exception '已收金额必须是以分为单位的非负整数' using errcode='22023'; end if;
  paid:=(p_order->>'paid_cents')::bigint;
  for entry in select value from jsonb_array_elements(items) loop
    perform private.rpc_keys(entry,array['product_id','quantity']);
    pid:=(entry->>'product_id')::uuid;
    if jsonb_typeof(entry->'quantity') is distinct from 'number' or (entry->>'quantity') !~ '^[0-9]+$' then raise exception '商品数量必须为1至9999的整数' using errcode='22023'; end if;
    qty:=(entry->>'quantity')::integer;
    if qty not between 1 and 9999 then raise exception '商品数量必须为1至9999的整数' using errcode='22023'; end if;
    if exists(select 1 from jsonb_array_elements(lines) l where (l->>'product_id')::uuid=pid) then raise exception '同一商品请合并数量后提交' using errcode='22023'; end if;
    select * into catalog from public.products where shop_id=p_shop_id and id=pid;
    if not found then raise exception '商品不存在或不属于此店铺' using errcode='42501'; end if;
    select * into previous_item from public.order_items where shop_id=p_shop_id and order_id=oid and product_id=pid;
    if catalog.archived and (previous_item.id is null or qty>previous_item.quantity) then raise exception '不能新增已归档商品' using errcode='22023'; end if;
    if catalog.kind='gift' and access->>'tier'='free' and (previous_item.id is null or qty>previous_item.quantity) then
      raise exception '新增礼盒订单需要 Plus 套餐；已有订单可继续交付' using errcode='42501'; end if;
    if previous_item.id is not null then
      unit_price:=previous_item.unit_price_cents; snapshot:=previous_item.product_snapshot;
    else
      unit_price:=catalog.price_cents; snapshot:=private.product_snapshot(p_shop_id,pid);
    end if;
    total:=total+unit_price*qty;
    lines:=lines||jsonb_build_array(jsonb_build_object('product_id',pid,'quantity',qty,'product_name',snapshot->>'name',
      'unit_price_cents',unit_price,'product_snapshot',snapshot,'position',idx)); idx:=idx+1;
  end loop;
  if paid>total then raise exception '已收金额不能高于订单金额' using errcode='22023'; end if;
  method:=p_order->>'delivery_method';
  if method is null or method not in ('pickup','delivery') then raise exception '交付方式不正确' using errcode='22023'; end if;
  address:=case when method='pickup' then (select pickup_location from public.shops where id=p_shop_id) else coalesce(p_order->>'address','') end;
  if oid is null then
    insert into public.orders(shop_id,request_id,customer_name,customer_phone,production_date,delivery_date,delivery_time,delivery_method,address,note,confirmed,total_cents,paid_cents)
      values(p_shop_id,p_request_id,btrim(p_order->>'customer_name'),coalesce(p_order->>'customer_phone',''),(p_order->>'production_date')::date,
      (p_order->>'delivery_date')::date,(p_order->>'delivery_time')::time,method,address,coalesce(p_order->>'note',''),
      coalesce((p_order->>'confirmed')::boolean,false),total,paid) returning * into saved;
    oid:=saved.id;
  else
    update public.orders set customer_name=btrim(p_order->>'customer_name'),customer_phone=coalesce(p_order->>'customer_phone',''),
      production_date=(p_order->>'production_date')::date,delivery_date=(p_order->>'delivery_date')::date,delivery_time=(p_order->>'delivery_time')::time,
      delivery_method=method,address=order_write.address,note=coalesce(p_order->>'note',''),confirmed=coalesce((p_order->>'confirmed')::boolean,old.confirmed),
      stage=keep_stage,total_cents=total,paid_cents=paid where shop_id=p_shop_id and id=oid returning * into saved;
    delete from public.order_items where shop_id=p_shop_id and order_id=oid;
  end if;
  insert into public.order_items(shop_id,order_id,product_id,quantity,product_name,unit_price_cents,product_snapshot,position)
    select p_shop_id,oid,x.product_id,x.quantity,x.product_name,x.unit_price_cents,x.product_snapshot,x.position
    from jsonb_to_recordset(lines) x(product_id uuid,quantity integer,product_name text,unit_price_cents bigint,product_snapshot jsonb,position integer);
  insert into public.order_events(shop_id,order_id,actor_id,event_type,details)
    values(p_shop_id,oid,auth.uid(),case when old.id is null then 'created' else 'updated' end,
      case when old.id is null then jsonb_build_object('version',saved.version) else jsonb_build_object('previous_order',to_jsonb(old),'previous_items',previous_items,'version',saved.version) end);
  result:=to_jsonb(saved)||jsonb_build_object('items',lines);
  return private.rpc_finish(p_shop_id,p_request_id,'save_order',body,result);
end $$;

create function public.change_order_status(p_shop_id uuid,p_request_id uuid,p_order_id uuid,p_action text,p_expected_version bigint,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare old public.orders%rowtype; saved public.orders%rowtype; body jsonb; result jsonb; event text; details jsonb:='{}'::jsonb; paid bigint;
begin
  perform private.rpc_lock_shop(p_shop_id);
  body:=jsonb_build_object('order_id',p_order_id,'action',p_action,'expected_version',p_expected_version,'data',p_data);
  result:=private.rpc_replay(p_shop_id,p_request_id,'change_order_status',body); if result is not null then return result; end if;
  select * into old from public.orders where shop_id=p_shop_id and id=p_order_id for update;
  if not found then raise exception '订单不存在或不属于此店铺' using errcode='42501'; end if;
  if p_expected_version is null or old.version<>p_expected_version then raise exception '订单已被修改，请刷新后重试' using errcode='40001'; end if;
  if old.cancelled then raise exception '已取消订单不能继续操作' using errcode='22023'; end if;
  if p_action='confirm' then
    perform private.rpc_keys(p_data,array[]::text[]);
    if old.confirmed then raise exception '订单已经确认' using errcode='22023'; end if;
    update public.orders set confirmed=true where id=p_order_id returning * into saved; event:='confirmed';
  elsif p_action='pack' then
    perform private.rpc_keys(p_data,array[]::text[]);
    if not old.confirmed or old.stage<>0 then raise exception '请先确认订单，且订单应处于待包装状态' using errcode='22023'; end if;
    update public.orders set stage=1 where id=p_order_id returning * into saved; event:='packed';
  elsif p_action='deliver' then
    perform private.rpc_keys(p_data,array['acknowledge_unpaid']);
    if not old.confirmed or old.stage<>1 then raise exception '请先完成包装核对' using errcode='22023'; end if;
    if old.paid_cents<old.total_cents and coalesce((p_data->>'acknowledge_unpaid')::boolean,false) is not true then
      raise exception '仍有待收款，请确认后再交付' using errcode='22023'; end if;
    update public.orders set stage=2 where id=p_order_id returning * into saved; event:='delivered';
    details:=jsonb_build_object('unpaid_cents',old.total_cents-old.paid_cents);
  elsif p_action='record_payment' then
    perform private.rpc_keys(p_data,array['paid_cents']);
    if jsonb_typeof(p_data->'paid_cents') is distinct from 'number' or (p_data->>'paid_cents') !~ '^[0-9]+$' then raise exception '收款记录必须是以分为单位的非负整数' using errcode='22023'; end if;
    paid:=(p_data->>'paid_cents')::bigint;
    if paid>old.total_cents then raise exception '已收金额不能高于订单金额' using errcode='22023'; end if;
    update public.orders set paid_cents=paid where id=p_order_id returning * into saved; event:='paid';
    details:=jsonb_build_object('previous_paid_cents',old.paid_cents,'paid_cents',paid,'manual_record_only',true);
  elsif p_action='cancel' then
    perform private.rpc_keys(p_data,array[]::text[]);
    update public.orders set cancelled=true where id=p_order_id returning * into saved; event:='cancelled';
    details:=jsonb_build_object('previous_stage',old.stage,'paid_cents',old.paid_cents,'refund_processed',false);
  else raise exception '不支持此订单操作' using errcode='22023'; end if;
  details:=details||jsonb_build_object('previous_version',old.version,'version',saved.version);
  insert into public.order_events(shop_id,order_id,actor_id,event_type,details) values(p_shop_id,p_order_id,auth.uid(),event,details);
  return private.rpc_finish(p_shop_id,p_request_id,'change_order_status',body,to_jsonb(saved));
end $$;

-- No PUBLIC/anonymous execution, including private helpers and future APIs.
revoke all on function private.rpc_lock_shop(uuid),private.rpc_plan(uuid),private.rpc_replay(uuid,uuid,text,jsonb),
 private.rpc_finish(uuid,uuid,text,jsonb,jsonb),private.rpc_keys(jsonb,text[]),private.product_snapshot(uuid,uuid) from public,anon,authenticated;
revoke all on function public.get_shop_access(uuid),public.save_product(uuid,uuid,jsonb,bigint),
 public.save_order(uuid,uuid,jsonb,bigint),public.change_order_status(uuid,uuid,uuid,text,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.get_shop_access(uuid),public.save_product(uuid,uuid,jsonb,bigint),
 public.save_order(uuid,uuid,jsonb,bigint),public.change_order_status(uuid,uuid,uuid,text,bigint,jsonb) to authenticated;
commit;
