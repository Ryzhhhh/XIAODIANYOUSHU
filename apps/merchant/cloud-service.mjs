import {createClient} from '@supabase/supabase-js';

// Only a publishable key belongs in a browser. Never accept service_role/secret keys.
export function validateConfig(config={}) {
  const url=String(config.url||'').trim(), key=String(config.publishableKey||'').trim();
  if(!url&&!key)return null;
  if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(url)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))
    throw new Error('连接配置无效，请使用 Supabase 项目地址和 Publishable key。');
  return {url:url.replace(/\/$/,''),publishableKey:key};
}

export function friendlyError(error) {
  const code=error?.code, status=error?.status;
  if(code==='invalid_credentials')return '邮箱或密码不正确，请重新输入。';
  if(code==='email_not_confirmed')return '此账号还未完成邮箱确认，请联系测试管理员。';
  if(code==='over_request_rate_limit'||status===429)return '操作过于频繁，请稍后重试。';
  if(code==='session_not_found'||code==='refresh_token_not_found'||status===401)return '登录已失效，请重新登录。';
  if(code==='STALE_WRITE'||code==='40001')return '资料已在其他页面更新，请重新读取后再保存。';
  if(code==='PENDING_MUTATION')return '上一次提交结果尚未确认，请先确认该次提交结果。';
  if(code==='54000')return '已达到当前套餐的商品数量或本月订单额度。';
  if(code==='SESSION_CHANGED')return '登录身份已改变，请重新读取资料。';
  if(error?.name==='AbortError'||error?.name==='TimeoutError'||/fetch|network|timeout/i.test(error?.message||''))
    return '连接超时或网络不可用，请检查网络后重试。';
  if(code==='42501'||status===403)return '你没有访问此资料的权限，或邮箱尚未确认。';
  if(code==='22023'&&/^[\u3400-\u9fff]/.test(error?.message||''))return error.message;
  if(code==='23514'||code==='22023'||code==='23505')return '资料格式不符合要求，或存在重复商品明细，请检查填写内容。';
  return '操作未完成，请稍后重试；页面尚未确认保存成功。';
}

function fail(code) {throw Object.assign(new Error(code),{code});}
function result(response){if(response.error)throw response.error;return response.data;}

export function moneyToCents(value){
  const text=String(value).trim();
  if(!/^\d{1,11}(?:\.\d{1,2})?$/.test(text))fail('22023');
  const [whole,fraction='']=text.split('.'),cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  if(cents>1000000000000)fail('22023');return cents;
}

export function createMerchantService(config,{client,storage,onSessionChange=()=>{}}={}) {
  const safe=validateConfig(config);
  if(!safe)return null;
  const storageKey='xdys-dev-'+new URL(safe.url).hostname.split('.')[0];
  const db=client||createClient(safe.url,safe.publishableKey,{
    auth:{storage,storageKey,persistSession:true,
      autoRefreshToken:true,detectSessionInUrl:false},
    global:{fetch:(url,init={})=>fetch(url,{...init,signal:init.signal?
      AbortSignal.any([init.signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)})}
  });
  let generation=0, identity=null;
  const pendingKey=storageKey+'.pending';
  let memoryPending=null;
  function pendingRead(){
    if(!storage)return memoryPending;
    const raw=storage.getItem(pendingKey);return raw?JSON.parse(raw):null;
  }
  function pendingWrite(value){
    memoryPending=value;
    if(storage){if(value)storage.setItem(pendingKey,JSON.stringify(value));else storage.removeItem(pendingKey);}
  }
  const subscription=db.auth.onAuthStateChange((event,session)=>{
    const next=session?.user?.id||null;
    if(identity!==next||event==='SIGNED_OUT'){
      if(event==='SIGNED_OUT'||identity&&identity!==next)pendingWrite(null);
      identity=next;generation++;
    }
    // Do not await Supabase calls inside its auth callback (the auth lock is held).
    onSessionChange({event,userId:next});
  }).data.subscription;
  async function user(){const data=result(await db.auth.getUser());if(!data.user)fail('session_not_found');return data.user;}
  async function workspace(){
    const ticket=generation, u=await user();
    const [shop,profile]=await Promise.all([
      db.from('shops').select('*').eq('owner_id',u.id).maybeSingle().then(result),
      db.from('profiles').select('*').eq('id',u.id).maybeSingle().then(result)
    ]);
    const access=shop?result(await db.rpc('get_shop_access',{p_shop_id:shop.id})):null;
    if(ticket!==generation)fail('SESSION_CHANGED');
    return {user:{id:u.id,email:u.email,emailConfirmed:!!u.email_confirmed_at},shop,profile,access};
  }
  async function update(table,row,fields){
    const ticket=generation,u=await user();
    const ownerField=table==='shops'?'owner_id':'id';
    const data=result(await db.from(table).update(fields).eq('id',row.id).eq(ownerField,u.id)
      .eq('version',row.version).select('*').maybeSingle());
    if(ticket!==generation)fail('SESSION_CHANGED');
    if(!data)fail('STALE_WRITE');return data;
  }
  async function checked(operation){
    const ticket=generation;await user();const value=await operation();
    if(ticket!==generation)fail('SESSION_CHANGED');return value;
  }
  async function allRows(table,shopId,sorts){
    let rows=[];
    for(let offset=0;;offset+=500){
      let query=db.from(table).select('*').eq('shop_id',shopId);
      for(const column of sorts)query=query.order(column,{ascending:true});
      const batch=result(await query.range(offset,offset+499));rows.push(...batch);
      if(batch.length<500)return rows;
    }
  }
  async function runPending(pending){
    const ticket=generation,u=await user();
    if(pending.userId!==u.id||ticket!==generation)fail('SESSION_CHANGED');
    const response=await db.rpc(pending.operation,pending.args);
    if(ticket!==generation)fail('SESSION_CHANGED');
    if(response.error){
      // Known 4xx responses did not commit. Network/5xx outcomes retain the exact
      // request UUID and payload so a retry can replay the transaction safely.
      if(response.status>=400&&response.status<500||/^[0-9A-Z]{5}$/.test(response.error.code||''))pendingWrite(null);
      throw response.error;
    }
    pendingWrite(null);return response.data;
  }
  async function mutate(operation,shopId,args){
    const ticket=generation,u=await user();if(ticket!==generation)fail('SESSION_CHANGED');
    let pending=pendingRead();
    const input={p_shop_id:shopId,...args};
    if(pending){
      const {p_request_id,...previous}=pending.args;
      if(pending.userId!==u.id||pending.operation!==operation||JSON.stringify(previous)!==JSON.stringify(input))fail('PENDING_MUTATION');
    }else{
      pending={userId:u.id,operation,args:{...input,p_request_id:crypto.randomUUID()}};
      pendingWrite(pending); // If storage is full, do not send a non-recoverable request.
    }
    return runPending(pending);
  }
  return {
    async signIn(email,password){
      result(await db.auth.signInWithPassword({email:email.trim(),password}));
      return workspace();
    },
    async restore(){
      const data=result(await db.auth.getSession());
      if(!data.session)return null;
      return workspace();
    },
    workspace,
    async createShop(fields){
      await user();
      result(await db.rpc('create_shop',{
        p_name:fields.name.trim(),p_contact_name:fields.contact_name.trim(),
        p_pickup_location:fields.pickup_location.trim(),p_industry:fields.industry.trim()
      }));return workspace();
    },
    saveShop:(row,fields)=>update('shops',row,{
      name:fields.name.trim(),contact_name:fields.contact_name.trim(),
      contact_phone:fields.contact_phone.trim(),pickup_location:fields.pickup_location.trim(),industry:fields.industry.trim()
    }),
    saveProfile:(row,fields)=>update('profiles',row,{
      display_name:fields.display_name.trim(),title:fields.title.trim(),phone:fields.phone.trim(),
      contact_email:fields.contact_email.trim(),bio:fields.bio.trim()
    }),
    catalog:shopId=>checked(async()=>{
      const [products,recipe,components]=await Promise.all([
        allRows('products',shopId,['id']),allRows('recipe_ingredients',shopId,['product_id','position']),
        allRows('product_components',shopId,['gift_id','component_id'])
      ]);
      return products.map(p=>({...p,recipe:recipe.filter(r=>r.product_id===p.id),
        components:components.filter(c=>c.gift_id===p.id)}));
    }),
    orders:(shopId,{offset=0,date='',search=''}={})=>checked(async()=>{
      let query=db.from('orders').select('*,items:order_items(product_id,quantity,product_name,unit_price_cents,line_total_cents,position)',{count:'exact'})
        .eq('shop_id',shopId).order('created_at',{ascending:false}).order('id',{ascending:false});
      if(date)query=query.eq('delivery_date',date);
      if(search)query=query.ilike('customer_name','%'+search.replace(/[%_\\]/g,'\\$&')+'%');
      const response=await query.range(offset,offset+24);return {rows:result(response),count:response.count};
    }),
    orderEvents:(shopId,orderId)=>checked(async()=>result(await db.from('order_events')
      .select('id,event_type,created_at,details').eq('shop_id',shopId).eq('order_id',orderId)
      .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(50))),
    saveProduct:(shopId,product,version=null)=>mutate('save_product',shopId,{p_product:product,p_expected_version:version}),
    saveOrder:(shopId,order,version=null)=>mutate('save_order',shopId,{p_order:order,p_expected_version:version}),
    changeStatus:(shopId,order,action,data={})=>mutate('change_order_status',shopId,{
      p_order_id:order.id,p_action:action,p_expected_version:order.version,p_data:data
    }),
    async pending(){const u=await user(),p=pendingRead();return p?.userId===u.id?p:null;},
    pendingLocal(){const p=pendingRead();return p?.userId===identity?p:null;},
    async retryPending(){const p=pendingRead();if(!p)fail('22023');return runPending(p);},
    async signOut(){
      generation++;identity=null;
      pendingWrite(null);
      // Local scope removes this tab's session without logging out other devices.
      try{result(await db.auth.signOut({scope:'local'}));}
      finally{await storage?.removeItem(storageKey);}
    },
    dispose(){subscription.unsubscribe();db.auth.stopAutoRefresh();}
  };
}
